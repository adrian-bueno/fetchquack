import { HttpError, HttpInterceptorContext, HttpProgressEvent } from '../common/types';
import { safeJsonParse, serializeBody } from '../common/fetch-common';
import { FetchWithProgressStrategy, StrategyResponse } from '../common/fetch-with-progress';


/**
 * Browser implementation using XMLHttpRequest
 * Supports both upload and download progress tracking
 */
export class BrowserFetchWithProgress implements FetchWithProgressStrategy {
  readonly supportsUploadProgress = true;
  readonly supportsDownloadProgress = true;

  /** Executes a fetch request using XMLHttpRequest for reliable progress tracking in browsers. */
  async execute<T = any>(
    context: HttpInterceptorContext,
    parseJson: boolean,
    decodeToString: boolean,
    onUploadProgress?: (progress: HttpProgressEvent) => void,
    onDownloadProgress?: (progress: HttpProgressEvent) => void,
    signal?: AbortSignal
  ): Promise<StrategyResponse<T>> {
    let requestBody = serializeBody(context.body);
    // XMLHttpRequest cannot send streams: buffer them first
    if (typeof ReadableStream !== 'undefined' && requestBody instanceof ReadableStream) {
      requestBody = await new Response(requestBody).blob();
    }

    return new Promise<StrategyResponse<T>>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new HttpError(0, 'Request aborted', signal.reason instanceof Error ? signal.reason : undefined));
        return;
      }

      const xhr = new XMLHttpRequest();
      const onAbort = () => xhr.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      xhr.addEventListener('loadend', () => signal?.removeEventListener('abort', onAbort));

      xhr.open(context.method, context.url, true);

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
        headerString.split('\r\n').forEach(line => {
          const colonIndex = line.indexOf(': ');
          if (colonIndex !== -1) {
            headers.append(line.slice(0, colonIndex), line.slice(colonIndex + 2));
          }
        });

        if (xhr.status >= 200 && xhr.status < 300) {
          let data: T;
          if (decodeToString) {
            const text = xhr.responseText;

            if (parseJson) {
              try {
                data = safeJsonParse<T>(text);
              } catch (error) {
                reject(error);
                return;
              }
            } else {
              data = text as T;
            }
          } else {
            data = new Uint8Array(xhr.response) as T;
          }

          resolve({
            data,
            status: xhr.status,
            statusText: xhr.statusText,
            headers
          });
        } else {
          reject(new HttpError(xhr.status, `HTTP error! status: ${xhr.status}`));
        }
      });

      xhr.addEventListener('error', () => {
        reject(new HttpError(0, 'Network error'));
      });

      xhr.addEventListener('abort', () => {
        reject(new HttpError(0, 'Request aborted'));
      });

      xhr.addEventListener('timeout', () => {
        reject(new HttpError(0, 'Request timeout'));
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
