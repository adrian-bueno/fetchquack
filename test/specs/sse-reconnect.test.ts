
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient } from 'fetchquack';


describe('HttpClient - SSE Reconnection', () => {
    it('should reconnect when server closes connection', async () => {
        const client = new HttpClient();
        const events: any[] = [];
        let _completed = false;
        let _errorOccurred = false;

        // The /sse-drop endpoint sends one event (id:1), closes,
        // and expects reconnection with Last-Event-ID: 1 to send event 2
        const abortController = new AbortController(); client.sse({ signal: abortController.signal,
            method: 'GET',
            url: `${baseUrl}/sse-drop?retry=50`,
            parseJson: false,
            autoReconnect: true,
            onEvent: (event) => {
                events.push(event);
            },
            onError: (err) => {
                console.log('SSE Error:', err);
                _errorOccurred = true;
            },
            onComplete: () => {
                console.log('SSE Completed');
                _completed = true;
            }
        });

        // Wait for initial event, disconnection, retry delay, and reconnection
        await new Promise(resolve => setTimeout(resolve, 1500));

        abortController.abort();

        // Expect to have received both events
        expect(events.length).toBe(2);
        expect(events[0].data).toBe('First');
        expect(events[0].id).toBe('1');

        expect(events[1]).toBeDefined();
        expect(events[1].data).toBe('Second');
        expect(events[1].id).toBe('2');
    });

    it('should NOT reconnect by default (autoReconnect=false)', async () => {
        const client = new HttpClient();
        const events: any[] = [];

        // The /sse-drop endpoint sends one event, closes.
        const abortController = new AbortController(); client.sse({ signal: abortController.signal,
            method: 'GET',
            url: `${baseUrl}/sse-drop?retry=50`,
            parseJson: false,
            // autoReconnect defaults to false
            onEvent: (event) => {
                events.push(event);
            }
        });

        // Wait for initial event, disconnection, and potential retry
        await new Promise(resolve => setTimeout(resolve, 1500));

        abortController.abort();

        // Expect to have received ONLY the first event
        expect(events.length).toBe(1);
        expect(events[0].data).toBe('First');
    });

    it('calls onComplete when the stream ends and autoReconnect is false', async () => {
        const client = new HttpClient();
        const events: any[] = [];
        let completions = 0;

        await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('onComplete was not called')), 2000);
            client.sse({
                method: 'GET',
                url: `${baseUrl}/sse?count=2&delay=10`,
                onEvent: (event) => events.push(event),
                onComplete: () => {
                    completions++;
                    clearTimeout(timeout);
                    resolve();
                }
            });
        });

        await new Promise(resolve => setTimeout(resolve, 100));
        expect(events.length).toBe(2);
        expect(completions).toBe(1);
    });

    it('calls onError and then onComplete when the request fails and autoReconnect is false', async () => {
        const client = new HttpClient();
        const calls: string[] = [];

        await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('onComplete was not called')), 2000);
            client.sse({
                method: 'GET',
                url: `${baseUrl}/status?code=500`,
                onError: () => calls.push('error'),
                onComplete: () => {
                    calls.push('complete');
                    clearTimeout(timeout);
                    resolve();
                }
            });
        });

        expect(calls).toEqual(['error', 'complete']);
    });

    /** Collects `count` event data values from /sse-last-event-id with fast reconnects. */
    function collectLastEventIds(ids: string, count: number, headers?: Record<string, string>): Promise<string[]> {
        const client = new HttpClient();
        const key = Math.random().toString(36).slice(2);
        const received: string[] = [];
        const controller = new AbortController();
        return new Promise<string[]>((resolve, reject) => {
            const timeout = setTimeout(() => {
                controller.abort();
                reject(new Error(`only received ${JSON.stringify(received)}`));
            }, 3000);
            client.sse({
                method: 'GET',
                url: `${baseUrl}/sse-last-event-id?key=${key}&ids=${encodeURIComponent(ids)}`,
                headers,
                signal: controller.signal,
                autoReconnect: true,
                retryPolicy: { initialInterval: 10, jitter: 0, maxRetries: 10 },
                onEvent: (event) => {
                    received.push(String(event.data));
                    if (received.length === count) {
                        clearTimeout(timeout);
                        controller.abort();
                        resolve(received);
                    }
                }
            });
        });
    }

    it('sends the last event id on reconnect and stops sending it after an empty id', async () => {
        // connection 1 sets id 5, connection 2 resets it with an empty "id:" field
        expect(await collectLastEventIds('5,', 3)).toEqual(['none', '5', 'none']);
    });

    it('replaces a user-provided Last-Event-ID header (any casing) instead of duplicating it', async () => {
        expect(await collectLastEventIds('8', 2, { 'last-event-id': '7' })).toEqual(['7', '8']);
    });

    it('reports an error instead of buffering an event larger than maxEventSize', async () => {
        const client = new HttpClient();
        const error = await new Promise<any>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('no error reported')), 3000);
            client.sse({
                method: 'GET',
                url: `${baseUrl}/sse-huge-line?size=50000`,
                maxEventSize: 1000,
                onError: (err) => {
                    clearTimeout(timeout);
                    resolve(err);
                }
            });
        });
        expect(String(error.message)).toContain('maxEventSize');
    });

    it('closes without reconnecting or reporting an error when the server replies 204 No Content', async () => {
        const client = new HttpClient();
        const key = Math.random().toString(36).slice(2);
        const errors: Error[] = [];
        let completions = 0;

        await new Promise<void>((resolve) => {
            client.sse({
                method: 'GET',
                url: `${baseUrl}/sse-no-content?key=${key}`,
                autoReconnect: true,
                retryPolicy: { initialInterval: 10, jitter: 0 },
                onError: (error) => errors.push(error),
                onComplete: () => {
                    completions++;
                    resolve();
                },
            });
        });
        // Leave time for a reconnect that must not happen
        await new Promise((resolve) => setTimeout(resolve, 100));

        expect(errors).toEqual([]);
        expect(completions).toBe(1);
        const { hits } = await client.fetch<{ hits: number }>({ method: 'GET', url: `${baseUrl}/hits?key=${key}` });
        expect(hits).toBe(1);
    });
});
