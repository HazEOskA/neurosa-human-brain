import { afterEach, describe, expect, it, vi } from "vitest";

const browserWindow = (globalThis as typeof globalThis & { jsdom: { window: Window } }).jsdom
  .window;

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("Browser storage in the jsdom test environment", () => {
  it("uses the browser stores even when Node exposes its own Web Storage globals", () => {
    expect(globalThis.localStorage).toBe(browserWindow.localStorage);
    expect(window.localStorage).toBe(browserWindow.localStorage);
    expect(globalThis.sessionStorage).toBe(browserWindow.sessionStorage);
    expect(window.sessionStorage).toBe(browserWindow.sessionStorage);
    expect(window.localStorage).toBeInstanceOf(Storage);
  });

  it("keeps local and session storage independent", () => {
    window.localStorage.setItem("session", "persistent");
    window.sessionStorage.setItem("session", "temporary");
    expect(localStorage.getItem("session")).toBe("persistent");
    expect(sessionStorage.getItem("session")).toBe("temporary");
    window.sessionStorage.clear();
    expect(sessionStorage.getItem("session")).toBeNull();
    expect(localStorage.getItem("session")).toBe("persistent");
  });

  it("does not suppress quota failures or replace the browser storage implementation", () => {
    // jsdom's default per-origin quota is five million UTF-16 code units.
    expect(() => localStorage.setItem("too-large", "x".repeat(5_000_001))).toThrow(
      expect.objectContaining({ name: "QuotaExceededError" }),
    );
    expect(localStorage.getItem("too-large")).toBeNull();
  });

  it("keeps storage access failures injectable for fail-closed application tests", () => {
    const denied = new DOMException("Storage access denied", "SecurityError");
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw denied;
    });
    expect(() => window.localStorage).toThrow(denied);
  });
});
