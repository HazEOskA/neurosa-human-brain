"use client";

import { OsaHiveHeader } from "./osa-hive-header";

import {
  EMPTY_VISUAL_STATE,
  applyBrainEvent,
  createBrainScene,
  eventStreamUrl,
  mergeDynamicSynapses,
  parseSseFrames,
  type BrainEventView,
  type BrainNeuronView,
  type BrainSynapseView,
  type BrainVisualState,
  type SceneNeuron,
  type SceneSynapse,
} from "@neurosa/brain-visualization";
import { Line, OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

interface BrainStatus {
  readonly status: string;
  readonly version: string;
  readonly brainId: string;
  readonly sourceHash: string;
  readonly regions: number;
  readonly neurons: number;
  readonly synapses: number;
  readonly ledgerValid: boolean;
}

interface LedgerStatus {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

interface NeuronsResponse {
  readonly neurons: readonly BrainNeuronView[];
}

interface SynapsesResponse {
  readonly synapses: readonly BrainSynapseView[];
}

interface EventsResponse {
  readonly events: readonly BrainEventView[];
}

type ConnectionStatus = "rozłączono" | "łączenie" | "połączono" | "błąd";
type Selection =
  | { readonly kind: "neuron"; readonly id: string }
  | { readonly kind: "synapse"; readonly id: string };

interface BrainConnection {
  readonly generation: number;
  readonly controller: AbortController;
  readonly baseUrl: string;
  readonly token: string;
  ready: boolean;
}

export interface LivingBrainWorkspaceProps {
  readonly defaultApiBaseUrl?: string;
  readonly brainHref?: string;
  readonly bridgeHref?: string;
  readonly consoleHref?: string;
}

function connectionError(status: number): string {
  if (status === 401) return "Brain API odrzuciło token (401). Sprawdź token operatora.";
  if (status === 403)
    return "Brain API odmówiło dostępu (403). Sprawdź uprawnienia operatora i dozwolony adres strony.";
  if (status === 404)
    return "Pod tym adresem nie ma Brain API (404). Podaj adres działającego runtime’u HTTPS lub uruchom wersję Docker.";
  return "Brain API zwróciło kod " + String(status) + ". Brak potwierdzenia połączenia.";
}

function apiUrl(baseUrl: string, path: string): string {
  return baseUrl.replace(/\/+$/u, "") + path;
}

async function apiJson<T>(
  baseUrl: string,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("authorization", "Bearer " + token);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  const response = await fetch(apiUrl(baseUrl, path), {
    ...init,
    headers,
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) {
    throw new Error(connectionError(response.status));
  }
  return (await response.json()) as T;
}

function reduceEvents(events: readonly BrainEventView[]): BrainVisualState {
  return [...events]
    .sort((left, right) => left.sequence - right.sequence)
    .reduce((state, event) => applyBrainEvent(state, event), EMPTY_VISUAL_STATE);
}

function eventCounts(events: readonly BrainEventView[]): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const event of events) counts[event.eventType] = (counts[event.eventType] ?? 0) + 1;
  return counts;
}

function neuronColor(neuron: SceneNeuron, visualState: BrainVisualState): string {
  const effect = visualState.neuronEffects[neuron.id];
  if (effect?.inhibited === true) return "#7c72ff";
  if (effect?.fired === true) return "#ffd166";
  if ((effect?.intensity ?? neuron.activationLevel) > 0.15) return "#ffb454";
  return neuron.enabled ? "#f5cf2f" : "#55504a";
}

function synapseColor(synapse: SceneSynapse, visualState: BrainVisualState): string {
  const active = visualState.synapseEffects[synapse.id];
  if (active !== undefined) return synapse.mode === "INHIBITORY" ? "#9a8cff" : "#ffb454";
  return synapse.mode === "INHIBITORY" ? "#554f87" : "#6f5720";
}

function BrainModel({
  neurons,
  synapses,
  visualState,
  onSelect,
}: {
  readonly neurons: readonly BrainNeuronView[];
  readonly synapses: readonly BrainSynapseView[];
  readonly visualState: BrainVisualState;
  readonly onSelect: (selection: Selection | null) => void;
}) {
  const mergedSynapses = useMemo(
    () => mergeDynamicSynapses(synapses, visualState),
    [synapses, visualState],
  );
  const scene = useMemo(() => createBrainScene(neurons, mergedSynapses), [neurons, mergedSynapses]);
  const neuronById = useMemo(
    () => new Map(scene.neurons.map((neuron) => [neuron.id, neuron])),
    [scene.neurons],
  );

  return (
    <Canvas
      camera={{ position: [0, 0.4, 6.2], fov: 48 }}
      onPointerMissed={() => onSelect(null)}
      role="img"
      aria-label="Rzeczywiste neurony i synapsy Brain API w trzech wymiarach"
      fallback={<p>Przeglądarka nie udostępnia WebGL. Dane runtime’u pozostają w inspektorze.</p>}
    >
      <ambientLight intensity={0.5} />
      <pointLight position={[4, 5, 4]} intensity={12} />
      <pointLight position={[-4, -2, 2]} intensity={5} />

      {scene.synapses.map((synapse) => {
        const effect = visualState.synapseEffects[synapse.id];
        return (
          <Line
            key={synapse.id}
            points={[
              [synapse.source[0], synapse.source[1], synapse.source[2]],
              [synapse.target[0], synapse.target[1], synapse.target[2]],
            ]}
            color={synapseColor(synapse, visualState)}
            lineWidth={effect === undefined ? 0.7 : 1.8 + effect.intensity * 2}
            transparent
            opacity={synapse.enabled ? 0.72 : 0.2}
            onClick={() => onSelect({ kind: "synapse", id: synapse.id })}
          />
        );
      })}

      {scene.neurons.map((neuron) => {
        const effect = visualState.neuronEffects[neuron.id];
        const intensity = effect?.intensity ?? neuron.activationLevel;
        const color = neuronColor(neuron, visualState);
        return (
          <mesh
            key={neuron.id}
            position={[neuron.position[0], neuron.position[1], neuron.position[2]]}
            scale={0.11 + Math.min(0.13, intensity * 0.1 + neuron.salience * 0.035)}
            onClick={(event) => {
              event.stopPropagation();
              onSelect({ kind: "neuron", id: neuron.id });
            }}
          >
            <sphereGeometry args={[1, 18, 18]} />
            <meshStandardMaterial
              color={color}
              emissive={color}
              emissiveIntensity={0.2 + intensity * 2.4}
              roughness={0.38}
            />
          </mesh>
        );
      })}

      {Object.values(visualState.impulses).map((impulse) => {
        const source = neuronById.get(impulse.sourceNeuronId);
        const target = neuronById.get(impulse.targetNeuronId);
        if (source === undefined || target === undefined) return null;
        const progress = impulse.delivered ? 0.86 : 0.46;
        const position: [number, number, number] = [
          source.position[0] + (target.position[0] - source.position[0]) * progress,
          source.position[1] + (target.position[1] - source.position[1]) * progress,
          source.position[2] + (target.position[2] - source.position[2]) * progress,
        ];
        const color = impulse.mode === "INHIBITORY" ? "#9a8cff" : "#ffe29a";
        return (
          <mesh
            key={impulse.impulseId}
            position={position}
            scale={0.035 + impulse.strength * 0.035}
          >
            <sphereGeometry args={[1, 12, 12]} />
            <meshBasicMaterial color={color} />
          </mesh>
        );
      })}

      <OrbitControls enableDamping dampingFactor={0.08} minDistance={2.5} maxDistance={12} />
    </Canvas>
  );
}

export function LivingBrainWorkspace({
  defaultApiBaseUrl = "http://127.0.0.1:8644",
  brainHref,
  bridgeHref,
  consoleHref,
}: LivingBrainWorkspaceProps = {}) {
  const [apiBaseUrl, setApiBaseUrl] = useState(defaultApiBaseUrl);
  const [token, setToken] = useState("");
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("rozłączono");
  const [status, setStatus] = useState<BrainStatus | null>(null);
  const [ledger, setLedger] = useState<LedgerStatus | null>(null);
  const [neurons, setNeurons] = useState<readonly BrainNeuronView[]>([]);
  const [synapses, setSynapses] = useState<readonly BrainSynapseView[]>([]);
  const [visualState, setVisualState] = useState<BrainVisualState>(EMPTY_VISUAL_STATE);
  const [counts, setCounts] = useState<Readonly<Record<string, number>>>({});
  const [lastEvent, setLastEvent] = useState<BrainEventView | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [message, setMessage] = useState(
    "Nie połączono z Brain API. Podaj adres runtime’u i token operatora.",
  );
  const [runningTest, setRunningTest] = useState(false);
  const [mounted, setMounted] = useState(false);
  const connection = useRef<BrainConnection | null>(null);
  const generation = useRef(0);
  const latestVisualState = useRef<BrainVisualState>(EMPTY_VISUAL_STATE);

  const isCurrent = useCallback(
    (session: BrainConnection) =>
      connection.current === session &&
      generation.current === session.generation &&
      !session.controller.signal.aborted,
    [],
  );

  const mergedSynapses = useMemo(
    () => mergeDynamicSynapses(synapses, visualState),
    [synapses, visualState],
  );
  const selectedNeuron =
    selection?.kind === "neuron" ? neurons.find((entry) => entry.id === selection.id) : undefined;
  const selectedSynapse =
    selection?.kind === "synapse"
      ? mergedSynapses.find((entry) => entry.id === selection.id)
      : undefined;

  const applyStreamEvent = useCallback((event: BrainEventView) => {
    const previous = latestVisualState.current;
    const next = applyBrainEvent(previous, event);
    if (previous === next) return;
    latestVisualState.current = next;
    setVisualState(next);
    setLastEvent(event);
    setCounts((previous) => ({
      ...previous,
      [event.eventType]: (previous[event.eventType] ?? 0) + 1,
    }));
  }, []);

  const startStream = useCallback(
    async (session: BrainConnection, afterSequence: number, brainId: string) => {
      const { signal } = session.controller;
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      try {
        const response = await fetch(eventStreamUrl(session.baseUrl, afterSequence), {
          headers: { authorization: "Bearer " + session.token },
          cache: "no-store",
          redirect: "error",
          signal,
        });
        if (!isCurrent(session)) return;
        if (!response.ok) throw new Error(connectionError(response.status));
        if (
          response.body === null ||
          !response.headers.get("content-type")?.startsWith("text/event-stream")
        ) {
          throw new Error("Nie udało się otworzyć strumienia zdarzeń Brain API.");
        }
        reader = response.body.getReader();
        session.ready = true;
        setConnectionStatus("połączono");
        setMessage(
          "Połączono z canonical brainId " +
            brainId +
            ". Światło i impulsy pochodzą wyłącznie z eventów runtime’u.",
        );
        const decoder = new TextDecoder();
        let rest = "";
        while (isCurrent(session)) {
          const chunk = await reader.read();
          if (!isCurrent(session)) return;
          if (chunk.done) {
            session.ready = false;
            session.controller.abort();
            connection.current = null;
            setConnectionStatus("rozłączono");
            setRunningTest(false);
            setMessage(
              "Strumień zdarzeń został zamknięty. Widoczny jest ostatni odczyt. Kliknij Połącz, aby pobrać aktualny stan.",
            );
            return;
          }
          rest += decoder.decode(chunk.value, { stream: true });
          const parsed = parseSseFrames(rest);
          rest = parsed.rest;
          for (const event of parsed.events) applyStreamEvent(event);
        }
      } catch (error: unknown) {
        if (!isCurrent(session)) return;
        session.ready = false;
        session.controller.abort();
        connection.current = null;
        setConnectionStatus("błąd");
        setRunningTest(false);
        setMessage(error instanceof Error ? error.message : "Błąd strumienia zdarzeń.");
      } finally {
        await reader?.cancel().catch(() => {});
        reader?.releaseLock();
      }
    },
    [applyStreamEvent, isCurrent],
  );

  const disconnect = useCallback(() => {
    generation.current++;
    connection.current?.controller.abort();
    connection.current = null;
    setRunningTest(false);
    setConnectionStatus("rozłączono");
    setMessage(
      "Rozłączono. Wizualizacja pozostaje ostatnim prawdziwym stanem pobranym z runtime’u.",
    );
  }, []);

  const connect = useCallback(async () => {
    connection.current?.controller.abort();
    const session: BrainConnection = {
      generation: ++generation.current,
      controller: new AbortController(),
      baseUrl: apiBaseUrl.trim().replace(/\/+$/u, ""),
      token,
      ready: false,
    };
    connection.current = session;
    setRunningTest(false);
    setConnectionStatus("łączenie");
    setMessage("Pobieram rzeczywisty stan runtime’u, neurony, synapsy i ledger…");
    setStatus(null);
    setLedger(null);
    setNeurons([]);
    setSynapses([]);
    latestVisualState.current = EMPTY_VISUAL_STATE;
    setVisualState(EMPTY_VISUAL_STATE);
    setCounts({});
    setLastEvent(null);
    setSelection(null);

    try {
      const target = new URL(session.baseUrl || "/", window.location.origin);
      if (
        target.username ||
        target.password ||
        target.search ||
        target.hash ||
        !["http:", "https:"].includes(target.protocol) ||
        (target.origin !== window.location.origin &&
          target.protocol !== "https:" &&
          !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname))
      )
        throw new Error(
          "Podaj adres HTTPS Brain API, lokalny adres loopback albo ścieżkę /brain-api. Adres nie może zawierać tokenu ani parametrów.",
        );
      const init = { signal: session.controller.signal };
      const [brainStatus, neuronData, synapseData, ledgerData, eventData] = await Promise.all([
        apiJson<BrainStatus>(session.baseUrl, session.token, "/api/v1/brain/status", init),
        apiJson<NeuronsResponse>(session.baseUrl, session.token, "/api/v1/brain/neurons", init),
        apiJson<SynapsesResponse>(session.baseUrl, session.token, "/api/v1/brain/synapses", init),
        apiJson<LedgerStatus>(session.baseUrl, session.token, "/api/v1/brain/ledger/verify", init),
        apiJson<EventsResponse>(
          session.baseUrl,
          session.token,
          "/api/v1/brain/events?afterSequence=0",
          init,
        ),
      ]);
      if (!isCurrent(session)) return;
      const orderedEvents = [...eventData.events].sort(
        (left, right) => left.sequence - right.sequence,
      );
      setStatus(brainStatus);
      setLedger(ledgerData);
      setNeurons(neuronData.neurons);
      setSynapses(synapseData.synapses);
      latestVisualState.current = reduceEvents(orderedEvents);
      setVisualState(latestVisualState.current);
      setCounts(eventCounts(orderedEvents));
      setLastEvent(orderedEvents.at(-1) ?? null);
      setSelection(null);
      setMessage("Pobrano stan runtime’u. Otwieram strumień zdarzeń…");
      const afterSequence = orderedEvents.at(-1)?.sequence ?? 0;
      void startStream(session, afterSequence, brainStatus.brainId);
    } catch (error: unknown) {
      if (!isCurrent(session)) return;
      session.controller.abort();
      connection.current = null;
      setConnectionStatus("błąd");
      setMessage(error instanceof Error ? error.message : "Nie udało się połączyć z Brain API.");
    }
  }, [apiBaseUrl, isCurrent, startStream, token]);

  const runBrainTest = useCallback(async () => {
    const session = connection.current;
    if (!session?.ready || !isCurrent(session)) return;
    const seed = neurons.find((neuron) => neuron.enabled);
    if (seed === undefined) {
      setMessage("Brak aktywnego neuronu startowego do testu.");
      return;
    }

    setRunningTest(true);
    try {
      await apiJson<unknown>(session.baseUrl, session.token, "/api/v1/brain/activate", {
        method: "POST",
        signal: session.controller.signal,
        body: JSON.stringify({
          seedNeuronIds: [seed.id],
          initialStrength: 1,
          maksymalnaLiczbaSkokow: 8,
          minimalnaSila: 0.01,
          limitZdarzen: 500,
          limitCzasuMs: 5000,
          trybDeterministyczny: true,
        }),
      });
      if (!isCurrent(session)) return;
      const init = { signal: session.controller.signal };
      const [brainStatus, neuronData, synapseData, ledgerData] = await Promise.all([
        apiJson<BrainStatus>(session.baseUrl, session.token, "/api/v1/brain/status", init),
        apiJson<NeuronsResponse>(session.baseUrl, session.token, "/api/v1/brain/neurons", init),
        apiJson<SynapsesResponse>(session.baseUrl, session.token, "/api/v1/brain/synapses", init),
        apiJson<LedgerStatus>(session.baseUrl, session.token, "/api/v1/brain/ledger/verify", init),
      ]);
      if (!isCurrent(session)) return;
      setStatus(brainStatus);
      setNeurons(neuronData.neurons);
      setSynapses(synapseData.synapses);
      setLedger(ledgerData);
      setMessage(
        "Test mózgu wykonany na neuronie „" +
          seed.id +
          "”. Zdarzenia i sekwencja poniżej pochodzą ze strumienia runtime’u.",
      );
    } catch (error: unknown) {
      if (!isCurrent(session)) return;
      setMessage(error instanceof Error ? error.message : "Test mózgu nie powiódł się.");
    } finally {
      if (isCurrent(session)) setRunningTest(false);
    }
  }, [isCurrent, neurons]);

  useEffect(() => {
    setMounted(true);
    return () => {
      generation.current++;
      connection.current?.controller.abort();
      connection.current = null;
    };
  }, []);

  const topCounts = Object.entries(counts)
    .sort((left, right) => right[1] - left[1])
    .slice(0, 6);

  return (
    <main className="workspace living-brain-workspace">
      <OsaHiveHeader
        view="brain"
        connectionStatus={connectionStatus}
        {...(brainHref === undefined ? {} : { brainHref })}
        {...(bridgeHref === undefined ? {} : { bridgeHref })}
        {...(consoleHref === undefined ? {} : { consoleHref })}
      />

      <section className="connection-panel panel">
        <label>
          Adres Brain API
          <input
            value={apiBaseUrl}
            onChange={(event) => {
              if (connection.current) disconnect();
              setApiBaseUrl(event.target.value);
            }}
            spellCheck={false}
          />
        </label>
        <label>
          Token operatora
          <input
            type="password"
            value={token}
            onChange={(event) => {
              if (connection.current) disconnect();
              setToken(event.target.value);
            }}
            autoComplete="off"
          />
        </label>
        <button
          className="accent"
          disabled={connectionStatus === "łączenie" || token.length === 0}
          onClick={() => void connect()}
        >
          Połącz
        </button>
        <button
          className="secondary"
          disabled={connectionStatus === "rozłączono"}
          onClick={disconnect}
        >
          Rozłącz
        </button>
        <button
          disabled={connectionStatus !== "połączono" || runningTest}
          onClick={() => void runBrainTest()}
        >
          {runningTest ? "Uruchamiam…" : "Uruchom test mózgu"}
        </button>
      </section>

      <section className="brain-stage panel">
        <div className="stage-heading">
          <div>
            <p className="eyebrow">Model przestrzenny</p>
            <h2>Żywy mózg agentów</h2>
          </div>
          <div className="metrics" data-testid="brain-snapshot">
            <span>regiony {status?.regions ?? 0}</span>
            <span>neurony {neurons.length}</span>
            <span>synapsy {mergedSynapses.length}</span>
            <span data-testid="brain-sequence">sekwencja {visualState.lastSequence}</span>
          </div>
        </div>
        <div
          className="canvas-shell"
          data-testid="brain-canvas"
          data-neurons={neurons.length}
          data-synapses={mergedSynapses.length}
          data-neuron-effects={Object.keys(visualState.neuronEffects).length}
          data-synapse-effects={Object.keys(visualState.synapseEffects).length}
          data-impulses={Object.keys(visualState.impulses).length}
        >
          {mounted && (
            <BrainModel
              neurons={neurons}
              synapses={synapses}
              visualState={visualState}
              onSelect={setSelection}
            />
          )}
          {neurons.length === 0 ? (
            <div className="empty-state">
              <strong>Model czeka na stan runtime’u</strong>
              <span>Połącz Brain API. Interfejs nie generuje fikcyjnych neuronów ani eventów.</span>
            </div>
          ) : null}
        </div>
      </section>

      <aside className="inspector panel">
        <p className="eyebrow">Inspektor</p>
        <h2>
          {selectedNeuron?.id ??
            selectedSynapse?.id ??
            status?.brainId ??
            "Wybierz neuron lub synapsę"}
        </h2>

        {selectedNeuron !== undefined ? (
          <dl>
            <div>
              <dt>typ</dt>
              <dd>neuron</dd>
            </div>
            <div>
              <dt>region</dt>
              <dd>{selectedNeuron.regionId}</dd>
            </div>
            <div>
              <dt>aktywacja</dt>
              <dd>{selectedNeuron.activationLevel.toFixed(3)}</dd>
            </div>
            <div>
              <dt>próg</dt>
              <dd>{selectedNeuron.threshold.toFixed(3)}</dd>
            </div>
            <div>
              <dt>salience</dt>
              <dd>{selectedNeuron.salience.toFixed(3)}</dd>
            </div>
            <div>
              <dt>confidence</dt>
              <dd>{selectedNeuron.confidence.toFixed(3)}</dd>
            </div>
            <div>
              <dt>odpalenia</dt>
              <dd>{selectedNeuron.firingCount ?? 0}</dd>
            </div>
          </dl>
        ) : selectedSynapse !== undefined ? (
          <dl>
            <div>
              <dt>typ</dt>
              <dd>synapsa {selectedSynapse.mode.toLowerCase()}</dd>
            </div>
            <div>
              <dt>źródło</dt>
              <dd>{selectedSynapse.sourceNeuronId}</dd>
            </div>
            <div>
              <dt>cel</dt>
              <dd>{selectedSynapse.targetNeuronId}</dd>
            </div>
            <div>
              <dt>waga</dt>
              <dd>{selectedSynapse.weight.toFixed(3)}</dd>
            </div>
            <div>
              <dt>confidence</dt>
              <dd>{selectedSynapse.confidence.toFixed(3)}</dd>
            </div>
            <div>
              <dt>aktywacje</dt>
              <dd>{selectedSynapse.activationCount ?? 0}</dd>
            </div>
          </dl>
        ) : (
          <>
            <p>
              Stan runtime’u jest projekcją danych z Brain API. Kliknij element modelu, aby zobaczyć
              szczegóły.
            </p>
            <dl>
              <div>
                <dt>brainId</dt>
                <dd>{status?.brainId ?? "UNKNOWN"}</dd>
              </div>
              <div>
                <dt>status</dt>
                <dd>{status?.status ?? "UNKNOWN"}</dd>
              </div>
              <div>
                <dt>ledger</dt>
                <dd>
                  {ledger?.valid === true
                    ? "Ledger poprawny"
                    : ledger === null
                      ? "UNKNOWN"
                      : "BŁĄD"}
                </dd>
              </div>
              <div>
                <dt>ostatni event</dt>
                <dd data-testid="brain-last-event" data-event-id={lastEvent?.eventId ?? ""}>
                  {lastEvent?.eventType ?? "brak"}
                </dd>
              </div>
            </dl>
          </>
        )}
      </aside>

      <footer className="event-bar panel">
        <div>
          <p className="eyebrow">Stan runtime’u</p>
          <strong data-testid="brain-message" role="status">
            {message}
          </strong>
        </div>
        <div className="event-counts">
          <span>{ledger?.valid === true ? "Ledger poprawny" : "Ledger UNKNOWN / BŁĄD"}</span>
          {topCounts.map(([eventType, count]) => (
            <span key={eventType}>
              {eventType} {count}
            </span>
          ))}
        </div>
      </footer>
    </main>
  );
}
