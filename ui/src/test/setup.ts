import "fake-indexeddb/auto";
import "@testing-library/jest-dom/vitest";

// Node's Web Storage globals can shadow jsdom's browser stores (or throw when
// --localstorage-file is absent). Use this test environment's real jsdom getters,
// without reading the host globals or replacing browser errors with a mock.
const browserWindow = (globalThis as typeof globalThis & { jsdom: { window: Window } }).jsdom
  .window;
for (const name of ["localStorage", "sessionStorage"] as const) {
  const descriptor = Object.getOwnPropertyDescriptor(browserWindow, name);
  if (!descriptor?.get) throw new Error(`jsdom ${name} getter is unavailable`);
  for (const target of new Set([globalThis, window])) {
    Object.defineProperty(target, name, {
      configurable: true,
      enumerable: true,
      get: descriptor.get.bind(browserWindow),
    });
  }
}

Object.defineProperty(window, "scrollTo", {
  writable: true,
  value: () => {},
});

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});
