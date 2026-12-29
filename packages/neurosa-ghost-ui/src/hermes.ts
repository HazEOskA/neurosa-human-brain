import type * as ReactTypes from "react";

import { GhostReadError, mountGhostWorkspace, type GhostReader, type Lang } from "./index";

/** Entry of the Hermes dashboard plugin. React and the authorized fetch come from its SDK. */
interface HermesSdk {
  React: typeof ReactTypes;
  fetchJSON: (url: string) => Promise<unknown>;
}
declare global {
  interface Window {
    __HERMES_PLUGIN_SDK__: HermesSdk;
    __HERMES_PLUGINS__: { register(name: string, component: ReactTypes.ComponentType): void };
  }
}

const NAME = "neurosa-memory";
const { React, fetchJSON } = window.__HERMES_PLUGIN_SDK__;

async function get(op: string): Promise<unknown> {
  const body = (await fetchJSON(`/api/plugins/${NAME}/${op}`)) as {
    failure?: { state: string; code: string };
  };
  if (body.failure)
    throw new GhostReadError(
      body.failure.state === "blocked" ? "blocked" : "offline",
      body.failure.code,
    );
  return body;
}
const reader: GhostReader = { snapshot: () => get("snapshot"), probe: () => get("probe") };

// Hermes has no Polish interface, so the plugin keeps its own PL/EN choice.
const LANG_KEY = "neurosa-lang";
function storedLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === "en" ? "en" : "pl";
  } catch {
    return "pl";
  }
}
function storeLang(lang: Lang): void {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* Without storage the choice lasts until the page is closed. */
  }
}

function GhostPage() {
  const host = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!host.current) return;
    const mounted = mountGhostWorkspace(host.current, {
      lang: storedLang(),
      onLang: storeLang,
      reader,
    });
    return () => mounted.destroy();
  }, []);
  return React.createElement("div", { ref: host });
}

window.__HERMES_PLUGINS__.register(NAME, GhostPage);
