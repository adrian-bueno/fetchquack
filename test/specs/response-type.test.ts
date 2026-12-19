/**
 * responseType: 'json' | 'text' | 'bytes' picks how fetch() reads the body, and takes precedence over
 * the deprecated parseJson / decodeToString flags.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpJsonParseError } from 'fetchquack';

const paths = [
  { name: 'regular path', progress: {} },
  { name: 'progress path', progress: { onDownloadProgress: () => {} } },
];

for (const { name, progress } of paths) {
  describe(`responseType (${name})`, () => {
    it("'json' parses the body (same as the default)", async () => {
      const client = new HttpClient();
      const result = await client.fetch<{ message: string }>({ method: 'GET', url: `${baseUrl}/json`, responseType: 'json', ...progress });
      expect(result.message).toBe('Hello, World!');
    });

    it("'text' returns the raw body as a string", async () => {
      const client = new HttpClient();
      const result = await client.fetch({ method: 'GET', url: `${baseUrl}/json`, responseType: 'text', ...progress });
      expect(typeof result).toBe('string');
      expect(JSON.parse(result).message).toBe('Hello, World!');
    });

    it("'bytes' returns a Uint8Array", async () => {
      const client = new HttpClient();
      const result = await client.fetch({ method: 'GET', url: `${baseUrl}/download?size=300`, responseType: 'bytes', ...progress });
      expect(result).toBeInstanceOf(Uint8Array);
      expect(result.length).toBe(300);
      expect(result[0]).toBe('x'.charCodeAt(0));
    });

    it("'json' honours emptyBody: 'undefined'", async () => {
      const client = new HttpClient();
      const result = await client.fetch({
        method: 'DELETE',
        url: `${baseUrl}/no-content`,
        responseType: 'json',
        emptyBody: 'undefined',
        ...progress,
      });
      expect(result).toBeUndefined();
    });

    it("'json' rejects with HttpJsonParseError for a body that is not JSON", async () => {
      const client = new HttpClient();
      let caught: unknown;
      try {
        await client.fetch({ method: 'POST', url: `${baseUrl}/echo`, body: 'not json', responseType: 'json', ...progress });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(HttpJsonParseError);
    });

    it('takes precedence over parseJson and decodeToString', async () => {
      const client = new HttpClient();
      const json: any = await client.fetch({
        method: 'GET',
        url: `${baseUrl}/json`,
        responseType: 'json',
        parseJson: false,
        ...progress,
      } as any);
      expect(json.message).toBe('Hello, World!');
      const text: unknown = await client.fetch({
        method: 'GET',
        url: `${baseUrl}/json`,
        responseType: 'text',
        decodeToString: false,
        ...progress,
      } as any);
      expect(typeof text).toBe('string');
    });

    it('keeps the deprecated flags working when responseType is not set', async () => {
      const client = new HttpClient();
      const text = await client.fetch({ method: 'GET', url: `${baseUrl}/json`, parseJson: false, ...progress });
      expect(typeof text).toBe('string');
      const bytes = await client.fetch({ method: 'GET', url: `${baseUrl}/json`, decodeToString: false, ...progress });
      expect(bytes).toBeInstanceOf(Uint8Array);
    });
  });
}
