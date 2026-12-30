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

const SEARCH_CACHE_OPTIONS: EdgeCacheOptions = {
  maxAge: 60,
  sMaxAge: 900,
  staleWhileRevalidate: 3600,
  varyQueryParams: ['q', 'type', 'limit'],
};

const getClientKey = (request: Request): string =>
  request.headers.get('cf-connecting-ip') ??
  request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
  'local';

export async function GET({ request, url, locals }: APIContext) {
  const cached = await matchEdgeCache(url, SEARCH_CACHE_OPTIONS.varyQueryParams);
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
  const parsedLimit = Number.parseInt(url.searchParams.get('limit') ?? '20', 10);
  const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(1, parsedLimit), 50) : 20;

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
