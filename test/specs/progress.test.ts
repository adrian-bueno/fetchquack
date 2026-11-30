/**
 * Upload/download progress paths (XMLHttpRequest in browsers, fetch + streams on server runtimes).
 */
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient, HttpJsonParseError } from 'fetchquack';

describe('Progress path errors', () => {
  it('rejects with HttpJsonParseError for an invalid JSON body when tracking download progress', async () => {
    const client = new HttpClient();
    const progress: Array<{ loaded: number; total?: number }> = [];
    let caught: unknown;
    try {
      await client.fetch({
        method: 'POST',
        url: `${baseUrl}/echo`,
        body: 'not json',
        onDownloadProgress: (event) => progress.push(event),
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpJsonParseError);
    expect((caught as HttpJsonParseError).responseText).toBe('not json');
    // No synthetic "fallback" progress events (loaded: 1 / total: 1)
    expect(progress.some((event) => event.loaded === 1 && event.total === 1)).toBe(false);
  });
});
