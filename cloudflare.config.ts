import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'philosophy-spread',
    compatibilityDate: '2026-04-07',
    compatibilityFlags: [
      'global_fetch_strictly_public',
      'nodejs_compat',
    ],
    entrypoint: '@astrojs/cloudflare/entrypoints/server',
    observability: {
      enabled: true,
    },
    env: {
      PUBLIC_CLERK_PUBLISHABLE_KEY: bindings.text('pk_live_Y2xlcmsucGhpbG9zb3BoeXNwcmVhZC5saXZlJA'),
      ASSETS: bindings.assets(),
    },
  },
});
