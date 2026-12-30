import { defineConfig, fontProviders } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import mdx from '@astrojs/mdx';
import clerk from '@clerk/astro';
import cloudflare from '@astrojs/cloudflare';
import { computeContentVersion } from './scripts/compute-content-version.ts';

const expectedContentVersion = computeContentVersion();

export default defineConfig({
  site: 'https://philosophyspread.live',
  trailingSlash: 'always',
  session: false,
  integrations: [mdx(), clerk()],
  fonts: [
    {
      provider: fontProviders.google(),
      name: 'Newsreader',
      cssVariable: '--font-newsreader',
      weights: [400, 600, 700],
      styles: ['normal', 'italic'],
      subsets: ['latin'],
      fallbacks: ['serif'],
    },
    {
      provider: fontProviders.google(),
      name: 'JetBrains Mono',
      cssVariable: '--font-jetbrains-mono',
      weights: [400, 700],
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: ['monospace'],
    },
  ],
  adapter: cloudflare(),
  output: 'server',
  server: {
    host: '0.0.0.0',
    port: 3000,
  },
  vite: {
    define: {
      __EXPECTED_CONTENT_VERSION__: JSON.stringify(expectedContentVersion),
    },
    plugins: [tailwindcss()],
  },
});
