/**
 * Unit tests for buildUrl (src/common/url.ts): baseUrl joining and query serialization.
 */
import { describe, it, expect } from '#test-api';
import { buildUrl } from '../../../src/common/url';

describe('buildUrl', () => {
  it('returns the URL unchanged without baseUrl or query', () => {
    expect(buildUrl(undefined, '/users')).toBe('/users');
  });

  it('joins baseUrl and a relative URL with exactly one slash', () => {
    expect(buildUrl('https://api.example/v1', '/users')).toBe('https://api.example/v1/users');
    expect(buildUrl('https://api.example/v1/', 'users')).toBe('https://api.example/v1/users');
    expect(buildUrl('https://api.example/v1//', '/users')).toBe('https://api.example/v1/users');
    expect(buildUrl('https://api.example/v1', 'users')).toBe('https://api.example/v1/users');
    expect(buildUrl('/api', 'users')).toBe('/api/users');
  });

  it('uses baseUrl alone for an empty URL', () => {
    expect(buildUrl('https://api.example/v1', '')).toBe('https://api.example/v1');
  });

  it('ignores baseUrl for absolute and protocol-relative URLs', () => {
    expect(buildUrl('https://api.example', 'https://other.example/x')).toBe('https://other.example/x');
    expect(buildUrl('https://api.example', 'HTTP://other.example/x')).toBe('HTTP://other.example/x');
    expect(buildUrl('https://api.example', '//cdn.example/x')).toBe('//cdn.example/x');
    expect(buildUrl('https://api.example', 'data:text/plain,hi')).toBe('data:text/plain,hi');
  });

  it('serializes query parameters, skipping null and undefined and repeating array keys', () => {
    expect(buildUrl(undefined, '/s', { q: 'duck & quack', page: 2, draft: false, a: null, b: undefined, tag: ['x', 'y'] })).toBe(
      '/s?q=duck+%26+quack&page=2&draft=false&tag=x&tag=y'
    );
  });

  it('appends to an existing query string and keeps the fragment last', () => {
    expect(buildUrl(undefined, '/s?a=1', { b: 2 })).toBe('/s?a=1&b=2');
    expect(buildUrl(undefined, '/s?', { b: 2 })).toBe('/s?b=2');
    expect(buildUrl(undefined, '/s?a=1&', { b: 2 })).toBe('/s?a=1&b=2');
    expect(buildUrl(undefined, '/s#top', { b: 2 })).toBe('/s?b=2#top');
    expect(buildUrl(undefined, '/s?a=1#top', { b: 2 })).toBe('/s?a=1&b=2#top');
  });

  it('leaves the URL unchanged when every query value is skipped', () => {
    expect(buildUrl(undefined, '/s', {})).toBe('/s');
    expect(buildUrl(undefined, '/s', { a: undefined, b: [] })).toBe('/s');
  });
});
