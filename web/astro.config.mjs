import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://podcast.heybible.org',
  output: 'static',
  trailingSlash: 'always',
  build: {
    format: 'directory',
  },
  // Writes sitemap-index.xml + sitemap-0.xml from every built page, with
  // absolute URLs on `site`. public/robots.txt points crawlers at the index.
  integrations: [sitemap()],
  vite: {
    plugins: [tailwindcss()],
  },
});
