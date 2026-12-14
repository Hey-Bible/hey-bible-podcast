import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { POSTHOG_CONFIG, POSTHOG_KEY, PRODUCTION_HOSTS, shouldCapture, startAnalytics } from './analytics';

const web = fileURLToPath(new URL('../..', import.meta.url));

function fakePostHog() {
  const posthog = { init: vi.fn() };
  const load = vi.fn(async () => ({ default: posthog }));
  return { posthog, load };
}

describe('shouldCapture', () => {
  it('captures on podcast.heybible.org and on ✝.fm, as the browser names it', () => {
    expect(PRODUCTION_HOSTS).toEqual(['podcast.heybible.org', 'xn--pci.fm']);
    expect(new URL('https://✝.fm/').hostname).toBe('xn--pci.fm');
    expect(shouldCapture('podcast.heybible.org')).toBe(true);
    expect(shouldCapture('xn--pci.fm')).toBe(true);
  });

  it('sends nothing from local servers, workers.dev or other hosts', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '0.0.0.0',
      'hey-bible-podcast.bobbyg603.workers.dev',
      'heybible.org',
      'www.podcast.heybible.org',
      'podcast.heybible.org.evil.example',
    ]) {
      expect(shouldCapture(host), host).toBe(false);
    }
  });
});

describe('startAnalytics', () => {
  it('starts PostHog with the project key on the live site', async () => {
    const { posthog, load } = fakePostHog();
    await expect(startAnalytics('podcast.heybible.org', load)).resolves.toBe(true);
    expect(posthog.init).toHaveBeenCalledOnce();
    expect(posthog.init).toHaveBeenCalledWith(POSTHOG_KEY, POSTHOG_CONFIG);
  });

  it('does not even load posthog-js on another host', async () => {
    const { posthog, load } = fakePostHog();
    await expect(startAnalytics('localhost', load)).resolves.toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(posthog.init).not.toHaveBeenCalled();
  });

  it('resolves to false, rather than rejecting, when posthog-js fails to load', async () => {
    const load = vi.fn(async () => {
      throw new TypeError('Failed to fetch dynamically imported module');
    });
    await expect(startAnalytics('podcast.heybible.org', load)).resolves.toBe(false);
    expect(load).toHaveBeenCalledOnce();
  });
});

describe('PostHog config', () => {
  it("uses the Hey Bible project's public key", () => {
    expect(POSTHOG_KEY).toBe('phc_Aw3Xr2sR8jCB7BNQKX8eaazkbciVCXgvMFSkAnFX4Nj6');
  });

  it('is cookieless and never makes person profiles', () => {
    expect(POSTHOG_CONFIG.cookieless_mode).toBe('always');
    expect(POSTHOG_CONFIG.person_profiles).toBe('never');
  });

  it("sends events through the site's own /ingest proxy, with PostHog's US app for links back", () => {
    expect(POSTHOG_CONFIG.api_host).toBe('/ingest');
    expect(POSTHOG_CONFIG.ui_host).toBe('https://us.posthog.com');
  });

  it('captures page views, page leaves and clicks', () => {
    expect(POSTHOG_CONFIG.capture_pageview).toBe('history_change');
    expect(POSTHOG_CONFIG.capture_pageleave).toBe(true);
    expect(POSTHOG_CONFIG.autocapture).toBe(true);
  });

  it('keeps session replay, surveys and heatmaps off', () => {
    expect(POSTHOG_CONFIG.disable_session_recording).toBe(true);
    expect(POSTHOG_CONFIG.disable_surveys).toBe(true);
    expect(POSTHOG_CONFIG.capture_heatmaps).toBe(false);
    expect(POSTHOG_CONFIG.capture_dead_clicks).toBe(false);
  });

  it('is never told who a listener is', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? files(path) : [path];
      });
    for (const file of [...files(join(web, 'src')), ...files(join(web, 'worker'))]) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/\.(identify|alias)\(/);
    }
  });
});
