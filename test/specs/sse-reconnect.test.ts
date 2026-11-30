
import { describe, it, expect, baseUrl } from '#test-api';
import { HttpClient } from 'fetchquack';


describe('HttpClient - SSE Reconnection', () => {
    it('should reconnect when server closes connection', async () => {
        const client = new HttpClient();
        const events: any[] = [];
        let completed = false;
        let errorOccurred = false;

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
                errorOccurred = true;
            },
            onComplete: () => {
                console.log('SSE Completed');
                completed = true;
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
});
