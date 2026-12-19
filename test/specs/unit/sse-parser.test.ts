/**
 * Unit tests for SseParser (src/common/sse-parser.ts).
 * Pure logic — no network. Runs on every runtime of the shared suite.
 */
import { describe, it, expect } from '#test-api';
import * as fc from 'fast-check';
import { SseParser } from '../../../src/common/sse-parser';
import { HttpError } from '../../../src/common/types';
import type { SseEvent } from '../../../src/common/types';

const encoder = new TextEncoder();

/** Feeds text chunks to a fresh parser and returns all emitted events (after finish()). */
function parse(chunks: Array<string | Uint8Array>, options?: ConstructorParameters<typeof SseParser>[0]): SseEvent[] {
  const parser = new SseParser(options);
  const events: SseEvent[] = [];
  parser.onEvent = (event) => events.push(event);
  for (const chunk of chunks) {
    if (typeof chunk === 'string') parser.feedText(chunk);
    else parser.feedBytes(chunk);
  }
  parser.finish();
  return events;
}

/** Splits `bytes` at the given (sorted, unique) cut points. */
function splitAt(bytes: Uint8Array, cuts: number[]): Uint8Array[] {
  const parts: Uint8Array[] = [];
  let start = 0;
  for (const cut of cuts) {
    parts.push(bytes.slice(start, cut));
    start = cut;
  }
  parts.push(bytes.slice(start));
  return parts;
}

describe('SseParser', () => {
  it('parses a simple event', () => {
    expect(parse(['data: hello\n\n'])).toEqual([{ id: undefined, event: undefined, data: 'hello', retry: undefined }]);
  });

  it('parses event, id and retry fields', () => {
    const [event] = parse(['event: update\nid: 42\nretry: 1500\ndata: x\n\n']);
    expect(event.event).toBe('update');
    expect(event.id).toBe('42');
    expect(event.retry).toBe(1500);
    expect(event.data).toBe('x');
  });

  it('joins multiple data lines with newlines', () => {
    expect(parse(['data: a\ndata: b\ndata:\ndata: c\n\n'])[0].data).toBe('a\nb\n\nc');
  });

  it('accepts LF, CRLF and CR line endings', () => {
    for (const eol of ['\n', '\r\n', '\r']) {
      const events = parse([`data: one${eol}${eol}data: two${eol}${eol}`]);
      expect(events.map((e) => e.data)).toEqual(['one', 'two']);
    }
  });

  it('handles a CRLF split across chunks without dispatching an extra event', () => {
    const events = parse(['data: one\r', '\n\r', '\ndata: two\r\n\r\n']);
    expect(events.map((e) => e.data)).toEqual(['one', 'two']);
  });

  it('dispatches events across arbitrary chunk boundaries', () => {
    const events = parse(['da', 'ta: hel', 'lo\n', '\nda', 'ta: world\n\n']);
    expect(events.map((e) => e.data)).toEqual(['hello', 'world']);
  });

  it('ignores comment lines', () => {
    expect(parse([': keep-alive\ndata: x\n: another\n\n']).map((e) => e.data)).toEqual(['x']);
  });

  it('ignores unknown fields', () => {
    expect(parse(['foo: bar\ndata: x\n\n'])).toEqual([{ id: undefined, event: undefined, data: 'x', retry: undefined }]);
  });

  it('treats a line without colon as a field with an empty value', () => {
    expect(parse(['data\n\n'])[0].data).toBe('');
  });

  it('strips only one optional leading space', () => {
    expect(parse(['data:  two spaces\n\n'])[0].data).toBe(' two spaces');
    expect(parse(['data:nospace\n\n'])[0].data).toBe('nospace');
  });

  it('keeps the leading space when stripOptionalSpace is false', () => {
    expect(parse(['data: x\n\n'], { stripOptionalSpace: false })[0].data).toBe(' x');
  });

  it('strips a UTF-8 BOM only at the start of the stream', () => {
    const events = parse(['﻿data: a\n\n', '﻿data: b\n\n']);
    expect(events[0].data).toBe('a');
    expect(events.length).toBe(1); // "﻿data" is an unknown field later in the stream
  });

  it('ignores ids that contain NUL', () => {
    expect(parse(['id: a\0b\ndata: x\n\n'])[0].id).toBeUndefined();
  });

  it('only accepts retry values made of ASCII digits', () => {
    expect(parse(['retry: 10s\ndata: x\n\n'])[0].retry).toBeUndefined();
    expect(parse(['retry: -5\ndata: x\n\n'])[0].retry).toBeUndefined();
    expect(parse(['retry: 250\ndata: x\n\n'])[0].retry).toBe(250);
  });

  it('parses JSON data when parseJson is true and falls back to the raw string', () => {
    const events = parse(['data: {"a":1}\n\n', 'data: not json\n\n'], { parseJson: true });
    expect(events[0].data).toEqual({ a: 1 });
    expect(events[1].data).toBe('not json');
  });

  it('emits a pending event on finish() without a trailing blank line', () => {
    expect(parse(['data: last']).map((e) => e.data)).toEqual(['last']);
  });

  it('decodes multi-byte UTF-8 characters split across byte chunks', () => {
    const bytes = encoder.encode('data: héllo 🦆\n\n');
    const duck = bytes.indexOf(0xf0);
    const events = parse([bytes.slice(0, duck + 2), bytes.slice(duck + 2)]);
    expect(events[0].data).toBe('héllo 🦆');
  });

  it('reset() clears buffered state', () => {
    const parser = new SseParser();
    const events: SseEvent[] = [];
    parser.onEvent = (event) => events.push(event);
    parser.feedText('data: partial');
    parser.reset();
    parser.feedText('data: fresh\n\n');
    expect(events.map((e) => e.data)).toEqual(['fresh']);
  });

  it('produces the same events for any byte chunking (property)', () => {
    const line = fc.string({ unit: 'grapheme' }).map((s) => s.replace(/[\r\n]/g, ''));
    const eventArb = fc.record({
      event: fc.option(fc.constantFrom('message', 'update', 'ping'), { nil: undefined }),
      id: fc.option(fc.stringMatching(/^[a-z0-9]{1,6}$/), { nil: undefined }),
      data: fc.array(line, { minLength: 1, maxLength: 3 }),
    });
    const eolArb = fc.constantFrom('\n', '\r\n', '\r');

    fc.assert(
      fc.property(
        fc.array(eventArb, { minLength: 1, maxLength: 5 }),
        eolArb,
        fc.array(fc.nat(), { maxLength: 8 }),
        (events, eol, rawCuts) => {
          const text = events
            .map(
              (e) =>
                [
                  e.event !== undefined ? `event: ${e.event}` : null,
                  e.id !== undefined ? `id: ${e.id}` : null,
                  ...e.data.map((d) => `data: ${d}`),
                ]
                  .filter((l) => l !== null)
                  .join(eol) +
                eol +
                eol
            )
            .join('');
          const bytes = encoder.encode(text);
          const cuts = [...new Set(rawCuts.map((c) => c % (bytes.length + 1)))].sort((a, b) => a - b);

          const whole = parse([bytes]);
          const chunked = parse(splitAt(bytes, cuts));
          expect(chunked).toEqual(whole);
          expect(whole.map((e) => e.data)).toEqual(events.map((e) => e.data.join('\n')));
        }
      ),
      { numRuns: 200 }
    );
  });

  it('processes a very long line fed in many small chunks in linear time', () => {
    const parser = new SseParser();
    const events: SseEvent[] = [];
    parser.onEvent = (event) => events.push(event);
    const piece = 'x'.repeat(100);
    const start = Date.now();
    parser.feedText('data: ');
    for (let i = 0; i < 8000; i++) parser.feedText(piece);
    parser.feedText('\n\n');
    expect(Date.now() - start).toBeLessThan(1000);
    expect((events[0].data as string).length).toBe(800_000);
  });

  it('throws when a line exceeds maxEventSize', () => {
    const parser = new SseParser({ maxEventSize: 100 });
    let caught: unknown;
    try {
      parser.feedText(`data: ${'x'.repeat(200)}`);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HttpError);
    expect((caught as HttpError).message).toContain('maxEventSize');
  });

  it('throws when the data of one event exceeds maxEventSize across lines', () => {
    const parser = new SseParser({ maxEventSize: 100 });
    expect(() => parser.feedText(`data: ${'x'.repeat(60)}\n`.repeat(2))).toThrow('maxEventSize');
  });

  it('accepts events up to maxEventSize', () => {
    const events = parse([`data: ${'x'.repeat(90)}\n\n`], { maxEventSize: 100 });
    expect((events[0].data as string).length).toBe(90);
  });
});
