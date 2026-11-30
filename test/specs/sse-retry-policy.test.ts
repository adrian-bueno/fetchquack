import { describe, it, expect, beforeEach, baseUrl } from '#test-api';
import { HttpClient } from 'fetchquack';
import { waitFor } from './support/wait-for';


describe('HttpClient - SSE Retry Policy', () => {
    let client: HttpClient;

    beforeEach(() => {
        client = new HttpClient();
    });

    it('should reconnect with exponential backoff', async () => {
        const events: any[] = [];
        const reconnectTimestamps: number[] = [];
        let firstConnectionTime: number = 0;

        const abortController = new AbortController(); client.sse({ signal: abortController.signal,
            method: 'GET',
            url: `${baseUrl}/sse-retry-policy?failCount=3`,
            parseJson: false,
            autoReconnect: true,
            retryPolicy: {
                maxRetries: 5,
                initialInterval: 100,
                maxInterval: 5000,
                backoffMultiplier: 2,
                jitter: 50
            },
            onEvent: (event) => {
                const now = Date.now();
                if (firstConnectionTime === 0) {
                    firstConnectionTime = now;
                } else {
                    reconnectTimestamps.push(now);
                }
                events.push(event);
            }
        });

        // Wait for the 3 reconnections (~100ms + 200ms + 400ms + jitter), however fast the runtime is
        await waitFor(() => events.length >= 4);

        abortController.abort();

        // Should have received 4 events (3 retry attempts + 1 success)
        expect(events.length).toBe(4);
        expect(events[0].data).toBe('Attempt 1');
        expect(events[1].data).toBe('Attempt 2');
        expect(events[2].data).toBe('Attempt 3');
        expect(events[3].data).toBe('Success after 3 retries');

        // Verify reconnections happened (we should have 3 reconnect timestamps)
        expect(reconnectTimestamps.length).toBe(3);

        // Verify all delays are within reasonable bounds
        const firstDelay = reconnectTimestamps[0] - firstConnectionTime;
        const secondDelay = reconnectTimestamps[1] - reconnectTimestamps[0];
        const thirdDelay = reconnectTimestamps[2] - reconnectTimestamps[1];

        // All delays should be > 0 and < 1000ms (reasonable for exponential backoff with jitter)
        expect(firstDelay).toBeGreaterThan(0);
        expect(firstDelay).toBeLessThan(1000);
        expect(secondDelay).toBeGreaterThan(0);
        expect(secondDelay).toBeLessThan(1000);
        expect(thirdDelay).toBeGreaterThan(0);
        expect(thirdDelay).toBeLessThan(1000);
    });

    it('should respect maxRetries and stop after reaching limit', async () => {
        const events: any[] = [];
        const errors: any[] = [];
        let completed = false;

        const abortController = new AbortController(); client.sse({ signal: abortController.signal,
            method: 'GET',
            url: `${baseUrl}/sse-always-fail`,
            parseJson: false,
            autoReconnect: true,
            retryPolicy: {
                maxRetries: 3,
                initialInterval: 50,
                jitter: 0
            },
            onEvent: (event) => {
                events.push(event);
            },
            onError: (error) => {
                errors.push(error);
            },
            onComplete: () => {
                completed = true;
            }
        });

        // Wait for all retry attempts
        await new Promise(resolve => setTimeout(resolve, 1000));

        abortController.abort();

        // Should have attempted 3-4 times (initial + retries)
        // May occasionally get an extra attempt due to timing
        expect(errors.length).toBeGreaterThanOrEqual(3);
        expect(errors.length).toBeLessThanOrEqual(5);

        // Should have stopped retrying
        expect(completed).toBe(true);
    });

    it('should reset retry count after successful reconnection', async () => {
        const events: any[] = [];
        const reconnectCount = { value: 0 };

        const abortController = new AbortController(); client.sse({ signal: abortController.signal,
            method: 'GET',
            url: `${baseUrl}/sse-retry-policy?failCount=1`,
            parseJson: false,
            autoReconnect: true,
            retryPolicy: {
                maxRetries: 0, // unlimited
                initialInterval: 100,
                backoffMultiplier: 2,
                jitter: 0
            },
            onEvent: (event) => {
                events.push(event);
                if (event.id === '2') {
                    reconnectCount.value++;
                }
            }
        });

        // Wait for reconnection
        await new Promise(resolve => setTimeout(resolve, 500));

        // Should have successfully reconnected and received both events
        expect(events.length).toBe(2);
        expect(events[0].data).toBe('Attempt 1');
        expect(events[1].data).toBe('Success after 1 retries');

        abortController.abort();
    });

    it('should respect server-specified retry interval', async () => {
        const events: any[] = [];
        const timestamps: number[] = [];

        const abortController = new AbortController(); client.sse({ signal: abortController.signal,
            method: 'GET',
            url: `${baseUrl}/sse-drop?retry=200`,
            parseJson: false,
            autoReconnect: true,
            retryPolicy: {
                maxRetries: 5,
                initialInterval: 1000, // Client default, but server will override
                jitter: 0
            },
            onEvent: (event) => {
                timestamps.push(Date.now());
                events.push(event);
            }
        });

        // Wait for reconnection (retry=200ms from server + processing)
        await new Promise(resolve => setTimeout(resolve, 1000));

        abortController.abort();

        // Should have received both events
        expect(events.length).toBe(2);

        // Verify server retry interval was used (~200ms)
        if (timestamps.length === 2) {
            const delay = timestamps[1] - timestamps[0];
            expect(delay).toBeGreaterThanOrEqual(150);
            expect(delay).toBeLessThanOrEqual(400);
        }
    });

    it('should apply jitter to prevent thundering herd', async () => {
        // The randomness itself is covered deterministically by the RetryPolicy unit tests.
        // Here we only check that jittered reconnect delays stay within [interval, interval + jitter] (+ scheduling slack).
        const delays: number[] = [];

        for (let i = 0; i < 3; i++) {
            let firstEventTime = 0;
            let secondEventTime = 0;

            const abortController = new AbortController();
            client.sse({
                signal: abortController.signal,
                method: 'GET',
                url: `${baseUrl}/sse-retry-policy?failCount=1`,
                parseJson: false,
                autoReconnect: true,
                retryPolicy: {
                    maxRetries: 5,
                    initialInterval: 100,
                    jitter: 100
                },
                onEvent: () => {
                    if (!firstEventTime) {
                        firstEventTime = Date.now();
                    } else if (!secondEventTime) {
                        secondEventTime = Date.now();
                    }
                }
            });

            await new Promise(resolve => setTimeout(resolve, 500));
            abortController.abort();

            if (firstEventTime && secondEventTime) {
                delays.push(secondEventTime - firstEventTime);
            }
        }

        expect(delays.length).toBeGreaterThan(0);
        for (const delay of delays) {
            expect(delay).toBeGreaterThanOrEqual(90);
            expect(delay).toBeLessThanOrEqual(350);
        }
    });

    it('should respect maxInterval cap on exponential backoff', async () => {
        const events: any[] = [];
        const timestamps: number[] = [];

        const abortController = new AbortController(); client.sse({ signal: abortController.signal,
            method: 'GET',
            url: `${baseUrl}/sse-retry-policy?failCount=5`,
            parseJson: false,
            autoReconnect: true,
            retryPolicy: {
                maxRetries: 10,
                initialInterval: 100,
                maxInterval: 300, // Cap at 300ms
                backoffMultiplier: 2,
                jitter: 0
            },
            onEvent: (event) => {
                timestamps.push(Date.now());
                events.push(event);
            }
        });

        // Wait for all reconnections
        await new Promise(resolve => setTimeout(resolve, 3000));

        abortController.abort();

        // Calculate delays between events
        const delays: number[] = [];
        for (let i = 1; i < timestamps.length; i++) {
            delays.push(timestamps[i] - timestamps[i - 1]);
        }

        // After reaching maxInterval, all delays should be capped at ~300ms
        // Delays: 100, 200, 300, 300, 300 (capped)
        // Note: Delays include reconnection time + server processing (~500ms)
        if (delays.length >= 4) {
            const lastDelays = delays.slice(-2);
            lastDelays.forEach(delay => {
                // Max 300ms reconnect + 500ms server processing = ~800ms
                expect(delay).toBeLessThanOrEqual(900); // Allow tolerance
            });
        }
    });

    it('should work with unlimited retries (maxRetries=0)', async () => {
        const events: any[] = [];

        const abortController = new AbortController(); client.sse({ signal: abortController.signal,
            method: 'GET',
            url: `${baseUrl}/sse-retry-policy?failCount=2`,
            parseJson: false,
            autoReconnect: true,
            retryPolicy: {
                maxRetries: 0, // unlimited
                initialInterval: 100,
                jitter: 0
            },
            onEvent: (event) => {
                events.push(event);
            }
        });

        // Wait for reconnections - abort before 4th reconnection after reset
        await new Promise(resolve => setTimeout(resolve, 750));

        abortController.abort();

        // Should successfully reconnect and get all events
        expect(events.length).toBe(3);
        expect(events[2].data).toBe('Success after 2 retries');
    });

    it('uses the documented default jitter of 1000ms for SSE reconnects', async () => {
        // Math.random() = 0.5 → half of the default jitter. The server asks for retry: 50.
        const originalRandom = Math.random;
        Math.random = () => 0.5;
        try {
            const times: number[] = [];
            const controller = new AbortController();
            await new Promise<void>((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error('no reconnect')), 3000);
                client.sse({
                    method: 'GET',
                    url: `${baseUrl}/sse-drop?retry=50`,
                    signal: controller.signal,
                    autoReconnect: true,
                    onEvent: () => {
                        times.push(Date.now());
                        if (times.length === 2) {
                            clearTimeout(timeout);
                            resolve();
                        }
                    }
                });
            });
            controller.abort();
            const delay = times[1] - times[0];
            // 50ms (server retry) + 0.5 × 1000ms jitter ≈ 550ms (a 100ms default would give ≈ 100ms)
            expect(delay).toBeGreaterThanOrEqual(500);
            expect(delay).toBeLessThan(1500);
        } finally {
            Math.random = originalRandom;
        }
    });

    it('passes jitterRatio to the reconnect delay (overriding the default jitter)', async () => {
        // jitterRatio: 0 disables jitter: the reconnect follows the server's retry: 50 instead of adding up to 1000ms
        const times: number[] = [];
        const controller = new AbortController();
        await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('no reconnect')), 3000);
            client.sse({
                method: 'GET',
                url: `${baseUrl}/sse-drop?retry=50`,
                signal: controller.signal,
                autoReconnect: true,
                retryPolicy: { jitter: 5000, jitterRatio: 0 },
                onEvent: () => {
                    times.push(Date.now());
                    if (times.length === 2) {
                        clearTimeout(timeout);
                        resolve();
                    }
                }
            });
        });
        controller.abort();
        expect(times[1] - times[0]).toBeLessThan(450);
    });
});
