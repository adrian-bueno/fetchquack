/**
 * Unit tests for the upload progress stream of the server progress strategy
 * (src/server/fetch-with-progress.ts). Progress must follow what the consumer
 * (fetch) actually reads, not what is buffered up front.
 */
import { describe, it, expect } from '#test-api';
import { ServerFetchWithProgress } from '../../../src/server/fetch-with-progress';
import type { HttpProgressEvent } from '../../../src/common/types';

const CHUNK = 64 * 1024;

function createStream(size: number, events: HttpProgressEvent[]): ReadableStream<Uint8Array> {
  return (new ServerFetchWithProgress() as any).createProgressStream(new Uint8Array(size), (e: HttpProgressEvent) => events.push(e));
}

describe('Server upload progress stream', () => {
  it('does not report progress before the body is read', async () => {
    const events: HttpProgressEvent[] = [];
    createStream(3 * CHUNK, events);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(events).toEqual([]);
  });

  it('reports progress chunk by chunk as the body is read', async () => {
    const events: HttpProgressEvent[] = [];
    const reader = createStream(2 * CHUNK + 10, events).getReader();

    await reader.read();
    expect(events).toEqual([{ loaded: CHUNK, total: 2 * CHUNK + 10, percentage: 50 }]);

    await reader.read();
    await reader.read();
    const { done } = await reader.read();
    expect(done).toBe(true);
    expect(events.map((e) => e.loaded)).toEqual([CHUNK, 2 * CHUNK, 2 * CHUNK + 10]);
    expect(events[events.length - 1].percentage).toBe(100);
  });
});
