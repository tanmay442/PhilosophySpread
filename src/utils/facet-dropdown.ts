export function initFacetDropdowns(): void {
  document.querySelectorAll<HTMLElement>('[data-facet-dropdown]').forEach((root) => {
    if (root.dataset.dropdownReady) {
      return;
    }
    root.dataset.dropdownReady = 'true';

    const button = root.querySelector<HTMLButtonElement>('[data-facet-dropdown-button]');
    const panelId = button?.getAttribute('aria-controls');
    const panel = panelId ? document.getElementById(panelId) : null;
    if (!button || !panel) {
      return;
    }

    const setOpen = (open: boolean, focusFirstLink = false): void => {
      button.setAttribute('aria-expanded', String(open));
      panel.hidden = !open;
      if (open && focusFirstLink) {
        panel.querySelector<HTMLAnchorElement>('a[href]')?.focus();
      }
    };

    const isOpen = (): boolean => button.getAttribute('aria-expanded') === 'true';

    button.addEventListener('click', () => {
      setOpen(!isOpen());
    });

    button.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setOpen(true, true);
      }
    });

    root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && isOpen()) {
        setOpen(false);
        button.focus();
      }
    });

    root.addEventListener('focusout', (event) => {
      if (!root.contains(event.relatedTarget as Node)) {
        setOpen(false);
      }
    });

    document.addEventListener('click', (event) => {
      if (!root.contains(event.target as Node)) {
        setOpen(false);
      }
    });
  });
}
