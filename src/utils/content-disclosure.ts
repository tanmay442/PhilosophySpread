export function initAuthorTabs(): void {
  document.querySelectorAll<HTMLElement>('[data-author-tabs]').forEach((tabGroup) => {
    if (tabGroup.dataset.tabsReady === 'true') {
      return;
    }
    tabGroup.dataset.tabsReady = 'true';

    const buttons = Array.from(tabGroup.querySelectorAll<HTMLButtonElement>('[data-author-tab]'));
    const panels = Array.from(document.querySelectorAll<HTMLElement>('[data-author-panel]'));
    if (buttons.length === 0 || panels.length === 0) {
      return;
    }

    const validTabs = new Set(buttons.map((button) => button.dataset.authorTab ?? 'all'));

    const applyTab = (activeTab: string, syncUrl: boolean): void => {
      const target = validTabs.has(activeTab) ? activeTab : 'all';

      buttons.forEach((button) => {
        const isActive = button.dataset.authorTab === target;
        button.setAttribute('aria-pressed', String(isActive));
        button.classList.toggle('border-primary', isActive);
        button.classList.toggle('text-primary', isActive);
        button.classList.toggle('font-bold', isActive);
        button.classList.toggle('border-transparent', !isActive);
        button.classList.toggle('text-on-surface-variant', !isActive);
      });

      panels.forEach((panel) => {
        const panelKey = panel.dataset.authorPanel;
        const visible = target === 'all' || panelKey === target;
        panel.hidden = !visible;
      });

      if (syncUrl) {
        const url = new URL(window.location.href);
        if (target === 'all') {
          url.searchParams.delete('tab');
        } else {
          url.searchParams.set('tab', target);
        }
        window.history.replaceState(null, '', url.toString());
      }
    };

    const initialParam = new URLSearchParams(window.location.search).get('tab');
    applyTab(initialParam && validTabs.has(initialParam) ? initialParam : 'all', false);

    buttons.forEach((button) => {
      button.addEventListener('click', () => {
        applyTab(button.dataset.authorTab ?? 'all', true);
      });
    });
  });
}

export function initContentDisclosure(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-show-more]').forEach((button) => {
    if (button.dataset.disclosureReady) {
      return;
    }
    button.dataset.disclosureReady = 'true';

    const gridId = button.dataset.showMore;
    const controls = button.closest<HTMLElement>('[data-show-more-controls]');
    if (!gridId || !controls) {
      return;
    }

    const grid = document.getElementById(gridId);
    const batchSize = Number(button.dataset.initialCount);
    if (!grid || !Number.isFinite(batchSize) || batchSize <= 0) {
      return;
    }

    const cards = Array.from(grid.children) as HTMLElement[];
    if (cards.length <= batchSize) {
      return;
    }

    const status = controls.querySelector<HTMLElement>('[data-show-more-status]');
    let shownCount = batchSize;

    const applyShownCount = (): void => {
      cards.forEach((card, index) => {
        card.classList.toggle('hidden', index >= shownCount);
      });
      if (status) {
        status.textContent = `Showing ${shownCount} of ${cards.length}`;
      }
      button.setAttribute('aria-expanded', String(shownCount > batchSize));
      if (shownCount >= cards.length) {
        button.setAttribute('aria-disabled', 'true');
        button.textContent = 'All shown';
        button.classList.add('opacity-60');
      }
    };

    controls.classList.remove('hidden');
    applyShownCount();

    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') === 'true') {
        return;
      }
      shownCount = Math.min(shownCount + batchSize, cards.length);
      applyShownCount();
    });
  });
}
