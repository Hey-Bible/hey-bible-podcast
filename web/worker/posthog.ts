/**
 * Reverse proxy for PostHog, so the site's analytics go to /ingest on its own
 * domain and not to PostHog's, which ad blockers drop. heybible.org's Worker
 * (Hey-Bible/hey-bible-web, worker/posthog.ts) runs the same code.
 *
 * This is PostHog's Cloudflare Workers proxy
 * (https://posthog.com/docs/advanced/proxy/cloudflare) under an /ingest
 * prefix. /ingest/static/* and /ingest/array/* (the SDK's scripts and its
 * remote config) come from the assets host and are cached at the edge;
 * everything else goes to the API host.
 */

export const INGEST_PREFIX = '/ingest';
const API_HOST = 'us.i.posthog.com';
const ASSET_HOST = 'us-assets.i.posthog.com';

/** The one part of a Worker's ExecutionContext this needs. */
export interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

export function isIngestPath(pathname: string): boolean {
  return pathname === INGEST_PREFIX || pathname.startsWith(`${INGEST_PREFIX}/`);
}

export async function proxyToPostHog(request: Request, ctx: WaitUntil): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname.slice(INGEST_PREFIX.length) || '/';
  const pathWithParams = pathname + url.search;

  if (pathname.startsWith('/static/') || pathname.startsWith('/array/')) {
    return retrieveAsset(request, pathWithParams, ctx);
  }
  return forwardRequest(request, pathWithParams);
}

async function retrieveAsset(request: Request, pathWithParams: string, ctx: WaitUntil): Promise<Response> {
  // The Workers runtime's default cache, which the DOM's CacheStorage type doesn't know
  const cache = (caches as unknown as { default: Cache }).default;
  let response = await cache.match(request);
  if (!response) {
    response = await fetch(`https://${ASSET_HOST}${pathWithParams}`);
    // Unlike PostHog's sample, keep an error out of the cache, so it isn't served
    // after PostHog recovers. The cache only takes GET requests.
    if (request.method === 'GET' && response.ok) {
      ctx.waitUntil(cache.put(request, response.clone()));
    }
  }
  return response;
}

async function forwardRequest(request: Request, pathWithParams: string): Promise<Response> {
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const originHeaders = new Headers(request.headers);
  originHeaders.delete('cookie');
  // Forward PostHog keys (Bearer phc_, phs_ or phx_), which the SDKs need. Strip any other credentials.
  if (!/^Bearer ph[csx]_/.test(originHeaders.get('authorization') ?? '')) {
    originHeaders.delete('authorization');
  }
  // The visitor's address, not Cloudflare's: PostHog's cookieless visitor hash is built from it
  originHeaders.set('X-Forwarded-For', ip);

  const originRequest = new Request(`https://${API_HOST}${pathWithParams}`, {
    method: request.method,
    headers: originHeaders,
    body: request.method !== 'GET' && request.method !== 'HEAD' ? await request.arrayBuffer() : null,
    redirect: request.redirect,
  });

  return fetch(originRequest);
}
