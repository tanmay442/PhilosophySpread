import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { bindings, defineConfig } from 'cf/config';

const productionClerkPublishableKey =
  'pk_live_Y2xlcmsucGhpbG9zb3BoeXNwcmVhZC5saXZlJA';
// Well-formed dummy test key (host: clerk.accounts.dev). Local development
// must never resolve to the production Clerk instance.
const developmentClerkPublishableKey =
  'pk_test_Y2xlcmsuYWNjb3VudHMuZGV2JA';

function localClerkPublishableKey(): string | undefined {
  for (const file of ['.dev.vars', '.env']) {
    if (!existsSync(file)) continue;
    const value = parseEnv(readFileSync(file, 'utf-8'))
      .PUBLIC_CLERK_PUBLISHABLE_KEY;
    if (value) return value;
  }
  return undefined;
}

export default defineConfig(({ mode }) => ({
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
      PUBLIC_CLERK_PUBLISHABLE_KEY: bindings.text(
        mode === 'development' || process.env.NODE_ENV === 'development'
          ? (process.env.PUBLIC_CLERK_PUBLISHABLE_KEY ??
            localClerkPublishableKey() ??
            developmentClerkPublishableKey)
          : productionClerkPublishableKey,
      ),
      ASSETS: bindings.assets(),
    },
  },
}));
