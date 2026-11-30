import { HttpAbortError, HttpError, type HttpInterceptorContext, type HttpProgressEvent } from '../common/types';
import { serializeBody } from '../common/fetch-common';
import type { FetchWithProgressStrategy, StrategyResponse } from '../common/fetch-with-progress';

/**
 * Browser implementation using XMLHttpRequest
 * Supports both upload and download progress tracking
 */
export class BrowserFetchWithProgress implements FetchWithProgressStrategy {
  /** Executes a fetch request using XMLHttpRequest for reliable progress tracking in browsers. */
  async execute(
    context: HttpInterceptorContext,
    decodeToString: boolean,
    onUploadProgress?: (progress: HttpProgressEvent) => void,
    onDownloadProgress?: (progress: HttpProgressEvent) => void,
    signal?: AbortSignal
  ): Promise<StrategyResponse> {
    let requestBody = serializeBody(context.body);
    // XMLHttpRequest cannot send streams: buffer them first
    if (typeof ReadableStream !== 'undefined' && requestBody instanceof ReadableStream) {
      requestBody = await new Response(requestBody).blob();
    }

    return new Promise<StrategyResponse>((resolve, reject) => {
      if (signal?.aborted) {
        reject(
          new HttpAbortError('Request aborted', signal.reason instanceof Error ? signal.reason : undefined, {
            url: context.url,
            method: context.method,
          })
        );
        return;
      }

      const xhr = new XMLHttpRequest();
      const onAbort = () => xhr.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      xhr.addEventListener('loadend', () => signal?.removeEventListener('abort', onAbort));

      xhr.open(context.method, context.url, true);
      // XMLHttpRequest only supports the `credentials` fetch option
      if (context.fetchOptions?.credentials === 'include') xhr.withCredentials = true;

      Object.entries(context.headers).forEach(([key, value]) => {
        xhr.setRequestHeader(key, value);
      });

      if (onUploadProgress && xhr.upload) {
        xhr.upload.addEventListener('progress', (event) => {
          onUploadProgress(this.calculateProgress(event));
        });
      }

      if (onDownloadProgress) {
        xhr.addEventListener('progress', (event) => {
          onDownloadProgress(this.calculateProgress(event));
        });
      }

      // Set response type based on decodeToString flag
      xhr.responseType = decodeToString ? 'text' : 'arraybuffer';

      xhr.addEventListener('load', () => {
        // Parse response headers (handle values containing colons)
        const headers = new Headers();
        const headerString = xhr.getAllResponseHeaders();
        headerString.split('\r\n').forEach((line) => {
          const colonIndex = line.indexOf(': ');
          if (colonIndex !== -1) {
            headers.append(line.slice(0, colonIndex), line.slice(colonIndex + 2));
          }
        });

        // Every HTTP response resolves (non-2xx too): the status check happens after the interceptor chain
        resolve({
          body: decodeToString ? xhr.responseText : (xhr.response as ArrayBuffer | null),
          status: xhr.status,
          statusText: xhr.statusText,
          headers,
        });
      });

      const details = { url: context.url, method: context.method };

      xhr.addEventListener('error', () => {
        reject(new HttpError(0, 'Network error', undefined, details));
      });

      xhr.addEventListener('abort', () => {
        reject(new HttpAbortError('Request aborted', signal?.reason instanceof Error ? signal.reason : undefined, details));
      });

      xhr.addEventListener('timeout', () => {
        reject(new HttpError(0, 'Request timeout', undefined, details));
      });

      xhr.send(requestBody as XMLHttpRequestBodyInit | null);
    });
  }

  /** Converts a browser ProgressEvent into an {@link HttpProgressEvent}. */
  private calculateProgress(event: globalThis.ProgressEvent): HttpProgressEvent {
    const progress: HttpProgressEvent = {
      loaded: event.loaded,
    };

    if (event.lengthComputable && event.total > 0) {
      progress.total = event.total;
      progress.percentage = Math.round((event.loaded / event.total) * 100);
    }

    return progress;
  }
}
