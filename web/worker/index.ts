/**
 * Cloudflare Worker for the podcast site.
 *
 * The site is static assets. wrangler.jsonc routes /ingest/* here first
 * (run_worker_first), and the Worker passes the site's analytics on to
 * PostHog. Any other request reaches it only when no asset matches, and gets
 * the asset layer's answer, as it did before there was a Worker.
 */
import { isIngestPath, proxyToPostHog, type WaitUntil } from './posthog';

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: Env, ctx: WaitUntil): Promise<Response> {
    if (isIngestPath(new URL(request.url).pathname)) return proxyToPostHog(request, ctx);
    return env.ASSETS.fetch(request);
  },
};
