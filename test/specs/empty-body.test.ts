/**
 * Empty 2xx bodies with JSON parsing: HttpJsonParseError by default (1.x), undefined with emptyBody: 'undefined'.
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpJsonParseError } from 'fetchquack';

const paths = [
  { name: 'regular path', progress: {} },
  { name: 'progress path', progress: { onDownloadProgress: () => {} } },
];

for (const { name, progress } of paths) {
  describe(`Empty response bodies (${name})`, () => {
    it('rejects with HttpJsonParseError by default', async () => {
      const client = new HttpClient();
      let caught: unknown;
      try {
        await client.fetch({ method: 'DELETE', url: `${baseUrl}/no-content`, ...progress });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(HttpJsonParseError);
    });

    it("resolves undefined for 204 No Content with emptyBody: 'undefined'", async () => {
      const client = new HttpClient();
      const result = await client.fetch({ method: 'DELETE', url: `${baseUrl}/no-content`, emptyBody: 'undefined', ...progress });
      expect(result).toBeUndefined();
    });

    it("resolves undefined for an empty 200 body with emptyBody: 'undefined'", async () => {
      const client = new HttpClient();
      const result = await client.fetch({ method: 'GET', url: `${baseUrl}/no-content?status=200`, emptyBody: 'undefined', ...progress });
      expect(result).toBeUndefined();
    });

    it("still parses non-empty bodies with emptyBody: 'undefined'", async () => {
      const client = new HttpClient();
      const result = await client.fetch<{ message: string }>({
        method: 'GET',
        url: `${baseUrl}/json`,
        emptyBody: 'undefined',
        ...progress,
      });
      expect(result).toHaveProperty('message');
    });

    it("still rejects invalid JSON with emptyBody: 'undefined'", async () => {
      const client = new HttpClient();
      let caught: unknown;
      try {
        await client.fetch({ method: 'POST', url: `${baseUrl}/echo`, body: 'not json', emptyBody: 'undefined', ...progress });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(HttpJsonParseError);
    });
  });
}
