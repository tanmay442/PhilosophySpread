export const prerender = false;

import type { APIContext } from 'astro';
import { env } from 'cloudflare:workers';
import {
  createBudgetBlockedResponse,
  isolateBudgetGuard,
  type BudgetEnvLike,
} from '../../utils/cf-budget';
import { BudgetExceededError, searchD1Content } from '../../utils/d1-content';
import {
  buildCacheControlHeader,
  getWaitUntil,
  matchEdgeCache,
  storeEdgeCache,
  type EdgeCacheOptions,
} from '../../utils/edge-cache';
import type { SearchTypeFilter } from '../../utils/search';

const VALID_TYPES = new Set<SearchTypeFilter>(['all', 'essay', 'bit', 'logic-module']);
const DEFAULT_LIMIT = 20;

const parseClampedLimit = (raw: string | null): number => {
  const parsed = Number.parseInt(raw ?? String(DEFAULT_LIMIT), 10);
  return Number.isFinite(parsed) ? Math.min(Math.max(1, parsed), 50) : DEFAULT_LIMIT;
};

const SEARCH_CACHE_OPTIONS: EdgeCacheOptions = {
  maxAge: 60,
  sMaxAge: 900,
  staleWhileRevalidate: 3600,
  varyQueryParams: ['q', 'type', 'limit'],
  normalizeParam: (key, value) => {
    if (key === 'q') return value.toLowerCase().replace(/\s+/g, ' ');
    if (key === 'type') {
      return VALID_TYPES.has(value as SearchTypeFilter) && value !== 'all' ? value : null;
    }
    if (key === 'limit') {
      const clamped = parseClampedLimit(value);
      return clamped === DEFAULT_LIMIT ? null : String(clamped);
    }
    return null;
  },
};

const getClientKey = (request: Request): string =>
  request.headers.get('cf-connecting-ip') ??
  request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
  'local';

export async function GET({ request, url, locals }: APIContext) {
  const cached = await matchEdgeCache(url, SEARCH_CACHE_OPTIONS);
  if (cached) {
    return cached;
  }

  let workerEnv: BudgetEnvLike | undefined;
  try {
    workerEnv = env as unknown as BudgetEnvLike;
  } catch {
    workerEnv = undefined;
  }

  const rateCheck = isolateBudgetGuard.checkSearchRateLimit(getClientKey(request), workerEnv);
  if (!rateCheck.allowed) {
    return createBudgetBlockedResponse(rateCheck, true);
  }

  const query = (url.searchParams.get('q') ?? '').trim();
  const rawType = url.searchParams.get('type') ?? 'all';
  const typeFilter: SearchTypeFilter = VALID_TYPES.has(rawType as SearchTypeFilter)
    ? (rawType as SearchTypeFilter)
    : 'all';
  const limit = parseClampedLimit(url.searchParams.get('limit'));

  try {
    const payload = await searchD1Content(query, typeFilter, limit);
    const response = new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': buildCacheControlHeader(SEARCH_CACHE_OPTIONS),
        'X-Search-Source': payload.source,
      },
    });

    storeEdgeCache(url, response, SEARCH_CACHE_OPTIONS, getWaitUntil(locals));
    return response;
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      return createBudgetBlockedResponse(error.check, true);
    }
    return new Response(
      JSON.stringify({ error: 'Search is temporarily unavailable.' }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }
}
