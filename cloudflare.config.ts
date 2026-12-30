import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { bindings, defineConfig } from 'cf/config';

const productionClerkPublishableKey =
  'pk_live_Y2xlcmsucGhpbG9zb3BoeXNwcmVhZC5saXZlJA';
// Well-formed dummy test key (host: clerk.accounts.dev). Local development
// and previews must never resolve to the production Clerk instance.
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

export default defineConfig(({ mode, isPreview }) => {
  const isDevelopment = mode === 'development';
  // Set on the non-production Workers Builds trigger (see CONTRIBUTING.md).
  const previewClerkPublishableKey =
    process.env.PREVIEW_CLERK_PUBLISHABLE_KEY;
  const clerkPublishableKey =
    isDevelopment
      ? (process.env.PUBLIC_CLERK_PUBLISHABLE_KEY ??
        localClerkPublishableKey() ??
        developmentClerkPublishableKey)
      : isPreview || previewClerkPublishableKey
        ? (previewClerkPublishableKey ??
          process.env.PUBLIC_CLERK_PUBLISHABLE_KEY ??
          developmentClerkPublishableKey)
        : productionClerkPublishableKey;
  if (
    !isDevelopment &&
    !isPreview &&
    !previewClerkPublishableKey &&
    clerkPublishableKey.startsWith('pk_test_')
  ) {
    throw new Error('Production Clerk publishable key must not be a test key');
  }
  if (
    !isDevelopment &&
    (isPreview || previewClerkPublishableKey) &&
    clerkPublishableKey.startsWith('pk_live_')
  ) {
    throw new Error('Preview Clerk publishable key must not be a live key');
  }

  return {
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
        headSamplingRate: 0.1,
        traces: {
          enabled: true,
          headSamplingRate: 0.05,
        },
      },
      env: {
        PUBLIC_CLERK_PUBLISHABLE_KEY: bindings.text(clerkPublishableKey),
        FREE_TIER_GUARD_ENABLED: bindings.text('true'),
        D1_ISOLATE_ROW_READ_CAP: bindings.text('250000'),
        SEARCH_RATE_LIMIT_PER_MIN: bindings.text('30'),
        DB: bindings.d1({
          id: '9d7f65b3-d1bf-495c-893f-120545f5da60',
          name: 'philosophy-spread-db',
        }),
        // Bound for local `cf r2` tooling and future media management; public reads serve via media.philosophyspread.live.
        MEDIA: bindings.r2({
          name: 'philosophy-spread-media',
        }),
        ASSETS: bindings.assets(),
      },
    },
  };
});
