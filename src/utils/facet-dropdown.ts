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
        event.stopPropagation();
        setOpen(true, true);
      }
    });

    root.addEventListener('keydown', (event) => {
      if (!isOpen()) {
        return;
      }
      if (event.key === 'Escape') {
        setOpen(false);
        button.focus();
        return;
      }
      const links = Array.from(panel.querySelectorAll<HTMLAnchorElement>('a[href]'));
      if (links.length === 0) {
        return;
      }
      const currentIndex = links.indexOf(document.activeElement as HTMLAnchorElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        links[(currentIndex + 1 + links.length) % links.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const targetIndex =
          currentIndex < 0 ? links.length - 1 : (currentIndex - 1 + links.length) % links.length;
        links[targetIndex]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        links[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        links[links.length - 1]?.focus();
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
