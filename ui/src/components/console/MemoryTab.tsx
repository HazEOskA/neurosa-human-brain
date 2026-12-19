import { Search } from "lucide-react";
import { useMemo, useState } from "react";

import { Btn, fieldClass, formatTime, GateBadge, Panel, PanelTitle, StatusBadge } from "@/components/neurosa/ui";
import { addSynapse, recall, RELATIONS, type Audit, type CoreState, type Gate, type Neuron, type Synapse } from "@/lib/neurosa";
import { cn } from "@/lib/utils";

import { act } from "./actions";

const W = 640;
const H = 380;
const NODE_FILL: Record<Gate, string> = { ZIELONA: "fill-primary", ZOLTA: "fill-warning", CZERWONA: "fill-destructive" };

function layout(neurons: Neuron[], synapses: Synapse[]): Map<string, { x: number; y: number }> {
  const n = neurons.length;
  const pos = neurons.map((_, i) => {
    const angle = (i / Math.max(n, 1)) * Math.PI * 2;
    const r = n === 1 ? 0 : 120;
    return { x: W / 2 + Math.cos(angle) * r * 1.5, y: H / 2 + Math.sin(angle) * r };
  });
  const index = new Map(neurons.map((neuron, i) => [neuron.id, i]));
  const links = synapses
    .map((s) => [index.get(s.src_id), index.get(s.dst_id)] as const)
    .filter((l): l is readonly [number, number] => l[0] !== undefined && l[1] !== undefined);
  for (let step = 0; step < 140; step++) {
    const force = pos.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = pos[i];
        const b = pos[j];
        const fa = force[i];
        const fb = force[j];
        if (!a || !b || !fa || !fb) continue;
        const dx = a.x - b.x || 0.5;
        const dy = a.y - b.y || 0.5;
        const d2 = Math.max(dx * dx + dy * dy, 60);
        const k = 9000 / d2;
        const d = Math.sqrt(d2);
        fa.x += (dx / d) * k;
        fa.y += (dy / d) * k;
        fb.x -= (dx / d) * k;
        fb.y -= (dy / d) * k;
      }
    }
    for (const [i, j] of links) {
      const a = pos[i];
      const b = pos[j];
      const fa = force[i];
      const fb = force[j];
      if (!a || !b || !fa || !fb) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const k = (d - 200) * 0.04;
      fa.x += (dx / d) * k;
      fa.y += (dy / d) * k;
      fb.x -= (dx / d) * k;
      fb.y -= (dy / d) * k;
    }
    pos.forEach((p, i) => {
      const f = force[i];
      if (!f) return;
      p.x = Math.min(W - 40, Math.max(40, p.x + f.x + (W / 2 - p.x) * 0.01));
      p.y = Math.min(H - 34, Math.max(26, p.y + f.y + (H / 2 - p.y) * 0.01));
    });
  }
  return new Map(neurons.map((neuron, i) => [neuron.id, pos[i] ?? { x: W / 2, y: H / 2 }]));
}

export function MemoryTab({ state, audit }: { state: CoreState; audit: Audit | null }) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [src, setSrc] = useState("");
  const [dst, setDst] = useState("");
  const [relation, setRelation] = useState<string>(RELATIONS[1]);
  const [weight, setWeight] = useState("1");

  const byId = useMemo(() => new Map(state.neurons.map((n) => [n.id, n])), [state.neurons]);
  const hits = useMemo(() => (query.trim() ? recall(state.neurons, query) : null), [state.neurons, query]);
  // Bound layout cost, but keep all records available in Recall and details.
  const graphNeurons = useMemo(() => {
    if (state.neurons.length <= 160) return state.neurons;
    const ids = new Set([...(selectedId ? [selectedId] : []), ...(hits?.map(h => h.neuron.id) ?? [])]);
    for (const edge of state.synapses) {
      if (ids.size >= 160) break;
      if (ids.has(edge.src_id) || ids.has(edge.dst_id)) { ids.add(edge.src_id); ids.add(edge.dst_id); }
    }
    for (let i=state.neurons.length-1;i>=0 && ids.size<160;i--) ids.add(state.neurons[i]!.id);
    return state.neurons.filter(n=>ids.has(n.id));
  }, [state.neurons,state.synapses,selectedId,hits]);
  const graphEdges = useMemo(() => {
    const ids = new Set(graphNeurons.map(n=>n.id));
    return state.synapses.filter(s=>ids.has(s.src_id) && ids.has(s.dst_id));
  }, [graphNeurons,state.synapses]);
  const positions = useMemo(() => layout(graphNeurons, graphEdges), [graphNeurons,graphEdges]);
  const listed = hits
    ? hits.map((h) => ({ neuron: h.neuron, score: h.score }))
    : [...state.neurons].reverse().map((neuron) => ({ neuron, score: null as number | null }));
  const hitIds = new Set(hits?.map((h) => h.neuron.id));
  const selected = selectedId ? byId.get(selectedId) : undefined;
  const showLabels = graphNeurons.length <= 14;
  const title = (n: Neuron) => (n.title.length > 26 ? `${n.title.slice(0, 25)}…` : n.title);

  const connect = async () => {
    const res = await act((s, now) =>
      addSynapse(s, { src_id: src, dst_id: dst, relation, weight: Number(weight) || 1 }, "OSA (człowiek)", now),
    );
    if (res?.status === "PASS") {
      setSrc("");
      setDst("");
    }
  };

  return (
    <>
      <Panel>
        <PanelTitle kicker="Pamięć" title="Neurony i synapsy">
          {state.neurons.length} neuronów · {state.synapses.length} synaps. Dotknij węzła, aby zobaczyć zapis.
          {graphNeurons.length < state.neurons.length ? <span className="block text-xs">Widok grafu: {graphNeurons.length} z {state.neurons.length} neuronów. Wyszukiwanie obejmuje całą pamięć.</span> : null}
          <span className="block text-xs">Automatyczne synapsy: fragment źródła i wzmianka. PASS oznacza integralność zapisu, nie prawdziwość treści.</span>
        </PanelTitle>
        {state.neurons.length === 0 ? (
          <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            Pamięć jest pusta. Zapisz pierwszą decyzję w zakładce Biura albo zaimportuj notatki w Export.
          </p>
        ) : (
          <svg viewBox={`0 0 ${W} ${H}`} className="max-h-[440px] w-full rounded-md border border-border bg-background" role="img" aria-label="Graf neuronów i synaps">
            <defs>
              <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0 10 5 0 10z" className="fill-primary-glow" />
              </marker>
            </defs>
            {graphEdges.map((s) => {
              const a = positions.get(s.src_id);
              const b = positions.get(s.dst_id);
              if (!a || !b) return null;
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const d = Math.sqrt(dx * dx + dy * dy) || 1;
              const off = 13;
              return (
                <g key={s.id} data-context-edge={s.relation}>
                  <title>{s.relation}</title>
                  <line
                    x1={a.x + (dx / d) * off}
                    y1={a.y + (dy / d) * off}
                    x2={b.x - (dx / d) * off}
                    y2={b.y - (dy / d) * off}
                    className="stroke-primary-glow"
                    strokeOpacity={0.6}
                    strokeWidth={1.4}
                    markerEnd="url(#arrow)"
                  />
                  {showLabels ? (
                    <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 8} textAnchor="middle" className="fill-muted-foreground font-mono text-[9px]">
                      {s.relation}
                    </text>
                  ) : null}
                </g>
              );
            })}
            {graphNeurons.map((n) => {
              const p = positions.get(n.id);
              if (!p) return null;
              const active = selectedId === n.id;
              const dim = hits !== null && !hitIds.has(n.id);
              return (
                <g
                  key={n.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Neuron ${n.title}`}
                  className="cursor-pointer"
                  style={{ outline: "none" }}
                  opacity={dim ? 0.25 : 1}
                  onClick={() => setSelectedId(n.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") setSelectedId(n.id);
                  }}
                >
                  <title>{n.title}</title>
                  <circle cx={p.x} cy={p.y} r={20} className="fill-transparent" />
                  {active ? <circle cx={p.x} cy={p.y} r={14} className="fill-none stroke-foreground" strokeWidth={1.5} /> : null}
                  <circle cx={p.x} cy={p.y} r={9} className={NODE_FILL[n.gate]} />
                  {showLabels || active ? (
                    <text x={p.x} y={p.y + 26} textAnchor="middle" className="fill-foreground font-mono text-[10px]">
                      {title(n)}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        )}
        {selected ? <NeuronDetail neuron={selected} state={state} audit={audit} /> : null}
      </Panel>

      <Panel>
        <PanelTitle kicker="Recall" title="Szukaj w pamięci" />
        <label className="relative block">
          <span className="sr-only">Szukaj w pamięci</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            className={cn(fieldClass, "pl-9")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="np. pilotaż 20 kont poniedziałek"
          />
        </label>
        <ul className="mt-4 grid gap-2">
          {listed.length === 0 ? (
            <li className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {hits ? <StatusBadge status="UNKNOWN" /> : null}
              {hits ? "Brak zapisów pasujących do zapytania." : "Brak neuronów."}
            </li>
          ) : null}
          {listed.map(({ neuron, score }) => (
            <li key={neuron.id}>
              <button
                type="button"
                onClick={() => setSelectedId(neuron.id)}
                className={cn(
                  "grid w-full min-w-0 cursor-pointer gap-2 rounded-md border bg-background p-3 text-left transition-colors hover:border-primary/60",
                  selectedId === neuron.id ? "border-primary" : "border-border",
                )}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-primary">{neuron.id}</span>
                  <GateBadge gate={neuron.gate} />
                  <StatusBadge status={audit?.statuses[neuron.id] ?? "UNKNOWN"} />
                  {neuron.role.startsWith("context_") ? <span className="text-xs text-warning">Źródło niezweryfikowane</span> : null}
                  {score !== null ? <span className="font-mono text-xs text-muted-foreground">score {score.toFixed(2)}</span> : null}
                </span>
                <span className="font-medium text-foreground">{neuron.title}</span>
                <span className="line-clamp-2 text-sm text-muted-foreground">{neuron.content}</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  sesja {neuron.session} · {neuron.role} · {formatTime(neuron.created_at)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel>
        <PanelTitle kicker="Synapsa" title="Połącz dwa neurony" />
        <form
          className="grid min-w-0 gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <label className="grid gap-1.5 text-sm text-muted-foreground">
            Z neuronu
            <select className={fieldClass} value={src} onChange={(e) => setSrc(e.target.value)}>
              <option value="">— wybierz —</option>
              {state.neurons.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id} · {n.title}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm text-muted-foreground">
            Do neuronu
            <select className={fieldClass} value={dst} onChange={(e) => setDst(e.target.value)}>
              <option value="">— wybierz —</option>
              {state.neurons.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id} · {n.title}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm text-muted-foreground">
            Relacja
            <select className={fieldClass} value={relation} onChange={(e) => setRelation(e.target.value)}>
              {RELATIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm text-muted-foreground">
            Waga
            <input className={fieldClass} type="number" min="0" max="1" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} />
          </label>
          <Btn type="submit" variant="outline" disabled={!src || !dst || src === dst} className="sm:justify-self-start">
            Utwórz synapsę
          </Btn>
        </form>
      </Panel>
    </>
  );
}

function NeuronDetail({ neuron, state, audit }: { neuron: Neuron; state: CoreState; audit: Audit | null }) {
  const name = (id: string) => state.neurons.find((n) => n.id === id)?.title ?? id;
  const out = state.synapses.filter((s) => s.src_id === neuron.id);
  const inc = state.synapses.filter((s) => s.dst_id === neuron.id);
  return (
    <div data-testid="neuron-detail" className="mt-4 grid min-w-0 gap-3 rounded-md border border-primary/40 bg-background p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs text-primary">{neuron.id}</span>
        <GateBadge gate={neuron.gate} />
        <StatusBadge status={audit?.statuses[neuron.id] ?? "UNKNOWN"} />
      </div>
      {neuron.role.startsWith("context_") && <p className="text-xs text-warning">UNTRUSTED SOURCE · zapis historyczny. PASS potwierdza integralność, nie fakty ani zgodę na działanie.</p>}
      <h3 className="text-lg font-semibold text-foreground">{neuron.title}</h3>
      <p className="whitespace-pre-wrap text-sm text-foreground/90">{neuron.content}</p>
      <dl className="grid gap-1 font-mono text-[11px] text-muted-foreground">
        <div>sesja: {neuron.session} · rola: {neuron.role}</div>
        <div>created_at: {neuron.created_at}</div>
        <div className="break-all">hash: {neuron.hash}</div>
        <div className="break-all">obsidian_file: {neuron.obsidian_file}</div>
      </dl>
      {out.length + inc.length > 0 ? (
        <ul className="grid gap-1 font-mono text-xs text-foreground">
          {out.map((s) => (
            <li key={s.id}>
              <span className="text-primary">{s.relation}</span> → {name(s.dst_id)} <span className="text-muted-foreground">(waga {s.weight})</span>
            </li>
          ))}
          {inc.map((s) => (
            <li key={s.id}>
              ← <span className="text-primary">{s.relation}</span> z {name(s.src_id)} <span className="text-muted-foreground">(waga {s.weight})</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">Ten neuron nie ma jeszcze synaps.</p>
      )}
    </div>
  );
}
