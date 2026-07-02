import { describe, it, expect } from 'vitest';
import { RegistryClient } from '../registryClient.js';

/** Build a stub fetch that returns a fixed status + body for any request. */
function stubFetch(status: number, body: string): typeof fetch {
  return (async () =>
    new Response(body, { status, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
}

describe('RegistryClient error handling', () => {
  it('formats a string `errors` body without throwing inside the error path', async () => {
    const client = new RegistryClient('http://x', stubFetch(429, JSON.stringify({ errors: 'rate limited' })));
    await expect(client.discover({})).rejects.toThrow(/discover failed \(429\): rate limited/);
  });

  it('formats an array `errors` body', async () => {
    const client = new RegistryClient('http://x', stubFetch(400, JSON.stringify({ errors: ['a', 'b'] })));
    await expect(client.register({} as never)).rejects.toThrow(/a; b/);
  });

  it('throws a meaningful error (not a TypeError) on an empty 2xx body', async () => {
    const client = new RegistryClient('http://x', stubFetch(200, ''));
    await expect(client.discover({})).rejects.toThrow(/no results array/);
  });

  it('returns results on a well-formed body', async () => {
    const client = new RegistryClient('http://x', stubFetch(200, JSON.stringify({ results: [] })));
    await expect(client.discover({})).resolves.toEqual([]);
  });
});
