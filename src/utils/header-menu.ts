const HEADER_FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

type HeaderMenuElements = {
  toggleButton: HTMLButtonElement;
  mobileMenu: HTMLElement;
  backdrop: HTMLElement;
  menuIcon: Element | null;
  closeIcon: Element | null;
};

type HeaderMenuState = {
  previousFocus: HTMLElement | null;
  previousBodyOverflow: string;
};

export function isNavSegmentActive(pathname: string, segment: string): boolean {
  const currentPath = pathname.replace(/^\//, '').replace(/\/$/, '');
  if (segment === '') {
    return currentPath === '';
  }
  return currentPath === segment || currentPath.startsWith(`${segment}/`);
}

function queryHeaderMenuElements(): HeaderMenuElements | null {
  const toggleButton = document.querySelector<HTMLButtonElement>('#mobile-menu-toggle');
  const mobileMenu = document.getElementById('mobile-menu');
  const backdrop = document.getElementById('mobile-menu-backdrop');
  if (!toggleButton || !mobileMenu || !backdrop) {
    return null;
  }

  return {
    toggleButton,
    mobileMenu,
    backdrop,
    menuIcon: toggleButton.querySelector('.menu-icon'),
    closeIcon: toggleButton.querySelector('.close-icon'),
  };
}

function setElementHidden(element: Element | null, hidden: boolean): void {
  if (element) {
    element.classList.toggle('hidden', hidden);
  }
}

function syncMenuVisibility(elements: HeaderMenuElements, isOpen: boolean): void {
  elements.mobileMenu.classList.toggle('hidden', !isOpen);
  elements.mobileMenu.classList.toggle('flex', isOpen);
  elements.mobileMenu.toggleAttribute('inert', !isOpen);
  elements.mobileMenu.setAttribute('aria-hidden', String(!isOpen));
  elements.backdrop.classList.toggle('hidden', !isOpen);
  setElementHidden(elements.menuIcon, isOpen);
  setElementHidden(elements.closeIcon, !isOpen);
  elements.toggleButton.setAttribute('aria-expanded', String(isOpen));
  elements.toggleButton.setAttribute('aria-label', isOpen ? 'Close menu' : 'Open menu');
}

function focusFirstMenuElement(menu: HTMLElement): void {
  const firstFocusable = menu.querySelector<HTMLElement>(HEADER_FOCUSABLE_SELECTOR);
  firstFocusable?.focus({ preventScroll: true });
}

function openMenu(elements: HeaderMenuElements, state: HeaderMenuState): void {
  state.previousFocus = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : elements.toggleButton;
  state.previousBodyOverflow = document.body.style.overflow;
  syncMenuVisibility(elements, true);
  document.body.style.overflow = 'hidden';
  window.requestAnimationFrame(() => focusFirstMenuElement(elements.mobileMenu));
}

function closeMenu(elements: HeaderMenuElements, state: HeaderMenuState): void {
  syncMenuVisibility(elements, false);
  document.body.style.overflow = state.previousBodyOverflow;
  state.previousFocus?.focus({ preventScroll: true });
  state.previousFocus = null;
}

function createMenuSetter(elements: HeaderMenuElements): (isOpen: boolean) => void {
  const state: HeaderMenuState = { previousFocus: null, previousBodyOverflow: '' };

  return (isOpen: boolean) => {
    if (isOpen) {
      openMenu(elements, state);
    } else {
      closeMenu(elements, state);
    }
  };
}

function isMenuOpen(elements: HeaderMenuElements): boolean {
  return elements.toggleButton.getAttribute('aria-expanded') === 'true';
}

function getFocusWrapTarget(event: KeyboardEvent, focusableElements: HTMLElement[]): HTMLElement | null {
  const firstFocusable = focusableElements[0];
  const lastFocusable = focusableElements[focusableElements.length - 1];
  if (event.shiftKey) {
    return document.activeElement === firstFocusable ? lastFocusable : null;
  }
  return document.activeElement === lastFocusable ? firstFocusable : null;
}

function trapMenuFocus(event: KeyboardEvent, menu: HTMLElement): void {
  const focusableElements = Array.from(menu.querySelectorAll<HTMLElement>(HEADER_FOCUSABLE_SELECTOR));
  if (!focusableElements.length) {
    event.preventDefault();
    return;
  }

  const wrapTarget = getFocusWrapTarget(event, focusableElements);
  if (!wrapTarget) {
    return;
  }

  event.preventDefault();
  wrapTarget.focus();
}

function handleMenuKeydown(
  event: KeyboardEvent,
  elements: HeaderMenuElements,
  setMenuOpen: (isOpen: boolean) => void,
): void {
  if (!isMenuOpen(elements)) {
    return;
  }
  if (event.key === 'Escape') {
    if (document.getElementById('search-modal')?.hasAttribute('open')) {
      return;
    }
    event.preventDefault();
    setMenuOpen(false);
    return;
  }
  if (event.key === 'Tab') {
    trapMenuFocus(event, elements.mobileMenu);
  }
}

function toggleMenu(elements: HeaderMenuElements, setMenuOpen: (isOpen: boolean) => void): void {
  const isOpen = elements.mobileMenu.classList.contains('flex');
  setMenuOpen(!isOpen);
}

function activateNavLink(link: HTMLAnchorElement, pathname: string): void {
  const activeClass = link.dataset.navActiveClass;
  const segment = link.dataset.navSegment;
  if (!activeClass || segment === undefined || !isNavSegmentActive(pathname, segment)) {
    return;
  }

  link.classList.add(...activeClass.split(/\s+/).filter(Boolean));
  link.setAttribute('aria-current', 'page');
}

function initQuickNavScrollBehavior(quickNav: HTMLElement | null, isDrawerOpen: () => boolean): void {
  if (!quickNav) {
    return;
  }

  const desktopQuery = window.matchMedia('(min-width: 1024px)');
  let lastScrollY = window.scrollY;
  let ticking = false;

  const setCollapsed = (collapsed: boolean): void => {
    quickNav.dataset.collapsed = String(collapsed);
    quickNav.toggleAttribute('inert', collapsed);
    quickNav.setAttribute('aria-hidden', String(collapsed));
  };

  const updateOnScroll = (): void => {
    ticking = false;
    if (desktopQuery.matches || isDrawerOpen()) {
      setCollapsed(false);
      lastScrollY = window.scrollY;
      return;
    }

    const currentY = Math.max(0, window.scrollY);
    const delta = currentY - lastScrollY;

    if (currentY <= 80) {
      setCollapsed(false);
    } else if (delta > 10 && currentY > 140) {
      setCollapsed(true);
    } else if (delta < -10) {
      setCollapsed(false);
    }

    lastScrollY = currentY;
  };

  window.addEventListener(
    'scroll',
    () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(updateOnScroll);
      }
    },
    { passive: true },
  );

  desktopQuery.addEventListener('change', () => {
    if (desktopQuery.matches) {
      setCollapsed(false);
    }
  });
}

function applyActiveNavLinks(links: Iterable<HTMLAnchorElement>, pathname: string): void {
  for (const link of links) {
    activateNavLink(link, pathname);
  }
}

export function initHeaderNavigation(): void {
  applyActiveNavLinks(document.querySelectorAll<HTMLAnchorElement>('.js-nav-link'), window.location.pathname);

  const elements = queryHeaderMenuElements();
  if (!elements) {
    return;
  }

  const setMenuOpen = createMenuSetter(elements);
  const quickNav = document.getElementById('mobile-quick-nav');
  initQuickNavScrollBehavior(quickNav, () => isMenuOpen(elements));

  elements.toggleButton.addEventListener('click', () => toggleMenu(elements, setMenuOpen));
  elements.backdrop.addEventListener('click', () => setMenuOpen(false));
  elements.mobileMenu.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => setMenuOpen(false));
  });
  document.addEventListener('keydown', (event) => handleMenuKeydown(event, elements, setMenuOpen));
  window.matchMedia('(min-width: 1024px)').addEventListener('change', (event) => {
    if (event.matches && isMenuOpen(elements)) {
      setMenuOpen(false);
    }
  });
}
