/**
 * Request bodies: JSON objects, strings and every native BodyInit type,
 * on the regular path and on the progress path (XMLHttpRequest / streams).
 */
import { describe, it, expect, baseUrl, runtime } from '#test-api';
import { HttpClient } from 'fetchquack';

interface FormEcho {
  contentType: string;
  fields: Record<string, string>;
}

interface BinaryEcho {
  contentType: string | null;
  bytes: number[];
}

const BYTES = [0, 1, 2, 250, 255];

const paths = [
  { name: 'regular path', progress: {} },
  { name: 'progress path', progress: { onUploadProgress: () => {} } },
];

for (const { name, progress } of paths) {
  describe(`Request bodies (${name})`, () => {
    for (const value of [0, false]) {
      it(`sends the falsy JSON value ${value} as JSON`, async () => {
        const client = new HttpClient();
        const result = await client.fetch<BinaryEcho>({ method: 'POST', url: `${baseUrl}/echo-binary`, body: value, ...progress });
        expect(result.contentType).toBe('application/json');
        expect(new TextDecoder().decode(new Uint8Array(result.bytes))).toBe(String(value));
      });
    }

    it('sends plain objects as JSON', async () => {
      const client = new HttpClient();
      const result = await client.fetch<BinaryEcho>({ method: 'POST', url: `${baseUrl}/echo-binary`, body: { a: 1 }, ...progress });
      expect(result.contentType).toBe('application/json');
      expect(new TextDecoder().decode(new Uint8Array(result.bytes))).toBe('{"a":1}');
    });

    it('sends FormData as multipart/form-data', async () => {
      const client = new HttpClient();
      const form = new FormData();
      form.append('name', 'duck');
      form.append('file', new Blob(['quack'], { type: 'text/plain' }), 'duck.txt');

      const result = await client.fetch<FormEcho>({ method: 'POST', url: `${baseUrl}/form-echo`, body: form, ...progress });
      expect(result.contentType).toContain('multipart/form-data; boundary=');
      expect(result.fields).toEqual({ name: 'duck', file: 'file:duck.txt:5' });
    });

    it('sends URLSearchParams as application/x-www-form-urlencoded', async () => {
      const client = new HttpClient();
      const body = new URLSearchParams({ name: 'duck', sound: 'quack quack' });

      const result = await client.fetch<FormEcho>({ method: 'POST', url: `${baseUrl}/form-echo`, body, ...progress });
      expect(result.contentType).toContain('application/x-www-form-urlencoded');
      expect(result.fields).toEqual({ name: 'duck', sound: 'quack quack' });
    });

    it('sends a Blob as-is with its type', async () => {
      const client = new HttpClient();
      const body = new Blob([new Uint8Array(BYTES)], { type: 'application/x-duck' });

      const result = await client.fetch<BinaryEcho>({ method: 'POST', url: `${baseUrl}/echo-binary`, body, ...progress });
      expect(result.bytes).toEqual(BYTES);
      expect(result.contentType).toBe('application/x-duck');
    });

    it('sends a Uint8Array as raw bytes', async () => {
      const client = new HttpClient();
      const result = await client.fetch<BinaryEcho>({
        method: 'POST',
        url: `${baseUrl}/echo-binary`,
        body: new Uint8Array(BYTES),
        headers: { 'Content-Type': 'application/octet-stream' },
        ...progress,
      });
      expect(result.bytes).toEqual(BYTES);
      expect(result.contentType).toBe('application/octet-stream');
    });

    it('sends an ArrayBuffer as raw bytes', async () => {
      const client = new HttpClient();
      const result = await client.fetch<BinaryEcho>({
        method: 'POST',
        url: `${baseUrl}/echo-binary`,
        body: new Uint8Array(BYTES).buffer,
        headers: { 'Content-Type': 'application/octet-stream' },
        ...progress,
      });
      expect(result.bytes).toEqual(BYTES);
    });

    // Streaming request bodies need HTTP/2 in browsers; server runtimes support them over HTTP/1.1.
    if (runtime !== 'browser') {
      it('sends a ReadableStream body', async () => {
        const client = new HttpClient();
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(BYTES.slice(0, 2)));
            controller.enqueue(new Uint8Array(BYTES.slice(2)));
            controller.close();
          },
        });
        const result = await client.fetch<BinaryEcho>({
          method: 'POST',
          url: `${baseUrl}/echo-binary`,
          body,
          headers: { 'Content-Type': 'application/octet-stream' },
          ...progress,
        });
        expect(result.bytes).toEqual(BYTES);
      });
    }
  });
}

describe('Request bodies (fetchStream and sse)', () => {
  it('fetchStream sends FormData as multipart/form-data', async () => {
    const client = new HttpClient();
    const form = new FormData();
    form.append('name', 'duck');

    const text = await new Promise<string>((resolve, reject) => {
      let data = '';
      client.fetchStream({
        method: 'POST',
        url: `${baseUrl}/form-echo`,
        body: form,
        decodeToString: true,
        onData: (chunk) => (data += chunk),
        onError: reject,
        onComplete: () => resolve(data),
      });
    });
    const result = JSON.parse(text) as FormEcho;
    expect(result.contentType).toContain('multipart/form-data');
    expect(result.fields).toEqual({ name: 'duck' });
  });
});
