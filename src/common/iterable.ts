import type { StreamHooks } from './fetch-common';
import type { HttpStreamHandle } from './types';

/**
 * Where a stream started by {@link createIterable} delivers its items.
 * @internal
 */
export interface IterableSink<T> {
  /** Queues an item for the consumer */
  push(item: T): void;
  /** Hooks to pass to `runHttpStream` / `runSse`: the end of the stream and backpressure */
  hooks: StreamHooks;
}

/**
 * Turns a callback-based stream into a lazy async iterator.
 *
 * - The stream starts on the first `next()` (the first `for await` step), not when the iterator is created.
 * - Reading waits while the consumer has unconsumed items (backpressure), so a slow consumer doesn't buffer the whole response.
 * - The error that ends the stream is thrown from `next()`; a clean end (or an abort) finishes the iteration.
 * - `return()` (`break`, `return` or a thrown error in the loop body) closes the stream.
 *
 * @param start - Starts the stream, delivering to the sink
 * @internal
 */
export function createIterable<T>(start: (sink: IterableSink<T>) => HttpStreamHandle): AsyncIterableIterator<T> {
  const queue: T[] = [];
  let handle: HttpStreamHandle | undefined;
  let ended = false;
  let failure: Error | undefined;
  // The consumer waiting for an item, and the producer waiting for the consumer
  let wakeConsumer: (() => void) | undefined;
  let wakeProducer: (() => void) | undefined;

  const resume = (waiter: (() => void) | undefined) => waiter?.();
  const wake = () => {
    const consumer = wakeConsumer;
    wakeConsumer = undefined;
    resume(consumer);
  };
  const releaseProducer = () => {
    const producer = wakeProducer;
    wakeProducer = undefined;
    resume(producer);
  };

  const sink: IterableSink<T> = {
    push(item) {
      if (ended) return;
      queue.push(item);
      wake();
    },
    hooks: {
      onEnd(error) {
        ended = true;
        failure = error;
        wake();
        releaseProducer();
      },
      beforeRead() {
        if (ended || queue.length === 0) return undefined;
        return new Promise<void>((resolve) => {
          wakeProducer = resolve;
        });
      },
    },
  };

  const iterator: AsyncIterableIterator<T> = {
    async next(): Promise<IteratorResult<T>> {
      handle ??= start(sink);
      while (queue.length === 0 && !ended) {
        await new Promise<void>((resolve) => {
          wakeConsumer = resolve;
        });
      }
      if (queue.length > 0) {
        const value = queue.shift() as T;
        if (queue.length === 0) releaseProducer();
        return { value, done: false };
      }
      if (failure) {
        const error = failure;
        failure = undefined;
        throw error;
      }
      return { value: undefined, done: true };
    },
    async return(): Promise<IteratorResult<T>> {
      ended = true;
      failure = undefined;
      queue.length = 0;
      handle?.close();
      releaseProducer();
      return { value: undefined, done: true };
    },
    [Symbol.asyncIterator]() {
      return iterator;
    },
  };
  return iterator;
}
