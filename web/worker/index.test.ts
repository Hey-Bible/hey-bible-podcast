import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index';
import { isIngestPath } from './posthog';

/** A Worker's ExecutionContext, keeping what it is asked to wait for. */
function context() {
  const pending: Promise<unknown>[] = [];
  return { pending, waitUntil: (promise: Promise<unknown>) => void pending.push(promise) };
}

const noAssets = {
  ASSETS: {
    fetch: async (): Promise<Response> => {
      throw new Error('an /ingest request must not reach the static assets');
    },
  },
};

/** Stands in for fetch, keeping every request the Worker sends on. */
function upstream(respond: (request: Request) => Response = () => new Response('{}', { status: 200 })) {
  const sent: Request[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    sent.push(request);
    return respond(request);
  });
  return sent;
}

/** Stands in for the Workers runtime's caches.default. */
function edgeCache(cached: Record<string, Response> = {}) {
  const stored: Record<string, Response> = {};
  vi.stubGlobal('caches', {
    default: {
      match: async (request: Request) => cached[request.url]?.clone(),
      put: async (request: Request, response: Response) => {
        stored[request.url] = response;
      },
    },
  });
  return stored;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the Worker', () => {
  it('runs first for /ingest only, in front of the static site', () => {
    const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
    expect(config).toContain('"main": "./worker/index.ts"');
    expect(config).toContain('"directory": "./dist"');
    expect(config).toContain('"binding": "ASSETS"');
    expect(config).toContain('"run_worker_first": ["/ingest/*"]');
  });

  it('hands any other request to the static assets untouched', async () => {
    const sent = upstream();
    let forwarded: Request | undefined;
    const env = {
      ASSETS: {
        fetch: async (request: Request) => {
          forwarded = request;
          return new Response('', { status: 404 });
        },
      },
    };
    const request = new Request('https://podcast.heybible.org/no-such-page/');

    const res = await worker.fetch(request, env, context());

    expect(forwarded).toBe(request);
    expect(res.status).toBe(404);
    expect(sent).toHaveLength(0);
  });
});

describe('the PostHog proxy at /ingest', () => {
  it('knows its own paths and no others', () => {
    expect(isIngestPath('/ingest')).toBe(true);
    expect(isIngestPath('/ingest/e/')).toBe(true);
    expect(isIngestPath('/ingest/static/array.js')).toBe(true);
    expect(isIngestPath('/ingestion')).toBe(false);
    expect(isIngestPath('/books/ingest/')).toBe(false);
  });

  it("forwards an event to PostHog's US API host without the /ingest prefix, keeping the body and query", async () => {
    const sent = upstream(() => Response.json({ status: 1 }));
    const body = JSON.stringify({ event: '$pageview', properties: { $current_url: 'https://podcast.heybible.org/' } });
    const request = new Request('https://podcast.heybible.org/ingest/e/?ip=0&ver=1.460.0', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });

    const res = await worker.fetch(request, noAssets, context());

    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://us.i.posthog.com/e/?ip=0&ver=1.460.0');
    expect(sent[0].method).toBe('POST');
    expect(await sent[0].text()).toBe(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 1 });
  });

  it("passes on the listener's address, which PostHog's cookieless hash needs, and drops cookies and other credentials", async () => {
    const sent = upstream();
    const request = new Request('https://xn--pci.fm/ingest/flags/?v=2', {
      method: 'POST',
      headers: {
        'CF-Connecting-IP': '203.0.113.7',
        'X-Forwarded-For': '198.51.100.1',
        Cookie: 'theme=dark',
        Authorization: 'Basic dXNlcjpwYXNz',
        'User-Agent': 'Mozilla/5.0 Test',
      },
      body: '{}',
    });

    await worker.fetch(request, noAssets, context());

    const headers = sent[0].headers;
    expect(sent[0].url).toBe('https://us.i.posthog.com/flags/?v=2');
    expect(headers.get('X-Forwarded-For')).toBe('203.0.113.7');
    expect(headers.get('Cookie')).toBeNull();
    expect(headers.get('Authorization')).toBeNull();
    expect(headers.get('User-Agent')).toBe('Mozilla/5.0 Test');
  });

  it('keeps a PostHog key sent as a Bearer token', async () => {
    const sent = upstream();
    const request = new Request('https://podcast.heybible.org/ingest/i/v0/e/', {
      method: 'POST',
      headers: { Authorization: 'Bearer phc_example' },
      body: '{}',
    });

    await worker.fetch(request, noAssets, context());

    expect(sent[0].headers.get('Authorization')).toBe('Bearer phc_example');
  });

  it("fetches the SDK's scripts and remote config from the assets host and caches them at the edge", async () => {
    const sent = upstream(() => new Response('// script', { status: 200, headers: { 'Content-Type': 'application/javascript' } }));
    const stored = edgeCache();

    for (const path of ['/ingest/static/surveys.js?v=1.460.0', '/ingest/array/phc_example/config.js']) {
      const ctx = context();
      const res = await worker.fetch(new Request(`https://podcast.heybible.org${path}`), noAssets, ctx);
      await Promise.all(ctx.pending);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('// script');
    }

    expect(sent.map((request) => request.url)).toEqual([
      'https://us-assets.i.posthog.com/static/surveys.js?v=1.460.0',
      'https://us-assets.i.posthog.com/array/phc_example/config.js',
    ]);
    expect(Object.keys(stored)).toEqual([
      'https://podcast.heybible.org/ingest/static/surveys.js?v=1.460.0',
      'https://podcast.heybible.org/ingest/array/phc_example/config.js',
    ]);
  });

  it('answers a cached script without asking PostHog', async () => {
    const sent = upstream();
    edgeCache({ 'https://podcast.heybible.org/ingest/static/array.js': new Response('// cached', { status: 200 }) });

    const res = await worker.fetch(new Request('https://podcast.heybible.org/ingest/static/array.js'), noAssets, context());

    expect(await res.text()).toBe('// cached');
    expect(sent).toHaveLength(0);
  });

  it('does not cache an error from the assets host', async () => {
    upstream(() => new Response('bad gateway', { status: 502 }));
    const stored = edgeCache();
    const ctx = context();

    const res = await worker.fetch(new Request('https://podcast.heybible.org/ingest/static/array.js'), noAssets, ctx);

    expect(res.status).toBe(502);
    expect(ctx.pending).toHaveLength(0);
    expect(stored).toEqual({});
  });
});
