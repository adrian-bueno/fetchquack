/**
 * Unit tests for the shared request helpers (src/common/fetch-common.ts).
 */
import { describe, it, expect } from '#test-api';
import { truncateText, safeJsonParse, ensureContentType, executeInterceptorChain } from '../../../src/common/fetch-common';
import { HttpError, HttpJsonParseError } from '../../../src/common/types';
import type { HttpInterceptorContext, HttpInterceptorFn, HttpInterceptorResponse } from '../../../src/common/types';

function context(overrides: Partial<HttpInterceptorContext> = {}): HttpInterceptorContext {
  return { method: 'GET', url: 'http://example.test/', body: null, headers: {}, metadata: {}, ...overrides };
}

function fakeResponse(status = 200): HttpInterceptorResponse {
  return { status, statusText: 'OK', headers: new Headers(), ok: status >= 200 && status < 300, response: new Response(null, { status }) };
}

describe('fetch-common helpers', () => {
  describe('truncateText', () => {
    it('keeps short text unchanged', () => {
      expect(truncateText('abc', 5)).toBe('abc');
    });

    it('truncates long text and appends an ellipsis', () => {
      expect(truncateText('abcdef', 3)).toBe('abc...');
    });

    it('defaults to 500 characters', () => {
      expect(truncateText('x'.repeat(600)).length).toBe(503);
    });
  });

  describe('safeJsonParse', () => {
    it('parses valid JSON', () => {
      expect(safeJsonParse<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
    });

    it('throws HttpJsonParseError (an HttpError) with truncated response text', () => {
      const text = `<html>${'x'.repeat(1000)}`;
      let caught: unknown;
      try {
        safeJsonParse(text);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(HttpJsonParseError);
      expect(caught).toBeInstanceOf(HttpError);
      const parseError = caught as HttpJsonParseError;
      expect(parseError.statusCode).toBe(0);
      expect(parseError.responseText.length).toBe(503);
      expect(parseError.error).toBeInstanceOf(Error);
    });
  });

  describe('ensureContentType', () => {
    it('sets text/plain for string bodies', () => {
      const headers: Record<string, string> = {};
      ensureContentType(headers, 'hello');
      expect(headers['Content-Type']).toBe('text/plain');
    });

    it('sets application/json for object bodies', () => {
      const headers: Record<string, string> = {};
      ensureContentType(headers, { a: 1 });
      expect(headers['Content-Type']).toBe('application/json');
    });

    it('does nothing without a body', () => {
      const headers: Record<string, string> = {};
      ensureContentType(headers, null);
      expect(headers).toEqual({});
    });

    it('keeps an explicit Content-Type', () => {
      const headers: Record<string, string> = { 'content-type': 'application/xml' };
      ensureContentType(headers, '<a/>');
      expect(headers).toEqual({ 'content-type': 'application/xml' });
    });
  });

  describe('executeInterceptorChain', () => {
    it('runs interceptors in order around the final handler', async () => {
      const calls: string[] = [];
      const make =
        (name: string): HttpInterceptorFn =>
        async (ctx, next) => {
          calls.push(`${name}:before`);
          const response = await next(ctx);
          calls.push(`${name}:after`);
          return response;
        };

      await executeInterceptorChain(context(), [make('a'), make('b')], async () => {
        calls.push('handler');
        return fakeResponse();
      });

      expect(calls).toEqual(['a:before', 'b:before', 'handler', 'b:after', 'a:after']);
    });

    it('passes the context modified by an interceptor to the next step', async () => {
      let seen: HttpInterceptorContext | undefined;
      const addHeader: HttpInterceptorFn = (ctx, next) => next({ ...ctx, headers: { ...ctx.headers, 'X-Test': '1' } });

      await executeInterceptorChain(context(), [addHeader], async (ctx) => {
        seen = ctx;
        return fakeResponse();
      });

      expect(seen?.headers['X-Test']).toBe('1');
    });

    it('lets an interceptor short-circuit the chain', async () => {
      let handlerCalled = false;
      const cached: HttpInterceptorFn = async () => fakeResponse(204);

      const response = await executeInterceptorChain(context(), [cached], async () => {
        handlerCalled = true;
        return fakeResponse();
      });

      expect(response.status).toBe(204);
      expect(handlerCalled).toBe(false);
    });

    it('calls the final handler directly when there are no interceptors', async () => {
      const response = await executeInterceptorChain(context(), [], async () => fakeResponse(201));
      expect(response.status).toBe(201);
    });
  });
});
