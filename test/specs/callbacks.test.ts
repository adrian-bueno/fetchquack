/**
 * Exceptions thrown by user callbacks must not be mistaken for transport errors.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient } from 'fetchquack';

describe('User callback exceptions', () => {
  it('fetchStream: reports an onData exception as-is and keeps streaming', async () => {
    const client = new HttpClient();
    const chunks: string[] = [];
    const errors: unknown[] = [];
    const boom = new Error('boom from onData');

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('stream did not complete')), 3000);
      client.fetchStream({
        method: 'GET',
        url: `${baseUrl}/stream?chunks=3&delay=20`,
        decodeToString: true,
        onData: (chunk) => {
          chunks.push(chunk);
          if (chunks.length === 1) throw boom;
        },
        onError: (error) => errors.push(error),
        onComplete: () => {
          clearTimeout(timeout);
          resolve();
        },
      });
    });

    expect(errors).toEqual([boom]);
    expect(chunks.join('')).toBe('Chunk 1 of 3\nChunk 2 of 3\nChunk 3 of 3\n');
  });

  it('sse: reports an onEvent exception as-is, keeps the connection and does not reconnect', async () => {
    const client = new HttpClient();
    const events: unknown[] = [];
    const errors: unknown[] = [];
    const boom = new Error('boom from onEvent');

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('sse did not complete')), 3000);
      client.sse({
        method: 'GET',
        url: `${baseUrl}/sse?count=3&delay=20&includeId=true`,
        onEvent: (event) => {
          events.push(event.id);
          if (events.length === 1) throw boom;
        },
        onError: (error) => errors.push(error),
        onComplete: () => {
          clearTimeout(timeout);
          resolve();
        },
      });
    });

    expect(errors).toEqual([boom]);
    expect(events).toEqual(['1', '2', '3']);
  });
});
