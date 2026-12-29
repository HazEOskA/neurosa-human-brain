import { demoView, failedView, loadingView, simulationView } from "./adapters";
import { mountGhostLab } from "./lab";
import { GhostReadError, snapshotView, stillReadable } from "./read";
import { STRINGS, type Lang } from "./strings";
import { WORKSPACE_CSS } from "./styles";
import type { GhostMode, GhostView } from "./types";

/** How a surface reaches authorized memory. Both calls must be read-only. */
export interface GhostReader {
  /** Returns a `neurosa.ghost-read.v1` snapshot, or rejects with GhostReadError. */
  snapshot(): Promise<unknown>;
  /** Cheap check of the same access. Returns the result of `probeBrainMemory`. */
  probe(): Promise<unknown>;
}

export interface GhostWorkspaceOptions {
  lang?: Lang;
  reader: GhostReader;
  initialMode?: GhostMode;
  probeMs?: number;
  /** Shows a PL/EN switch, for hosts without their own Polish interface. */
  onLang?: (lang: Lang) => void;
}

export interface GhostWorkspace {
  setLang(lang: Lang): void;
  destroy(): void;
}

const asReadError = (error: unknown) =>
  error instanceof GhostReadError ? error : new GhostReadError("offline", "UNAVAILABLE");

/** The Lab with a switch between the Demo, Memory Read and Simulation adapters. */
export function mountGhostWorkspace(
  container: HTMLElement,
  {
    lang: initial = "pl",
    reader,
    initialMode = "read",
    probeMs = 10000,
    onLang,
  }: GhostWorkspaceOptions,
): GhostWorkspace {
  const root = container.shadowRoot ?? container.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = WORKSPACE_CSS;
  const bar = document.createElement("div");
  bar.className = "workspace-bar";
  root.append(style, bar);

  let lang = initial;
  let mode: GhostMode = initialMode;
  let read: GhostView = loadingView();
  let request = 0;
  let alive = true;

  const current = () =>
    mode === "demo" ? demoView(lang) : mode === "read" ? read : simulationView(read);
  const lab = mountGhostLab(container, { lang, view: current(), onReload: () => void refresh() });

  function renderBar(): void {
    const t = STRINGS[lang];
    const modes = document.createElement("div");
    modes.className = "modes";
    modes.setAttribute("role", "group");
    modes.setAttribute("aria-label", t.modesLabel);
    for (const key of ["demo", "read", "simulation"] as const) {
      const button = document.createElement("button");
      button.textContent = t.modes[key];
      button.setAttribute("data-mode", key);
      button.setAttribute("aria-pressed", String(mode === key));
      button.onclick = () => {
        if (mode === key || (lab.edited() && !confirm(STRINGS[lang].leaveConfirm))) return;
        mode = key;
        renderBar();
        lab.setView(current());
      };
      modes.append(button);
    }
    const again = document.createElement("button");
    again.id = "refreshRead";
    again.textContent = t.refresh;
    again.disabled = read.state === "loading";
    again.onclick = () => void refresh();
    const state = document.createElement("span");
    state.className = "state";
    state.id = "readState";
    state.setAttribute("data-state", read.state);
    state.setAttribute("role", "status");
    const detail = read.meta
      ? [
          read.meta.projectId,
          new Date(read.meta.readAt).toLocaleTimeString(t.locale, { timeStyle: "short" }),
        ]
      : [read.code];
    state.textContent = ["Brain API", t.states[read.state], ...detail].filter(Boolean).join(" · ");
    bar.replaceChildren(modes, again, state);
    if (!onLang) return;
    const languages = document.createElement("div");
    languages.className = "modes";
    languages.setAttribute("role", "group");
    languages.setAttribute("aria-label", "Język / Language");
    for (const [key, label] of [
      ["pl", "Polski"],
      ["en", "English"],
    ] as const) {
      const button = document.createElement("button");
      button.textContent = key.toUpperCase();
      button.setAttribute("aria-label", label);
      button.setAttribute("data-lang", key);
      button.setAttribute("aria-pressed", String(lang === key));
      button.onclick = () => {
        setLang(key);
        onLang(key);
      };
      languages.append(button);
    }
    bar.append(languages);
  }

  function setLang(next: Lang): void {
    lang = next;
    renderBar();
    lab.setLang(next);
  }

  function apply(next: GhostView): void {
    read = next;
    renderBar();
    // A running simulation is a detached copy and must survive changes of the connection.
    if (mode === "read") lab.setView(read);
  }

  async function refresh(): Promise<void> {
    const id = ++request;
    apply(loadingView());
    let next: GhostView;
    try {
      next = snapshotView(await reader.snapshot(), STRINGS[lang]);
    } catch (error) {
      next = failedView(asReadError(error));
    }
    if (alive && id === request) apply(next);
  }

  const timer = setInterval(() => {
    if (document.hidden || read.state !== "ready") return;
    const id = request;
    reader
      .probe()
      .then((probe) => {
        if (alive && id === request && !stillReadable(probe, read.memories)) void refresh();
      })
      .catch((error: unknown) => {
        if (alive && id === request) apply(failedView(asReadError(error)));
      });
  }, probeMs);

  renderBar();
  void refresh();
  return {
    setLang,
    destroy() {
      alive = false;
      clearInterval(timer);
      lab.destroy();
    },
  };
}
