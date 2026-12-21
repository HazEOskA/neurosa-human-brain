import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LivingBrainWorkspace } from "../../../apps/brain-web/components/living-brain-workspace";

// Component regressions only: the separate browser E2E uses the real renderer,
// real Brain API and SQLite. These controlled responses exercise cancellation.
vi.mock("@react-three/fiber", () => ({ Canvas: () => <div data-testid="mock-canvas" /> }));
vi.mock("@react-three/drei", () => ({ Line: () => null, OrbitControls: () => null }));

const token = "synthetic-operator-token-for-component-test";
const neuron = {
  id: "Start",
  regionId: "Pamiec",
  enabled: true,
  activationLevel: 0,
  threshold: 0.5,
  salience: 1,
  confidence: 1,
};
const event = {
  eventId: "event-real-shape-1",
  sequence: 1,
  eventType: "NEURON_FIRED",
  activationId: "test-1",
  timestamp: "2026-12-19T10:00:00Z",
  payload: { neuronId: "Start" },
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function api(
  options: {
    statusResponse?: (number: number) => Response | Promise<Response>;
    streamResponse?: () => Response | Promise<Response>;
    activateResponse?: () => Response | Promise<Response>;
  } = {},
) {
  let statusCount = 0;
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    expect(new Headers(init?.headers).get("authorization")).toMatch(/^Bearer /);
    expect(url.href).not.toContain(token);
    if (url.pathname.endsWith("/events/stream")) {
      if (options.streamResponse) return options.streamResponse();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          streams.push(controller);
        },
      });
      return new Response(body, {
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      });
    }
    if (url.pathname.endsWith("/status")) {
      statusCount++;
      if (options.statusResponse) return options.statusResponse(statusCount);
      return json({
        status: "OK",
        brainId: "OsaBrain",
        version: "test",
        regions: 1,
        neurons: 1,
        synapses: 0,
        ledgerValid: true,
        sourceHash: "fixture",
      });
    }
    if (url.pathname.endsWith("/neurons")) return json({ neurons: [neuron] });
    if (url.pathname.endsWith("/synapses")) return json({ synapses: [] });
    if (url.pathname.endsWith("/ledger/verify")) return json({ valid: true, errors: [] });
    if (url.pathname.endsWith("/events")) return json({ events: [] });
    if (url.pathname.endsWith("/activate"))
      return options.activateResponse?.() ?? json({ status: "OK" });
    throw new Error("Unexpected endpoint: " + url.pathname);
  });
  vi.stubGlobal("fetch", fetcher);
  return { fetcher, streams };
}

function connect() {
  fireEvent.change(screen.getByLabelText("Token operatora"), { target: { value: token } });
  fireEvent.click(screen.getByRole("button", { name: "Połącz" }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("LivingBrainWorkspace connection regressions (controlled component transport)", () => {
  it("preserves standalone defaults and accepts embedded navigation without saving the token", async () => {
    const { fetcher, streams } = api();
    const save = vi.spyOn(Storage.prototype, "setItem");
    render(
      <LivingBrainWorkspace
        brainHref="/mozg"
        bridgeHref="/#memory-bridge"
        consoleHref="/konsola"
      />,
    );
    expect(screen.getByLabelText("Adres Brain API")).toHaveValue("http://127.0.0.1:8644");
    expect(screen.getByRole("link", { name: "Mózg 3D" })).toHaveAttribute("href", "/mozg");
    expect(screen.getByRole("link", { name: "Konsola OSA" })).toHaveAttribute("href", "/konsola");
    connect();
    await waitFor(() =>
      expect(screen.getByTestId("brain-connection")).toHaveTextContent("połączono"),
    );
    expect(
      fetcher.mock.calls.every(
        ([, init]) => new Headers(init?.headers).get("authorization") === "Bearer " + token,
      ),
    ).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      streams[0]!.close();
    });
  });

  it("does not report connected until an actual SSE response opens", async () => {
    const response = deferred<Response>();
    api({ streamResponse: () => response.promise });
    render(<LivingBrainWorkspace defaultApiBaseUrl="/brain-api" />);
    connect();
    await waitFor(() =>
      expect(screen.getByTestId("brain-snapshot")).toHaveTextContent("neurony 1"),
    );
    expect(screen.getByTestId("brain-connection")).toHaveTextContent("łączenie");
    expect(screen.getByRole("button", { name: "Uruchom test mózgu" })).toBeDisabled();
    await act(async () =>
      response.resolve(
        new Response("<html>not an event stream</html>", {
          headers: { "content-type": "text/html" },
        }),
      ),
    );
    await waitFor(() => expect(screen.getByTestId("brain-connection")).toHaveTextContent("błąd"));
    expect(screen.getByRole("button", { name: "Uruchom test mózgu" })).toBeDisabled();
  });

  it("marks normal SSE EOF disconnected while retaining the last real projection", async () => {
    const { streams } = api();
    render(<LivingBrainWorkspace defaultApiBaseUrl="/brain-api" />);
    connect();
    await waitFor(() =>
      expect(screen.getByTestId("brain-connection")).toHaveTextContent("połączono"),
    );
    const frame = new TextEncoder().encode("data: " + JSON.stringify(event) + "\n\n");
    await act(async () => {
      streams[0]!.enqueue(frame);
      streams[0]!.enqueue(frame);
    });
    expect(screen.getByTestId("brain-sequence")).toHaveTextContent("sekwencja 1");
    expect(screen.getByTestId("brain-last-event")).toHaveAttribute("data-event-id", event.eventId);
    expect(screen.getByTestId("brain-canvas")).toHaveAttribute("data-neuron-effects", "1");
    expect(screen.getByText("NEURON_FIRED 1")).toBeInTheDocument();
    await act(async () => {
      streams[0]!.close();
    });
    await waitFor(() =>
      expect(screen.getByTestId("brain-connection")).toHaveTextContent("rozłączono"),
    );
    expect(screen.getByTestId("brain-sequence")).toHaveTextContent("sekwencja 1");
    expect(screen.getByTestId("brain-message")).toHaveTextContent("ostatni odczyt");
    expect(screen.getByRole("button", { name: "Uruchom test mózgu" })).toBeDisabled();
  });

  it("aborts initial requests and ignores a late snapshot after manual disconnect", async () => {
    const pending = deferred<Response>();
    const { fetcher } = api({ statusResponse: () => pending.promise });
    render(<LivingBrainWorkspace defaultApiBaseUrl="/brain-api" />);
    connect();
    fireEvent.click(screen.getByRole("button", { name: "Rozłącz" }));
    expect(fetcher.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);
    await act(async () => pending.resolve(json({ brainId: "stale", regions: 9 })));
    expect(screen.getByTestId("brain-connection")).toHaveTextContent("rozłączono");
    expect(screen.getByTestId("brain-snapshot")).toHaveTextContent("neurony 0");
    expect(fetcher.mock.calls.some(([url]) => String(url).includes("/events/stream"))).toBe(false);
  });

  it("keeps a replacement session when the old connection resolves afterwards", async () => {
    const pending = deferred<Response>();
    const { streams } = api({
      statusResponse: (number) =>
        number === 1 ? pending.promise : json({ brainId: "current", regions: 2, status: "OK" }),
    });
    render(<LivingBrainWorkspace defaultApiBaseUrl="/brain-api" />);
    connect();
    fireEvent.click(screen.getByRole("button", { name: "Rozłącz" }));
    fireEvent.click(screen.getByRole("button", { name: "Połącz" }));
    await waitFor(() =>
      expect(screen.getByTestId("brain-connection")).toHaveTextContent("połączono"),
    );
    await act(async () => pending.resolve(json({ brainId: "stale", regions: 9, status: "OK" })));
    expect(screen.getByTestId("brain-message")).toHaveTextContent("current");
    expect(screen.getByTestId("brain-snapshot")).toHaveTextContent("regiony 2");
    expect(streams).toHaveLength(1);
    await act(async () => {
      streams[0]!.close();
    });
  });

  it("does not accept a late activation result after the operator disconnects", async () => {
    const pending = deferred<Response>();
    const { fetcher, streams } = api({ activateResponse: () => pending.promise });
    render(<LivingBrainWorkspace defaultApiBaseUrl="/brain-api" />);
    connect();
    await waitFor(() =>
      expect(screen.getByTestId("brain-connection")).toHaveTextContent("połączono"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Uruchom test mózgu" }));
    fireEvent.click(screen.getByRole("button", { name: "Rozłącz" }));
    await act(async () => pending.resolve(json({ status: "OK" })));
    expect(screen.getByTestId("brain-connection")).toHaveTextContent("rozłączono");
    expect(screen.getByTestId("brain-message")).toHaveTextContent("Rozłączono");
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith("/status"))).toHaveLength(1);
    await act(async () => {
      streams[0]!.close();
    });
  });

  it.each([401, 403, 404])(
    "shows an explicit HTTP %i failure without displaying response bodies",
    async (status) => {
      api({ statusResponse: () => json({ token: "never-render-private-response" }, status) });
      render(<LivingBrainWorkspace defaultApiBaseUrl="/brain-api" />);
      connect();
      await waitFor(() => expect(screen.getByTestId("brain-connection")).toHaveTextContent("błąd"));
      expect(screen.getByTestId("brain-message")).toHaveTextContent(String(status));
      expect(screen.queryByText(/never-render-private-response/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Uruchom test mózgu" })).toBeDisabled();
    },
  );

  it("rejects query credentials before any request", async () => {
    const { fetcher } = api();
    render(<LivingBrainWorkspace defaultApiBaseUrl="https://brain.example/?token=do-not-send" />);
    connect();
    await waitFor(() => expect(screen.getByTestId("brain-connection")).toHaveTextContent("błąd"));
    expect(fetcher).not.toHaveBeenCalled();
  });
});
