/**
 * PostHog web analytics for the podcast site: page views, referrers and
 * clicks, sent to the "Hey Bible" PostHog project (US cloud), alongside
 * heybible.org and the docs.
 *
 * Cookieless: posthog-js keeps nothing in cookies or browser storage, and
 * PostHog counts visitors with a daily hash it works out on its own servers.
 * Nothing identifies a visitor, so the site needs no consent banner.
 * heybible.org/privacy describes this; keep the two in step.
 *
 * Events go to /ingest on the site, which the Worker forwards to PostHog
 * (worker/posthog.ts), so ad blockers that block PostHog's own domains let
 * them through.
 */
import type { PostHog, PostHogConfig } from 'posthog-js';

/** The project's public key. PostHog means it to be put in pages: it can only send events. */
export const POSTHOG_KEY = 'phc_Aw3Xr2sR8jCB7BNQKX8eaazkbciVCXgvMFSkAnFX4Nj6';

/**
 * The only hosts that send events: the site's two custom domains on the
 * hey-bible-podcast Worker. ✝.fm (the browser reports it as xn--pci.fm)
 * 301-redirects to podcast.heybible.org today, so its entry matches nothing; it
 * is kept in case ✝.fm ever serves the pages directly. `astro dev`, `astro preview`, `wrangler dev` and workers.dev
 * addresses send nothing.
 */
export const PRODUCTION_HOSTS: readonly string[] = ['podcast.heybible.org', 'xn--pci.fm'];

export const POSTHOG_CONFIG = {
  api_host: '/ingest',
  // The proxy hides PostHog's address, so links back to the app need it spelled out
  ui_host: 'https://us.posthog.com',
  defaults: '2026-08-30',
  cookieless_mode: 'always',
  // No person profiles, and identify() does nothing. Never identify a visitor here.
  person_profiles: 'never',
  // Every page load, and any later change of path. The player's
  // ?book=&chapter= address changes only the query, so it isn't a new page view.
  capture_pageview: 'history_change',
  capture_pageleave: true,
  autocapture: true,
  disable_session_recording: true,
  disable_surveys: true,
  capture_heatmaps: false,
  capture_dead_clicks: false,
} satisfies Partial<PostHogConfig>;

export function shouldCapture(hostname: string): boolean {
  return PRODUCTION_HOSTS.includes(hostname);
}

type LoadPostHog = () => Promise<{ default: Pick<PostHog, 'init'> }>;

/**
 * Starts PostHog on the live site and does nothing anywhere else. posthog-js is
 * loaded only once the host is known to be production, so other hosts never
 * download it. Resolves to whether it started. Never rejects: if posthog-js
 * fails to load (network error, content blocker, stale chunk after a deploy)
 * the page carries on without analytics.
 */
export async function startAnalytics(
  hostname: string = window.location.hostname,
  load: LoadPostHog = () => import('posthog-js'),
): Promise<boolean> {
  if (!shouldCapture(hostname)) return false;
  try {
    const { default: posthog } = await load();
    posthog.init(POSTHOG_KEY, POSTHOG_CONFIG);
    return true;
  } catch {
    return false;
  }
}
