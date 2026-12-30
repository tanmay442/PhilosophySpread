import { MIN_SEARCH_QUERY_LENGTH } from './fts-query';
import {
  SEARCH_TYPE_LABELS,
  splitHighlightSegments,
  type SearchIndexEntry,
  type SearchResult,
  type SearchTypeFilter,
} from './search';

interface SearchApiPayload {
  query: string;
  type: SearchTypeFilter;
  counts: Record<SearchTypeFilter, number>;
  results: SearchResult[];
  totalMatches: number;
  error?: string;
}

const VALID_TYPE_FILTERS = new Set<SearchTypeFilter>(['all', 'essay', 'bit', 'logic-module']);
const DEBOUNCE_MS = 220;
const MAX_CLIENT_CACHE_ENTRIES = 60;
const SESSION_CACHE_TTL_MS = 15 * 60_000;
const SESSION_CACHE_KEY = `ps-search-v1:${typeof __BUILD_VERSION__ === 'string' ? __BUILD_VERSION__ : 'dev'}-${typeof __EXPECTED_CONTENT_VERSION__ === 'string' ? __EXPECTED_CONTENT_VERSION__ : 'dev'}`;

interface CachedClientEntry {
  data: SearchApiPayload;
  storedAtMs: number;
}

// Per-tab cache backed by sessionStorage so Back-button navigation & tab switches avoid /api/search/ calls.
const responseCache = new Map<string, CachedClientEntry>();
let sessionHydrated = false;

const normalizeClientQuery = (raw: string): string => raw.trim().toLowerCase().replace(/\s+/g, ' ');
const buildCacheKey = (type: SearchTypeFilter, normalizedQuery: string): string =>
  `${type}|${normalizedQuery}`;

function hydrateSessionCache(): void {
  if (sessionHydrated) return;
  sessionHydrated = true;
  try {
    const raw = window.sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Array<[string, CachedClientEntry]>;
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    for (const [key, entry] of parsed) {
      if (entry && typeof entry.storedAtMs === 'number' && now - entry.storedAtMs < SESSION_CACHE_TTL_MS) {
        responseCache.set(key, entry);
      }
    }
  } catch {
    // Ignore private-mode / quota errors
  }
}

function persistSessionCache(): void {
  try {
    window.sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify([...responseCache.entries()]));
  } catch {
    // Ignore storage quota errors
  }
}

function getCachedPayload(type: SearchTypeFilter, normalizedQuery: string): SearchApiPayload | null {
  hydrateSessionCache();
  const now = Date.now();
  const directKey = buildCacheKey(type, normalizedQuery);
  const direct = responseCache.get(directKey);
  if (direct && now - direct.storedAtMs < SESSION_CACHE_TTL_MS) {
    return direct.data;
  }

  // Zero-request local tab filtering: when `all` is already cached and contains every match
  // (or when the target tab's count is 0), derive the filtered payload locally without hitting D1.
  if (type !== 'all') {
    const allEntry = responseCache.get(buildCacheKey('all', normalizedQuery));
    if (allEntry && now - allEntry.storedAtMs < SESSION_CACHE_TTL_MS) {
      const allData = allEntry.data;
      const targetCount = allData.counts[type] ?? 0;
      if (targetCount === 0 || allData.results.length >= allData.counts.all) {
        const filteredResults = allData.results.filter((item) => item.entry.type === type);
        return {
          query: allData.query,
          type,
          counts: allData.counts,
          results: filteredResults,
          totalMatches: targetCount,
        };
      }
    }
  }
  return null;
}

const isValidTypeFilter = (value: string | null): value is SearchTypeFilter =>
  value !== null && VALID_TYPE_FILTERS.has(value as SearchTypeFilter);

const getShortTypeLabel = (entry: SearchIndexEntry): string => {
  if (entry.type === 'logic-module') {
    return entry.meta.split('·')[0]?.trim() || 'Logic';
  }
  return entry.type === 'essay' ? 'Essay' : 'Idea-Bit';
};

async function fetchSearchResults(
  query: string,
  type: SearchTypeFilter,
  signal: AbortSignal,
): Promise<{ ok: true; data: SearchApiPayload } | { ok: false; message: string }> {
  const normalizedQuery = normalizeClientQuery(query);
  const cached = getCachedPayload(type, normalizedQuery);
  if (cached) {
    return { ok: true, data: cached };
  }

  // Omit default limit (50) and default type ('all') so modal & /search/ share identical edge cache keys.
  const params = new URLSearchParams({ q: query });
  if (type !== 'all') params.set('type', type);
  const response = await fetch(`/api/search/?${params.toString()}`, {
    signal,
    headers: { Accept: 'application/json' },
  });

  if (response.status === 429) {
    return { ok: false, message: 'Too many searches right now. Please wait a moment.' };
  }
  if (!response.ok) {
    let errorMsg = 'Search is temporarily unavailable.';
    try {
      const errBody = (await response.json()) as { error?: string };
      if (errBody.error) errorMsg = errBody.error;
    } catch {
      // Ignore JSON parse errors on error pages
    }
    return { ok: false, message: errorMsg };
  }

  const data = (await response.json()) as SearchApiPayload;
  if (responseCache.size >= MAX_CLIENT_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(buildCacheKey(type, normalizedQuery), { data, storedAtMs: Date.now() });
  persistSessionCache();
  return { ok: true, data };
}

function appendHighlightedText(
  container: HTMLElement,
  text: string,
  tokens: readonly string[],
): void {
  const segments = splitHighlightSegments(text, tokens);
  for (const segment of segments) {
    if (segment.match) {
      const strong = document.createElement('strong');
      strong.className = 'font-semibold text-primary';
      strong.textContent = segment.text;
      container.appendChild(strong);
    } else {
      container.appendChild(document.createTextNode(segment.text));
    }
  }
}

function createResultItem(result: SearchResult, compact: boolean): HTMLLIElement {
  const { entry, snippet, matchedTokens } = result;
  const li = document.createElement('li');

  const link = document.createElement('a');
  link.href = entry.url;
  link.dataset.searchResultLink = 'true';
  link.className = compact
    ? 'block px-4 py-3 no-underline hover:no-underline focus:no-underline hover:bg-surface-container-low focus-visible:bg-surface-container-low focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary transition-colors group'
    : 'block py-5 no-underline hover:no-underline focus:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary group';

  const row = document.createElement('div');
  row.className = 'flex items-baseline justify-between gap-4';

  const heading = document.createElement('span');
  heading.className = compact
    ? 'font-headline text-lg text-secondary group-hover:text-primary transition-colors'
    : 'font-headline text-2xl text-secondary group-hover:text-primary transition-colors';
  appendHighlightedText(heading, entry.title, matchedTokens);

  const kind = document.createElement('span');
  kind.className = 'shrink-0 font-label text-[11px] text-on-surface-variant';
  kind.textContent = getShortTypeLabel(entry);

  row.appendChild(heading);
  row.appendChild(kind);

  const desc = document.createElement('p');
  desc.className = compact
    ? 'font-body text-sm text-on-surface-variant line-clamp-1 mt-0.5'
    : 'font-body text-base text-on-surface-variant line-clamp-2 mt-1.5';
  appendHighlightedText(desc, snippet, matchedTokens);

  link.appendChild(row);
  link.appendChild(desc);
  li.appendChild(link);
  return li;
}

function updateFilterButtonStyles(
  buttons: NodeListOf<HTMLButtonElement>,
  activeType: SearchTypeFilter,
  counts: Record<SearchTypeFilter, number> | null,
): void {
  buttons.forEach((button) => {
    const type = button.dataset.searchFilter as SearchTypeFilter | undefined;
    if (!type) return;
    const isActive = type === activeType;
    button.setAttribute('aria-pressed', String(isActive));
    button.classList.toggle('text-primary', isActive);
    button.classList.toggle('border-primary', isActive);
    button.classList.toggle('font-semibold', isActive);
    button.classList.toggle('text-on-surface-variant', !isActive);
    button.classList.toggle('border-transparent', !isActive);

    const countEl = button.querySelector<HTMLElement>('[data-search-filter-count]');
    if (countEl) {
      countEl.textContent = counts ? String(counts[type]) : '';
    }
  });
}

function bindSearchWidget(root: HTMLElement): { focusInput: () => void; setType: (type: SearchTypeFilter) => void } | null {
  if (root.dataset.searchReady === 'true') {
    const existingInput = root.querySelector<HTMLInputElement>('[data-search-input]');
    return existingInput
      ? {
          focusInput: () => existingInput.focus(),
          setType: () => {},
        }
      : null;
  }
  root.dataset.searchReady = 'true';

  const input = root.querySelector<HTMLInputElement>('[data-search-input]');
  const bodyEl = root.querySelector<HTMLElement>('[data-search-body]');
  const resultsList = root.querySelector<HTMLUListElement>('[data-search-results]');
  const statusEl = root.querySelector<HTMLElement>('[data-search-status]');
  const filterButtons = root.querySelectorAll<HTMLButtonElement>('[data-search-filter]');

  if (!input || !resultsList || !statusEl) {
    return null;
  }

  const syncUrl = root.dataset.searchSyncUrl === 'true';
  const compact = root.dataset.searchCompact === 'true';
  const maxResults = compact ? 7 : 50;

  let activeType: SearchTypeFilter = 'all';
  let debounceTimer: number | null = null;
  let activeController: AbortController | null = null;
  let lastExecutedKey = '';

  if (syncUrl) {
    const params = new URLSearchParams(window.location.search);
    const initialQuery = params.get('q') ?? '';
    const initialType = params.get('type');
    if (initialQuery) input.value = initialQuery;
    if (isValidTypeFilter(initialType)) activeType = initialType;
  }

  const syncQueryToUrl = (query: string): void => {
    if (!syncUrl) return;
    const url = new URL(window.location.href);
    const trimmed = query.trim();
    if (trimmed) url.searchParams.set('q', trimmed);
    else url.searchParams.delete('q');
    if (activeType !== 'all') url.searchParams.set('type', activeType);
    else url.searchParams.delete('type');
    window.history.replaceState(null, '', url.toString());
  };

  const clearDisplay = (): void => {
    resultsList.replaceChildren();
    updateFilterButtonStyles(filterButtons, activeType, null);
    if (bodyEl) bodyEl.hidden = true;
    statusEl.hidden = true;
    statusEl.textContent = '';
  };

  const renderPayload = (query: string, payload: SearchApiPayload): void => {
    resultsList.replaceChildren();
    updateFilterButtonStyles(filterButtons, activeType, payload.counts);

    if (payload.results.length === 0) {
      const scope = activeType === 'all' ? '' : ` in ${SEARCH_TYPE_LABELS[activeType]}`;
      statusEl.hidden = false;
      statusEl.textContent = `No results for "${query}"${scope}.`;
      return;
    }

    statusEl.hidden = true;
    statusEl.textContent = '';

    const fragment = document.createDocumentFragment();
    for (const match of payload.results.slice(0, maxResults)) {
      fragment.appendChild(createResultItem(match, compact));
    }

    if (compact && payload.totalMatches > maxResults) {
      const moreLi = document.createElement('li');
      const moreLink = document.createElement('a');
      const params = new URLSearchParams({ q: query });
      if (activeType !== 'all') params.set('type', activeType);
      moreLink.href = `/search/?${params.toString()}`;
      moreLink.dataset.searchResultLink = 'true';
      moreLink.className =
        'block px-4 py-2.5 font-label text-xs uppercase tracking-widest text-primary no-underline hover:no-underline hover:bg-surface-container-low focus-visible:bg-surface-container-low focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary transition-colors';
      moreLink.textContent = `View all ${payload.totalMatches} results →`;
      moreLi.appendChild(moreLink);
      fragment.appendChild(moreLi);
    }

    resultsList.appendChild(fragment);
  };

  const executeSearch = async (): Promise<void> => {
    const query = input.value.trim();
    const normalizedQuery = normalizeClientQuery(query);
    syncQueryToUrl(query);

    if (!normalizedQuery) {
      activeController?.abort();
      activeController = null;
      lastExecutedKey = '';
      clearDisplay();
      return;
    }

    if (normalizedQuery.length < MIN_SEARCH_QUERY_LENGTH) {
      activeController?.abort();
      activeController = null;
      lastExecutedKey = '';
      if (bodyEl) bodyEl.hidden = false;
      resultsList.replaceChildren();
      updateFilterButtonStyles(filterButtons, activeType, null);
      statusEl.hidden = false;
      statusEl.textContent = `Type at least ${MIN_SEARCH_QUERY_LENGTH} characters…`;
      return;
    }

    const executionKey = buildCacheKey(activeType, normalizedQuery);
    if (executionKey === lastExecutedKey && resultsList.children.length > 0) {
      return;
    }

    if (bodyEl) bodyEl.hidden = false;

    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;

    if (resultsList.children.length === 0) {
      statusEl.hidden = false;
      statusEl.textContent = 'Searching…';
    }

    try {
      const res = await fetchSearchResults(query, activeType, controller.signal);
      if (controller.signal.aborted) return;
      if (!res.ok) {
        lastExecutedKey = '';
        resultsList.replaceChildren();
        statusEl.hidden = false;
        statusEl.textContent = res.message;
        return;
      }
      lastExecutedKey = executionKey;
      renderPayload(query, res.data);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (controller.signal.aborted) return;
      lastExecutedKey = '';
      resultsList.replaceChildren();
      statusEl.hidden = false;
      statusEl.textContent = 'Search is temporarily unavailable.';
    }
  };

  const scheduleSearch = (immediate = false): void => {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (immediate || !input.value.trim()) {
      void executeSearch();
      return;
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      void executeSearch();
    }, DEBOUNCE_MS);
  };

  input.addEventListener('input', () => scheduleSearch(false));

  filterButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const nextType = button.dataset.searchFilter;
      if (isValidTypeFilter(nextType ?? null) && nextType !== activeType) {
        activeType = nextType as SearchTypeFilter;
        updateFilterButtonStyles(filterButtons, activeType, null);
        scheduleSearch(true);
      }
    });
  });

  root.addEventListener('keydown', (event) => {
    const links = Array.from(
      resultsList.querySelectorAll<HTMLAnchorElement>('[data-search-result-link]'),
    );
    if (links.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (document.activeElement === input) {
        links[0]?.focus();
      } else {
        const currentIndex = links.indexOf(document.activeElement as HTMLAnchorElement);
        links[(currentIndex + 1) % links.length]?.focus();
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const currentIndex = links.indexOf(document.activeElement as HTMLAnchorElement);
      if (currentIndex <= 0) {
        input.focus();
      } else {
        links[currentIndex - 1]?.focus();
      }
    }
  });

  updateFilterButtonStyles(filterButtons, activeType, null);
  if (input.value.trim().length > 0) {
    scheduleSearch(true);
  } else {
    clearDisplay();
  }

  return {
    focusInput: () => {
      input.focus();
      input.select();
    },
    setType: (nextType: SearchTypeFilter) => {
      if (nextType === activeType) return;
      activeType = nextType;
      updateFilterButtonStyles(filterButtons, activeType, null);
      if (input.value.trim()) {
        scheduleSearch(true);
      }
    },
  };
}

const isEditableElement = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
};

let globalShortcutsBound = false;

export function initSearchExperience(): void {
  document.querySelectorAll<HTMLElement>('[data-search-page]').forEach((pageRoot) => {
    bindSearchWidget(pageRoot);
  });

  const modal = document.getElementById('search-modal') as HTMLDialogElement | null;
  if (!modal || modal.dataset.searchModalReady === 'true') {
    return;
  }
  modal.dataset.searchModalReady = 'true';

  const modalWidget = bindSearchWidget(modal);
  if (!modalWidget) {
    return;
  }

  let lastFocused: HTMLElement | null = null;
  let restoreFocusOnClose = false;

  const openModal = (trigger?: HTMLElement | null, keyboardInitiated = true): void => {
    if (modal.open) return;
    lastFocused = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    restoreFocusOnClose = keyboardInitiated;
    const requestedType = trigger?.dataset.searchInitialType ?? 'all';
    modalWidget.setType(isValidTypeFilter(requestedType) ? requestedType : 'all');
    modal.showModal();
    window.requestAnimationFrame(() => modalWidget.focusInput());
  };

  document.querySelectorAll<HTMLElement>('[data-search-trigger]').forEach((trigger) => {
    if (trigger.dataset.searchTriggerReady === 'true') return;
    trigger.dataset.searchTriggerReady = 'true';
    trigger.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
        return;
      }
      event.preventDefault();
      const keyboardInitiated = event.detail === 0;
      if (!keyboardInitiated) {
        trigger.blur();
      }
      openModal(trigger, keyboardInitiated);
    });
  });

  modal.querySelectorAll<HTMLButtonElement>('[data-search-modal-close]').forEach((button) => {
    button.addEventListener('click', () => {
      if (modal.open) modal.close();
    });
  });

  modal.addEventListener('click', (event) => {
    if (event.target === modal) {
      modal.close();
    }
  });

  modal.addEventListener('close', () => {
    const previous = lastFocused;
    const shouldRestore = restoreFocusOnClose;
    lastFocused = null;
    restoreFocusOnClose = false;

    if (shouldRestore && previous?.isConnected) {
      previous.focus({ preventScroll: true });
    } else if (previous?.isConnected) {
      previous.blur();
      window.requestAnimationFrame(() => {
        if (document.activeElement === previous) {
          previous.blur();
        }
      });
    }
  });

  if (!globalShortcutsBound) {
    globalShortcutsBound = true;
    document.addEventListener('keydown', (event) => {
      const isCmdK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k';
      const isSlash = event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey;

      if (isCmdK) {
        event.preventDefault();
        if (modal.open) {
          modal.close();
        } else {
          openModal();
        }
      } else if (isSlash && !isEditableElement(event.target) && !modal.open) {
        const pageInput = document.querySelector<HTMLInputElement>('[data-search-page] [data-search-input]');
        event.preventDefault();
        if (pageInput) {
          pageInput.focus();
          pageInput.select();
        } else {
          openModal();
        }
      }
    });
  }
}
