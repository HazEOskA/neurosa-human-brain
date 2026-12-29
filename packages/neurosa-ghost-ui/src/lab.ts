import { demoView } from "./adapters";
import { GhostEngine, sourceColor } from "./engine";
import { exportFiles } from "./export";
import {
  hasEdge,
  ImportError,
  ingest,
  matches,
  MAX_BYTES,
  similarity,
  strongestPairs,
  type ImportFormat,
} from "./ingest";
import { STRINGS, type Lang, type Strings } from "./strings";
import { GHOST_CSS } from "./styles";
import { labMarkup } from "./template";
import type { GhostEdge, GhostMemory, GhostView } from "./types";

type Say = (t: Strings) => string;
interface SessionEvent {
  at: string;
  kind: string;
  say: Say;
  ids: string[];
}

export interface GhostLabOptions {
  lang?: Lang;
  /** Defaults to the synthetic demo. */
  view?: GhostView;
  /** Read mode only: ask the owner of the connection for a fresh snapshot. */
  onReload?: () => void;
}

export interface GhostLab {
  setLang(lang: Lang): void;
  setView(view: GhostView): void;
  /** Whether the session holds imports or simulated relations that a new view would drop. */
  edited(): boolean;
  destroy(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

/** Mounts the Ghost Memory Lab into `container`, isolated from host styles by a shadow root. */
export function mountGhostLab(container: HTMLElement, options: GhostLabOptions = {}): GhostLab {
  const root = container.shadowRoot ?? container.attachShadow({ mode: "open" });
  const style = el("style", GHOST_CSS);
  const body = el("div");
  root.append(style, body);

  let lang: Lang = options.lang ?? "pl";
  let t = STRINGS[lang];
  let view = options.view ?? demoView(lang);
  let memories: GhostMemory[] = [];
  let edges: GhostEdge[] = [];
  let events: SessionEvent[] = [];
  let sources = new Set<string>();
  let selected: string | null = null;
  let search = "";
  let seq = 0;
  let simResult: Say = (s) => s.noSim;
  let fileName = "";
  let returnFocus: HTMLElement | null = null;

  const $ = <T extends HTMLElement = HTMLElement>(id: string) => root.getElementById(id) as T;
  const visible = () => memories.filter((m) => sources.has(m.source) && matches(m, search));
  const allSources = () =>
    [...new Set(memories.map((m) => m.source))].sort((a, b) => a.localeCompare(b, lang));
  const shortDate = (iso: string) =>
    new Date(iso).toLocaleString(t.locale, { dateStyle: "short", timeStyle: "short" });
  const log = (kind: string, say: Say, ids: string[] = []) => {
    events.unshift({ at: new Date().toISOString(), kind, say, ids });
    if (events.length > 500) events.pop();
  };

  const engine = new GhostEngine(
    () => ({
      memories,
      visible: new Set(visible().map((m) => m.id)),
      edges,
      selected,
      emptyLabel: t.emptyGraph,
    }),
    (id) => select(id),
    (on) => {
      const button = $("rotate");
      button.textContent = `${on ? "Ⅱ" : "▶"} ${t.rotate}`;
      button.setAttribute("aria-pressed", String(on));
    },
  );

  /** Starts the session over from the adapter's view. */
  function load(): void {
    memories = view.memories.map((m) => ({ ...m, tags: [...m.tags] }));
    edges = view.edges.map((e) => ({ ...e }));
    events = [];
    seq = 0;
    sources = new Set(memories.map((m) => m.source));
    selected = memories[0]?.id ?? null;
    search = "";
    simResult = (s) => (view.mode === "read" ? s.readOnlySim : s.noSim);
    const { meta, code = "UNKNOWN" } = view;
    const count = memories.length;
    if (view.state === "offline" || view.state === "blocked")
      log(view.state, (s) => s.evFailed(code));
    else if (view.state === "ready") {
      if (view.mode === "demo") log("demo", (s) => s.evDemo(count));
      else if (view.mode === "simulation") log("simulation", (s) => s.evCopy(count));
      else if (meta) log("read", (s) => s.evRead(count, meta.total, meta.brainId, meta.projectId));
    }
  }

  function select(id: string): void {
    if (!visible().some((m) => m.id === id)) return;
    selected = id;
    $<HTMLSelectElement>("linkFrom").value = id;
    renderDetail();
    renderList();
    engine.draw();
  }

  const dot = (source: string) => {
    const node = el("i", undefined, "dot");
    node.style.setProperty("--color", sourceColor(source));
    return node;
  };

  function renderSources(): void {
    $("sources").replaceChildren(
      ...allSources().map((source) => {
        const label = el("label", undefined, "source-check");
        const box = el("input");
        box.type = "checkbox";
        box.checked = sources.has(source);
        box.setAttribute("aria-label", source);
        box.onchange = () => {
          if (box.checked) sources.add(source);
          else sources.delete(source);
          render(false);
        };
        const count = memories.filter((m) => m.source === source).length;
        label.append(box, dot(source), el("span", source), el("span", String(count), "count"));
        return label;
      }),
    );
  }

  function row(m: GhostMemory, suffix: string): HTMLButtonElement {
    const button = el("button", undefined, "node-row");
    button.append(dot(m.source), el("span", m.title, "title"), el("span", suffix, "id"));
    button.onclick = () => select(m.id);
    return button;
  }

  function renderList(): void {
    const items = visible();
    $("resultCount").textContent = `(${String(items.length)})`;
    $("nodeList").replaceChildren(
      ...items.map((m) => {
        const button = row(m, m.id.slice(0, 8));
        button.setAttribute("data-id", m.id);
        button.setAttribute("aria-current", String(selected === m.id));
        return button;
      }),
    );
    if (!items.length) $("nodeList").append(el("p", t.empty, "empty"));
  }

  function renderDetail(): void {
    const out = $("detail");
    out.replaceChildren();
    const shown = visible();
    const m = shown.find((n) => n.id === selected);
    if (!m) {
      out.append(el("p", t.emptyDetail, "empty"));
      return;
    }
    out.append(
      el("span", t.badge[m.origin], `data-badge ${m.origin === "synthetic" ? "" : "import"}`),
      el("h3", m.title, "detail-title"),
      el("p", m.content, "memory-content"),
    );
    const meta = el("dl", undefined, "meta");
    const storage = m.origin === "memory" ? t.storageRead : t.storageSession;
    for (const [key, value] of [
      ["ID", m.id],
      [t.source, m.source],
      [t.date, shortDate(m.createdAt)],
      [t.provenance, m.provenance],
      [t.storage, storage],
    ] as const)
      meta.append(el("dt", key), el("dd", value));
    const tags = el("div", undefined, "tags");
    tags.append(...m.tags.map((tag) => el("span", "#" + tag, "tag")));
    const related = edges.filter((e) => e.a === m.id || e.b === m.id);
    out.append(
      meta,
      tags,
      el("h3", `${t.connections} (${String(related.length)})`, "section-title"),
    );
    if (!related.length) out.append(el("p", t.noRelations, "muted"));
    for (const e of related) {
      const other = memories.find((n) => n.id === (e.a === m.id ? e.b : e.a));
      if (!other) continue;
      const button = row(other, { sim: "SIM", demo: "DEMO", memory: "LINK" }[e.kind]);
      button.disabled = !shown.some((n) => n.id === other.id);
      out.append(button);
    }
  }

  function renderHistory(): void {
    const items: HTMLElement[] = [];
    if ($<HTMLSelectElement>("historyMode").value === "memories")
      for (const m of visible().sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
        const item = el("div", undefined, "event");
        const button = el("button", m.title, "history-btn");
        button.onclick = () => select(m.id);
        item.append(
          el("time", `${shortDate(m.createdAt)} · ${m.source} · ${t.origin[m.origin]}`),
          button,
        );
        items.push(item);
      }
    else
      for (const e of events) {
        const item = el("div", undefined, "event");
        item.append(el("time", `${shortDate(e.at)} · ${e.kind.toUpperCase()}`), el("p", e.say(t)));
        items.push(item);
      }
    $("history").replaceChildren(...(items.length ? items : [el("p", t.emptyHistory, "empty")]));
  }

  function renderSelectors(): void {
    const items = visible();
    const from = $<HTMLSelectElement>("linkFrom");
    const to = $<HTMLSelectElement>("linkTo");
    const readOnly = view.mode === "read";
    for (const select of [from, to]) {
      const old = select.value;
      select.replaceChildren(
        ...items.map((m) => {
          const option = el("option", m.title);
          option.value = m.id;
          return option;
        }),
      );
      if (items.some((m) => m.id === old)) select.value = old;
      else if (select === from && items.some((m) => m.id === selected))
        select.value = selected ?? "";
      else if (select === to && items[1]) select.value = items[1].id;
      select.disabled = readOnly || items.length < 2;
    }
    if (to.value === from.value && items.length > 1)
      to.value = items.find((m) => m.id !== from.value)?.id ?? "";
    for (const id of ["simulate", "autoLink"])
      $<HTMLButtonElement>(id).disabled = readOnly || items.length < 2;
    $<HTMLButtonElement>("clearLinks").disabled = readOnly;
    $<HTMLButtonElement>("openImport").disabled = readOnly;
    for (const id of ["exportJson", "exportMd"])
      $<HTMLButtonElement>(id).disabled = view.state !== "ready";
    $("simResult").textContent = simResult(t);
  }

  function renderState(): void {
    if (view.state !== "ready") {
      $("labStatus").textContent = $("liveLabel").textContent = t.states[view.state];
      const code = view.code ? ` (${view.code})` : "";
      $("labNotice").replaceChildren(
        el("strong", t.states[view.state]),
        " " + t.stateNotice[view.state] + code,
      );
    } else if (view.mode === "simulation" && !memories.length)
      $("labNotice").replaceChildren(el("strong", t.notice.simulation[0]), " " + t.noCopy);
  }

  function render(withSources = true): void {
    const items = visible();
    if (!items.some((m) => m.id === selected)) selected = items[0]?.id ?? null;
    if (withSources) renderSources();
    $("statTotal").textContent = String(memories.length);
    $("statVisible").textContent = t.visible(items.length);
    $("statEdges").textContent = String(edges.length);
    $("statSim").textContent = t.simulated(edges.filter((e) => e.kind === "sim").length);
    $("statSources").textContent = String(allSources().length);
    $("hudCount").textContent = `${String(items.length).padStart(2, "0")} ACTIVE NODES`;
    renderState();
    renderList();
    renderDetail();
    renderHistory();
    renderSelectors();
    engine.draw();
  }

  function connect(a: string, b: string): Say {
    if (!a || !b || a === b) return (s) => s.pickTwo;
    if (hasEdge(edges, a, b)) return (s) => s.exists;
    const x = memories.find((m) => m.id === a);
    const y = memories.find((m) => m.id === b);
    if (!x || !y) return (s) => s.missing;
    const { score, words } = similarity(x, y);
    edges.push({ a, b, kind: "sim", score });
    log("simulation", (s) => s.evSim(x.title, y.title, score), [a, b]);
    return (s) => s.connected(score, words);
  }

  function propose(): void {
    const top = strongestPairs(visible(), (a, b) => hasEdge(edges, a, b), 3);
    for (const [a, b] of top) connect(a, b);
    simResult = (s) => s.proposed(top.length);
    render(false);
  }

  const feedback = (message: string, error = false) => {
    $("importFeedback").textContent = message;
    $("importFeedback").classList.toggle("error", error);
  };
  const closeImport = () => {
    $("importModal").classList.remove("open");
    returnFocus?.focus();
  };

  function runImport(): void {
    const format = $<HTMLSelectElement>("importFormat").value as ImportFormat;
    try {
      const result = ingest(
        $<HTMLTextAreaElement>("importText").value,
        format,
        fileName,
        { memories, edges, seq },
        t,
      );
      const added = result.memories.length;
      const { dupes } = result;
      const links = result.edges.length;
      seq = result.seq;
      memories.push(...result.memories);
      edges.push(...result.edges);
      for (const m of result.memories) sources.add(m.source);
      if (result.memories[0]) {
        selected = result.memories[0].id;
        search = "";
        $<HTMLInputElement>("search").value = "";
      }
      log(
        "import",
        (s) => s.evImport(format.toUpperCase(), added, dupes, links),
        result.memories.map((m) => m.id),
      );
      render();
      feedback(t.imported(added, dupes, links));
    } catch (error) {
      if (!(error instanceof ImportError)) throw error;
      feedback(t.errors[error.code], true);
    }
  }

  function snapshot() {
    return {
      schema: "neurosa-ghost-lab/1",
      mode: view.mode === "read" ? "memory-read" : "simulation",
      liveWrites: 0,
      exportedAt: new Date().toISOString(),
      memories,
      connections: edges,
      history: events.map(({ at, kind, say, ids }) => ({ at, kind, message: say(t), ids })),
    };
  }

  function download(name: string, content: string, type: string): void {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = el("a");
    link.href = url;
    link.download = name;
    root.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function exportMarkdown(): void {
    log("export", (s) => s.evExportMd);
    const data = snapshot();
    const content = [
      t.mdTitle,
      `\n${t.mdMode[view.mode]}\n`,
      ...data.memories.map(
        (m) =>
          `## ${m.title.replace(/\n/g, " ")}\n\n- ID: ${m.id}\n- ${t.source}: ${m.source}\n- ${t.provenance}: ${m.provenance}\n- ${t.date}: ${m.createdAt}\n- ${t.mdModeLabel}: ${m.origin}\n- ${t.mdTags}: ${m.tags.join(", ")}\n\n${m.content}\n`,
      ),
      `## ${t.connections}\n`,
      ...data.connections.map(
        (e) => `- ${e.a} ↔ ${e.b} · ${e.kind} ${e.score === null ? "" : String(e.score) + "%"}`,
      ),
      `\n${t.mdHistory}\n`,
      ...data.history.map((e) => `- ${e.at} · ${e.kind} · ${e.message}`),
    ].join("\n");
    download("neurosa-ghost-lab.md", content, "text/markdown;charset=utf-8");
    renderHistory();
  }

  function bind(): void {
    $("simulate").onclick = () => {
      simResult = connect(
        $<HTMLSelectElement>("linkFrom").value,
        $<HTMLSelectElement>("linkTo").value,
      );
      render(false);
    };
    $("autoLink").onclick = propose;
    $("clearLinks").onclick = () => {
      const count = edges.filter((e) => e.kind === "sim").length;
      edges = edges.filter((e) => e.kind !== "sim");
      if (count) log("simulation", (s) => s.evCleared(count));
      simResult = (s) => s.cleared(count);
      render(false);
    };
    const searchBox = $<HTMLInputElement>("search");
    searchBox.value = search;
    searchBox.oninput = () => {
      search = searchBox.value;
      render(false);
    };
    $("allSources").onclick = () => {
      sources = new Set(allSources());
      render();
    };
    $("noneSources").onclick = () => {
      sources.clear();
      render();
    };
    $("historyMode").onchange = renderHistory;
    $("reset").onclick = () => {
      if (view.mode === "read") {
        options.onReload?.();
        return;
      }
      if (!confirm(t.resetConfirm[view.mode])) return;
      load();
      searchBox.value = "";
      render();
    };

    const modal = $("importModal");
    $("openImport").onclick = () => {
      returnFocus = root.activeElement as HTMLElement | null;
      modal.classList.add("open");
      feedback("");
      $("importText").focus();
    };
    $("closeImport").onclick = closeImport;
    modal.onclick = (e) => {
      if (e.target === modal) closeImport();
    };
    modal.onkeydown = (e) => {
      if (e.key === "Escape") closeImport();
      if (e.key !== "Tab") return;
      const stops = [...modal.querySelectorAll<HTMLElement>("button,input,select,textarea")];
      const edge = e.shiftKey ? stops[0] : stops.at(-1);
      if (root.activeElement !== edge) return;
      e.preventDefault();
      (e.shiftKey ? stops.at(-1) : stops[0])?.focus();
    };
    const file = $<HTMLInputElement>("fileImport");
    const format = $<HTMLSelectElement>("importFormat");
    const content = $<HTMLTextAreaElement>("importText");
    file.onchange = async () => {
      const picked = file.files?.[0];
      if (!picked) return;
      if (picked.size > MAX_BYTES) {
        feedback(t.fileTooBig, true);
        return;
      }
      try {
        content.value = await picked.text();
        fileName = picked.name;
        format.value = /\.json$/i.test(picked.name) ? "json" : "md";
        feedback(t.fileLoaded(picked.name));
      } catch {
        feedback(t.fileFailed, true);
      }
    };
    content.oninput = () => (fileName = "");
    $("exampleImport").onclick = () => {
      fileName = "";
      file.value = "";
      content.value =
        format.value === "json" ? JSON.stringify([t.exampleJson], null, 2) : t.exampleMd;
      feedback(t.exampleReady);
    };
    $("doImport").onclick = runImport;

    $("exportJson").onclick = () => {
      let count = 1;
      log("export", (s) => (count > 1 ? s.evExportParts(count) : s.evExportJson));
      let files = exportFiles(snapshot());
      if (files.length > 1) {
        // The files carry the history, so its entry must already name their number.
        count = files.length;
        files = exportFiles(snapshot());
        count = files.length;
      }
      files.forEach((content, i) => {
        const part = files.length > 1 ? `-${String(i + 1)}-of-${String(files.length)}` : "";
        const save = () => download(`neurosa-ghost-lab${part}.json`, content, "application/json");
        // Browsers drop downloads that start at the same moment.
        if (i) setTimeout(save, i * 250);
        else save();
      });
      renderHistory();
    };
    $("exportMd").onclick = exportMarkdown;
    $("rotate").onclick = () => engine.setAutoRotate(!engine.autoRotate);
    $("zoomIn").onclick = () => engine.zoomBy(1.15);
    $("zoomOut").onclick = () => engine.zoomBy(1 / 1.15);
    $("resetView").onclick = () => engine.resetView();
  }

  /** (Re)creates the interface. Session data and the camera live outside of it. */
  function build(): void {
    body.innerHTML = labMarkup(t, view.mode);
    body.lang = lang;
    bind();
    render();
    engine.attach($<HTMLCanvasElement>("brain"));
    engine.setAutoRotate(engine.autoRotate);
  }

  load();
  build();

  return {
    setLang(next) {
      if (next === lang) return;
      if (view.mode === "demo") {
        // Translate untouched synthetic rows; imported memories keep their own language.
        const translated = new Map(demoView(next).memories.map((m) => [m.id, m]));
        const hidden = new Set(memories.filter((m) => !sources.has(m.source)).map((m) => m.id));
        memories = memories.map((m) =>
          m.origin === "synthetic" ? (translated.get(m.id) ?? m) : m,
        );
        sources = new Set(memories.filter((m) => !hidden.has(m.id)).map((m) => m.source));
        view = demoView(next);
      }
      lang = next;
      t = STRINGS[lang];
      build();
    },
    setView(next) {
      view = next;
      load();
      build();
    },
    edited: () =>
      memories.length !== view.memories.length ||
      edges.length !== view.edges.length ||
      edges.some((e) => e.kind === "sim"),
    destroy() {
      engine.stop();
      root.replaceChildren();
    },
  };
}
