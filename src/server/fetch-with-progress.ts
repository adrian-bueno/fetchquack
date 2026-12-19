import type { HttpInterceptorContext, HttpProgressEvent } from '../common/types';
import type { FetchWithProgressStrategy, StrategyResponse } from '../common/fetch-with-progress';
import { serializeBody } from '../common/fetch-common';
import { hasHeader } from '../common/headers';

/**
 * Server implementation using Fetch API with ReadableStream
 * Works for Node.js, Deno, and Bun
 * Supports both upload and download progress tracking
 */
export class ServerFetchWithProgress implements FetchWithProgressStrategy {
  /** Executes a fetch request using the Fetch API with ReadableStream for progress tracking on server runtimes. */
  async execute(
    context: HttpInterceptorContext,
    _decodeToString: boolean,
    onUploadProgress?: (progress: HttpProgressEvent) => void,
    onDownloadProgress?: (progress: HttpProgressEvent) => void,
    signal?: AbortSignal
  ): Promise<StrategyResponse> {
    let requestBody: BodyInit | null = serializeBody(context.body);
    const headers: Record<string, string> = { ...context.headers };
    // Encoded request body, used to report upload progress
    let uploadBytes: Uint8Array<ArrayBuffer> | null = null;
    let usedStreamForUpload = false;
    // Set once fetch starts reading the streamed body (i.e. the request is being sent)
    const uploadState = { started: false };

    if (requestBody !== null && onUploadProgress) {
      // Encode any body type to bytes. This gives the total size and the Content-Type the runtime
      // would generate (e.g. the multipart boundary for FormData, or a Blob's type).
      const encoded = new Request('http://localhost/', { method: 'POST', body: requestBody, duplex: 'half' } as RequestInit);
      // Read the header before consuming the body: Bun computes it lazily from the unread body
      const generatedType = encoded.headers.get('content-type');
      uploadBytes = new Uint8Array(await encoded.arrayBuffer());
      if (generatedType && !hasHeader(headers, 'Content-Type')) {
        headers['Content-Type'] = generatedType;
      }

      // Try to wrap body in a ReadableStream to track upload progress
      try {
        requestBody = this.createProgressStream(uploadBytes, onUploadProgress, uploadState);
        usedStreamForUpload = true;
      } catch (_error) {
        // If streaming is not supported, fall back to regular body
        // Fire progress events manually: 0% at start, 100% after request
        requestBody = uploadBytes;
        onUploadProgress({ loaded: 0, total: uploadBytes.length, percentage: 0 });
      }
    }

    const fetchOptions: RequestInit & { duplex?: string; priority?: string } = {
      ...context.fetchOptions,
      method: context.method,
      headers,
      body: requestBody,
      signal,
    };

    // Required for streaming request bodies in Node.js
    // Deno and Bun ignore this option, so it's safe to always set it
    if (requestBody instanceof ReadableStream) {
      (fetchOptions as any).duplex = 'half';
    }

    let response: Response;
    try {
      response = await fetch(context.url, fetchOptions);
    } catch (error) {
      // Streamed request bodies are not supported everywhere: if fetch rejected the stream before
      // reading any of it, nothing was sent and it is safe to retry with the buffered body.
      // Once the body started being read the request may have reached the server, so retrying
      // could duplicate a non-idempotent request: report the error instead.
      if (usedStreamForUpload && uploadBytes && !uploadState.started && !signal?.aborted) {
        requestBody = uploadBytes;
        fetchOptions.body = requestBody;
        delete (fetchOptions as any).duplex;

        onUploadProgress?.({ loaded: 0, total: uploadBytes.length, percentage: 0 });

        response = await fetch(context.url, fetchOptions);
        usedStreamForUpload = false;
      } else {
        throw error;
      }
    }

    // If we used fallback upload progress, fire 100% completion now
    if (uploadBytes && onUploadProgress && !usedStreamForUpload) {
      onUploadProgress({ loaded: uploadBytes.length, total: uploadBytes.length, percentage: 100 });
    }

    // Every HTTP response resolves (non-2xx too): the status check happens after the interceptor chain.
    // With a download progress callback the body is read here, reporting progress. Errors (network,
    // abort) propagate as-is. Without one, the body stream is passed through untouched.
    const body = onDownloadProgress ? await this.readWithProgress(response, onDownloadProgress) : response.body;

    return {
      body,
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    };
  }

  /**
   * Creates a ReadableStream that wraps the encoded request body and reports upload progress.
   * Chunks are produced on demand (pull-based, highWaterMark 0), so progress follows what fetch
   * actually reads and sends instead of jumping to 100% before the request starts.
   * `state.started` becomes true on the first read.
   */
  private createProgressStream(
    encoded: Uint8Array<ArrayBuffer>,
    onUploadProgress: (progress: HttpProgressEvent) => void,
    state: { started: boolean } = { started: false }
  ): ReadableStream<Uint8Array<ArrayBuffer>> {
    const total = encoded.length;
    const chunkSize = 64 * 1024; // 64KB chunks
    let offset = 0;

    return new ReadableStream<Uint8Array<ArrayBuffer>>(
      {
        pull(controller) {
          state.started = true;
          if (offset >= total) {
            controller.close();
            return;
          }

          const end = Math.min(offset + chunkSize, total);
          controller.enqueue(encoded.slice(offset, end));
          offset = end;

          onUploadProgress({
            loaded: offset,
            total,
            percentage: total > 0 ? Math.round((offset / total) * 100) : 100,
          });
        },
      },
      { highWaterMark: 0 }
    );
  }

  /** Reads the whole response body, reporting download progress. */
  private async readWithProgress(
    response: Response,
    onDownloadProgress: (progress: HttpProgressEvent) => void
  ): Promise<Uint8Array<ArrayBuffer> | null> {
    if (!response.body) {
      // No response body, just fire the completion event
      onDownloadProgress({ loaded: 0, total: 0, percentage: 100 });
      return null;
    }

    const contentLength = response.headers.get('content-length');
    const total = contentLength ? parseInt(contentLength, 10) : undefined;
    let loaded = 0;

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];

    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      chunks.push(value);
      loaded += value.length;

      onDownloadProgress({
        loaded,
        total,
        percentage: total ? Math.round((loaded / total) * 100) : undefined,
      });
    }

    // Merge all chunks into a single Uint8Array
    const merged = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return merged;
  }
}
