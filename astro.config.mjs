import { execFileSync } from 'node:child_process';
import { defineConfig, fontProviders } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import mdx from '@astrojs/mdx';
import clerk from '@clerk/astro';
import cloudflare from '@astrojs/cloudflare';
import { computeContentVersion } from './scripts/compute-content-version.ts';

const expectedContentVersion = computeContentVersion();

function resolveBuildVersion() {
  const envSha =
    process.env.WORKERS_CI_COMMIT_SHA ??
    process.env.CF_PAGES_COMMIT_SHA ??
    process.env.GITHUB_SHA;
  if (envSha && /^[a-f0-9]{7,}$/i.test(envSha.trim())) {
    return envSha.trim().slice(0, 12);
  }
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf-8' }).trim();
  } catch {
    return Date.now().toString(36);
  }
}

const buildVersion = resolveBuildVersion();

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
      __BUILD_VERSION__: JSON.stringify(buildVersion),
    },
    plugins: [tailwindcss()],
  },
});
