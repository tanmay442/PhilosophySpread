import {
  countResultsByType,
  searchEntries,
  SEARCH_TYPE_LABELS,
  splitHighlightSegments,
  type SearchIndexEntry,
  type SearchResult,
  type SearchTypeFilter,
} from './search';

const VALID_TYPE_FILTERS = new Set<SearchTypeFilter>(['all', 'essay', 'bit', 'logic-module']);

let cachedIndexPromise: Promise<SearchIndexEntry[]> | null = null;

function loadSearchIndex(): Promise<SearchIndexEntry[]> {
  if (!cachedIndexPromise) {
    cachedIndexPromise = fetch('/search-index.json')
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Search index request failed (${response.status})`);
        }
        return response.json() as Promise<SearchIndexEntry[]>;
      })
      .catch((error) => {
        cachedIndexPromise = null;
        throw error;
      });
  }
  return cachedIndexPromise;
}

const isValidTypeFilter = (value: string | null): value is SearchTypeFilter =>
  value !== null && VALID_TYPE_FILTERS.has(value as SearchTypeFilter);

function appendHighlightedText(
  container: HTMLElement,
  text: string,
  tokens: readonly string[],
): void {
  const segments = splitHighlightSegments(text, tokens);
  for (const segment of segments) {
    if (segment.match) {
      const mark = document.createElement('mark');
      mark.className = 'bg-primary-container text-secondary px-0.5 font-semibold';
      mark.textContent = segment.text;
      container.appendChild(mark);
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
    ? 'block border-b border-secondary/25 px-4 py-3.5 no-underline hover:no-underline focus:no-underline hover:bg-surface-container-low focus-visible:bg-surface-container-low focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary transition-colors group'
    : 'block border-2 border-secondary bg-surface-container-lowest p-6 no-underline hover:no-underline focus:no-underline hover:bg-surface-container-low transition-colors hard-offset-teal focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary group';

  const topRow = document.createElement('div');
  topRow.className = 'flex flex-wrap items-center justify-between gap-2 mb-1.5';

  const metaSpan = document.createElement('span');
  metaSpan.className = 'font-label text-[10px] font-bold uppercase tracking-widest text-primary';
  metaSpan.textContent = `[ ${entry.meta} ]`;

  const rightMeta = document.createElement('span');
  rightMeta.className = 'font-label text-[10px] uppercase tracking-widest text-on-surface-variant';
  rightMeta.textContent = entry.readingTimeLabel;

  topRow.appendChild(metaSpan);
  topRow.appendChild(rightMeta);

  const heading = document.createElement('div');
  heading.className = compact
    ? 'font-headline text-xl font-bold text-secondary group-hover:text-primary transition-colors'
    : 'font-headline text-2xl md:text-3xl font-bold text-secondary group-hover:text-primary transition-colors mb-2';
  appendHighlightedText(heading, entry.title, matchedTokens);

  const desc = document.createElement('p');
  desc.className = compact
    ? 'font-body text-sm text-on-surface-variant line-clamp-2 mt-1'
    : 'font-body text-base text-on-surface-variant leading-relaxed mb-3';
  appendHighlightedText(desc, snippet, matchedTokens);

  link.appendChild(topRow);
  link.appendChild(heading);
  link.appendChild(desc);

  if (!compact && entry.tags.length > 0) {
    const tagsRow = document.createElement('div');
    tagsRow.className = 'flex flex-wrap gap-1.5 pt-2 border-t border-outline-variant/40';
    for (const tag of entry.tags.slice(0, 4)) {
      const chip = document.createElement('span');
      chip.className =
        'font-label text-[10px] uppercase tracking-widest text-on-surface-variant';
      chip.textContent = `#${tag}`;
      tagsRow.appendChild(chip);
    }
    link.appendChild(tagsRow);
  }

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
    button.classList.toggle('bg-primary', isActive);
    button.classList.toggle('text-on-primary', isActive);
    button.classList.toggle('border-primary', isActive);
    button.classList.toggle('bg-surface-container-lowest', !isActive);
    button.classList.toggle('text-secondary', !isActive);
    button.classList.toggle('border-secondary', !isActive);

    const countEl = button.querySelector<HTMLElement>('[data-search-filter-count]');
    if (countEl) {
      countEl.textContent = counts ? `(${counts[type]})` : '';
    }
  });
}

function bindSearchWidget(root: HTMLElement): { focusInput: () => void } | null {
  if (root.dataset.searchReady === 'true') {
    const existingInput = root.querySelector<HTMLInputElement>('[data-search-input]');
    return existingInput ? { focusInput: () => existingInput.focus() } : null;
  }
  root.dataset.searchReady = 'true';

  const input = root.querySelector<HTMLInputElement>('[data-search-input]');
  const resultsList = root.querySelector<HTMLUListElement>('[data-search-results]');
  const statusEl = root.querySelector<HTMLElement>('[data-search-status]');
  const emptyPrompt = root.querySelector<HTMLElement>('[data-search-empty]');
  const viewAllLink = root.querySelector<HTMLAnchorElement>('[data-search-view-all]');
  const clearButton = root.querySelector<HTMLButtonElement>('[data-search-clear]');
  const filterButtons = root.querySelectorAll<HTMLButtonElement>('[data-search-filter]');
  const suggestionButtons = root.querySelectorAll<HTMLButtonElement>('[data-search-suggestion]');

  if (!input || !resultsList || !statusEl) {
    return null;
  }

  const syncUrl = root.dataset.searchSyncUrl === 'true';
  const compact = root.dataset.searchCompact === 'true';
  const maxResults = compact ? 8 : 50;

  let activeType: SearchTypeFilter = 'all';
  let entries: SearchIndexEntry[] | null = null;
  let loadError = false;

  if (syncUrl) {
    const params = new URLSearchParams(window.location.search);
    const initialQuery = params.get('q') ?? '';
    const initialType = params.get('type');
    if (initialQuery) {
      input.value = initialQuery;
    }
    if (isValidTypeFilter(initialType)) {
      activeType = initialType;
    }
  }

  const syncQueryToUrl = (query: string): void => {
    if (!syncUrl) return;
    const url = new URL(window.location.href);
    const trimmed = query.trim();
    if (trimmed) {
      url.searchParams.set('q', trimmed);
    } else {
      url.searchParams.delete('q');
    }
    if (activeType !== 'all') {
      url.searchParams.set('type', activeType);
    } else {
      url.searchParams.delete('type');
    }
    window.history.replaceState(null, '', url.toString());
  };

  const render = (): void => {
    const query = input.value.trim();
    syncQueryToUrl(query);

    if (clearButton) {
      clearButton.hidden = query.length === 0;
    }

    if (viewAllLink) {
      const targetUrl = new URL('/search/', window.location.origin);
      if (query) targetUrl.searchParams.set('q', query);
      if (activeType !== 'all') targetUrl.searchParams.set('type', activeType);
      viewAllLink.href = `${targetUrl.pathname}${targetUrl.search}`;
    }

    resultsList.replaceChildren();

    if (!query) {
      updateFilterButtonStyles(filterButtons, activeType, null);
      statusEl.textContent = entries
        ? `Search across ${entries.length} essays, Idea-Bits, and logic modules.`
        : 'Type to search essays, Idea-Bits, and logic modules.';
      if (emptyPrompt) emptyPrompt.hidden = false;
      return;
    }

    if (emptyPrompt) emptyPrompt.hidden = true;

    if (loadError) {
      statusEl.textContent = 'Unable to load the search index right now. Please try again.';
      return;
    }

    if (!entries) {
      statusEl.textContent = 'Loading search index…';
      return;
    }

    const counts = countResultsByType(entries, query);
    updateFilterButtonStyles(filterButtons, activeType, counts);
    const matches = searchEntries(entries, query, activeType);

    if (matches.length === 0) {
      const scopeLabel = activeType === 'all' ? 'archive' : SEARCH_TYPE_LABELS[activeType];
      statusEl.textContent = `No matches for "${query}" in ${scopeLabel}.`;
      return;
    }

    const shown = matches.slice(0, maxResults);
    statusEl.textContent =
      matches.length === 1
        ? `1 result for "${query}".`
        : `${matches.length} results for "${query}".`;

    const fragment = document.createDocumentFragment();
    for (const match of shown) {
      fragment.appendChild(createResultItem(match, compact));
    }
    resultsList.appendChild(fragment);
  };

  const ensureLoaded = async (): Promise<void> => {
    if (entries || loadError) {
      render();
      return;
    }
    render();
    try {
      entries = await loadSearchIndex();
      loadError = false;
    } catch {
      loadError = true;
    }
    render();
  };

  input.addEventListener('input', () => {
    void ensureLoaded();
  });

  input.addEventListener('focus', () => {
    void ensureLoaded();
  });

  clearButton?.addEventListener('click', () => {
    input.value = '';
    render();
    input.focus();
  });

  filterButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const nextType = button.dataset.searchFilter;
      if (isValidTypeFilter(nextType ?? null)) {
        activeType = nextType as SearchTypeFilter;
        void ensureLoaded();
      }
    });
  });

  suggestionButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const term = button.dataset.searchSuggestion ?? '';
      input.value = term;
      void ensureLoaded();
      input.focus();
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
  if (input.value.trim().length > 0 || !compact) {
    void ensureLoaded();
  } else {
    render();
  }

  return {
    focusInput: () => {
      void ensureLoaded();
      input.focus();
      input.select();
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
  if (!modal) {
    return;
  }

  const modalWidget = bindSearchWidget(modal);
  if (!modalWidget) {
    return;
  }

  let lastFocused: HTMLElement | null = null;

  const openModal = (trigger?: HTMLElement | null): void => {
    if (modal.open) return;
    lastFocused = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    modal.showModal();
    window.requestAnimationFrame(() => modalWidget.focusInput());
  };

  document.querySelectorAll<HTMLElement>('[data-search-trigger]').forEach((trigger) => {
    if (trigger.dataset.searchTriggerReady === 'true') return;
    trigger.dataset.searchTriggerReady = 'true';
    trigger.addEventListener('click', (event) => {
      // Preserve normal link behavior for modified clicks (new tab, etc.).
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
        return;
      }
      event.preventDefault();
      openModal(trigger);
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
    if (lastFocused?.isConnected) {
      lastFocused.focus({ preventScroll: true });
    }
    lastFocused = null;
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
