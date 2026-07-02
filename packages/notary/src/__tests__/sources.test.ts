import { describe, it, expect, vi } from 'vitest';
import { createTavilySourceChecker, domainOf } from '../sources.js';

function stubFetch(results: Array<{ url: string }>): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ results }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
}

describe('domainOf', () => {
  it('extracts the hostname without www', () => {
    expect(domainOf('https://www.coingecko.com/en/coins/usdc')).toBe('coingecko.com');
    expect(domainOf('http://docs.example.org/x')).toBe('docs.example.org');
  });
  it('returns empty string for a malformed URL', () => {
    expect(domainOf('not a url')).toBe('');
  });
});

describe('createTavilySourceChecker', () => {
  it('marks a claimed source supported when its domain appears in independent results', async () => {
    const check = createTavilySourceChecker('key', stubFetch([{ url: 'https://coingecko.com/usdc' }]));
    const report = await check(['https://www.coingecko.com/en/coins/usdc'], 'USDC is a stablecoin');
    expect(report.supported).toHaveLength(1);
    expect(report.unsupported).toHaveLength(0);
    expect(report.findings).toHaveLength(0);
  });

  it('corroborates across a sub/parent-domain split (docs.x.org vs x.org)', async () => {
    const check = createTavilySourceChecker('key', stubFetch([{ url: 'https://uniswap.org/whitepaper' }]));
    const report = await check(['https://docs.uniswap.org/concepts'], 'Uniswap is an AMM');
    expect(report.supported).toEqual(['https://docs.uniswap.org/concepts']);
    expect(report.unsupported).toHaveLength(0);
  });

  it('flags a claimed source not corroborated by independent search', async () => {
    const check = createTavilySourceChecker('key', stubFetch([{ url: 'https://coingecko.com/usdc' }]));
    const report = await check(['https://random-blog.xyz/post'], 'USDC is a stablecoin');
    expect(report.unsupported).toEqual(['https://random-blog.xyz/post']);
    expect(report.findings[0]?.severity).toBe('warn');
  });

  it('surfaces a warn finding (not a throw) when the search backend errors', async () => {
    const failing = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
    const check = createTavilySourceChecker('key', failing);
    const report = await check(['https://x.com'], 'claim');
    expect(report.findings.some((f) => /cross-check/i.test(f.message))).toBe(true);
  });
});
