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
