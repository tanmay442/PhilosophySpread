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
const DEBOUNCE_MS = 160;
const MAX_CLIENT_CACHE_ENTRIES = 60;

// Tiny per-tab cache so backspacing or toggling tabs avoids duplicate /api/search calls.
const responseCache = new Map<string, SearchApiPayload>();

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
  limit: number,
  signal: AbortSignal,
): Promise<{ ok: true; data: SearchApiPayload } | { ok: false; message: string }> {
  const normalizedKey = `${type}|${limit}|${query.trim().toLowerCase().replace(/\s+/g, ' ')}`;
  const cached = responseCache.get(normalizedKey);
  if (cached) {
    return { ok: true, data: cached };
  }

  const params = new URLSearchParams({ q: query, type, limit: String(limit) });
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
  responseCache.set(normalizedKey, data);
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
    syncQueryToUrl(query);

    if (!query) {
      activeController?.abort();
      activeController = null;
      clearDisplay();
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
      const res = await fetchSearchResults(query, activeType, maxResults, controller.signal);
      if (controller.signal.aborted) return;
      if (!res.ok) {
        resultsList.replaceChildren();
        statusEl.hidden = false;
        statusEl.textContent = res.message;
        return;
      }
      renderPayload(query, res.data);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (controller.signal.aborted) return;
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
      if (isValidTypeFilter(nextType ?? null)) {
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
