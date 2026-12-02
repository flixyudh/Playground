import '@testing-library/jest-dom/vitest';

// jsdom has no matchMedia; the theme store and shell tests need a controllable
// mock. All MediaQueryList instances share one system-dark state (matching
// browser semantics), and the controller exposed on window lets tests flip
// that state live to exercise system-follows-matchMedia behavior.
type MediaController = {
  setSystemDark: (dark: boolean) => void;
};

const createMatchMedia = () => {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  let dark = false;
  const controller: MediaController = { setSystemDark: () => {} };
  const matchMedia = (query: string): MediaQueryList => {
    const changeListeners = (type: string, listener: (event: MediaQueryListEvent) => void) => {
      if (type !== 'change') return;
      listeners.add(listener);
    };
    const mql = {
      get matches() {
        return dark;
      },
      media: query,
      onchange: null,
      addEventListener: changeListeners,
      removeEventListener: (type: string, listener: (event: MediaQueryListEvent) => void) => {
        if (type === 'change') listeners.delete(listener);
      },
      addListener: (listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
      removeListener: (listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
      dispatchEvent: () => false,
    } as MediaQueryList;
    controller.setSystemDark = (next) => {
      dark = next;
      listeners.forEach((listener) => listener({ matches: next } as MediaQueryListEvent));
    };
    return mql;
  };
  Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: matchMedia });
  return controller;
};

(window as unknown as { __mediaController: MediaController }).__mediaController = createMatchMedia();
