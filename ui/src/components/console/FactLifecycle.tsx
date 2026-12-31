import { useCallback, useEffect, useRef, useState } from "react";
import { Btn, fieldClass } from "@/components/neurosa/ui";
import { downloadText } from "@/lib/download";
import { stopPending } from "./actions";

type Request = <T>(op: string, data?: object) => Promise<T>;
type Entry = {
  title: string;
  documentId: string;
  documentRevision: number;
  sourceCurrent: boolean;
  subjectId: string | null;
  factId: string | null;
  status: string;
  revision: number;
  reason: string;
  eligibility: string;
  supersededBy: string | null;
  predecessors: string[];
  included: boolean | null;
  history: {
    id: string;
    at: string;
    event: string;
    actor: string;
    reason: string;
    scope: string | null;
    revision: number;
  }[];
};
type Report = {
  projectId: string;
  brainId: string;
  scope: string;
  mode: string;
  query: string;
  limit: number;
  offset: number;
  total: number;
  ledgerHead: string;
  records: Entry[];
  recent: {
    id: string;
    at: string;
    type: string;
    data: Record<string, string | number | boolean | null>;
  }[];
};
const initial = { mode: "ACTIONABLE", scope: "FOLLOW_UP", query: "", limit: 10, status: "" };
const statuses: Record<string, string> = {
  UNKNOWN: "Nieustalony",
  OPEN: "Otwarty",
  CLOSED: "Zamknięty",
  EXCLUDED: "Wykluczony",
  SUPERSEDED: "Zastąpiony",
};
const scopes: Record<string, string> = {
  FOLLOW_UP: "Ponowny kontakt",
  EMAIL: "E-mail",
  CALL: "Telefon",
  TASK_CREATION: "Utworzenie zadania",
  OUTREACH: "Wszystkie formy kontaktu",
  ALL_ACTIONS: "Wszystkie działania",
};
const reasons: Record<string, string> = {
  ELIGIBLE: "Aktualne źródło i otwarty fakt",
  SUBJECT_EXCLUDED: "Wykluczenie podmiotu obejmuje ten zakres",
  UNREGISTERED: "Obserwacja czeka na przypisanie do podmiotu",
  ARCHIVED: "Źródło jest w archiwum",
  SOURCE_CHANGED: "Źródło ma inną rewizję",
  RETURNED: "Zwrócono w odpowiedzi",
  OUTSIDE_RESULT: "Poza wynikiem zapytania przy tym limicie i budżecie",
  ...statuses,
};
const operations: Record<string, string> = {
  register: "Przypisz do podmiotu",
  open: "Otwórz fakt",
  close: "Zamknij fakt",
  reopen: "Wznów fakt",
  exclude: "Wyklucz fakt trwale",
  supersede: "Wskaż następcę",
  "exclude-subject": "Wyklucz podmiot w tym zakresie",
};
const eventNames: Record<string, string> = {
  FACT_REGISTERED: "Rejestracja",
  FACT_OPENED: "Otwarcie",
  FACT_CLOSED: "Zamknięcie",
  FACT_REOPENED: "Wznowienie",
  FACT_EXCLUDED: "Wykluczenie faktu",
  SUBJECT_EXCLUDED: "Wykluczenie podmiotu",
  FACT_SUPERSEDED: "Zastąpienie",
  FACT_ACTION_APPROVED: "Zgoda na akcję",
  FACT_ACTION_RELEASED: "Przekazanie do wykonania",
  FACT_RECALL_TRACED: "Ślad odczytu",
};
const time = (value: string) => new Date(value).toLocaleString("pl-PL");
const labelClass = "grid min-w-0 gap-1 text-sm";
function choices(fact: Entry) {
  if (!fact.factId) return fact.sourceCurrent ? ["register"] : [];
  const allowed: Record<string, string[]> = {
    UNKNOWN: ["open", "close", "exclude"],
    OPEN: ["close", "exclude", "supersede"],
    CLOSED: ["reopen", "exclude", "supersede"],
  };
  return [
    ...(allowed[fact.status] ?? []),
    ...(fact.reason === "SUBJECT_EXCLUDED" ? [] : ["exclude-subject"]),
  ];
}
function errorText(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  return (
    (
      {
        "409": "Stan zmienił się lub decyzja jest niedozwolona. Odczytaj aktualną rewizję.",
        "423": "Projekt jest zatrzymany.",
        "401": "Sesja operatora wygasła. Połącz ponownie.",
        "403": "Brak uprawnienia do tej operacji.",
        "400": "Sprawdź dane formularza.",
      } as Record<string, string>
    )[code] ?? "Brak potwierdzenia Brain API. Odśwież dane projektu."
  );
}
type Write = <T>(op: string, body: object) => Promise<T | undefined>;
function FactControls({
  fact,
  report,
  disabled,
  write,
}: {
  fact: Entry;
  report: Report;
  disabled: boolean;
  write: Write;
}) {
  const options = choices(fact);
  const [op, setOp] = useState(options[0] ?? ""),
    [reason, setReason] = useState(""),
    [value, setValue] = useState("");
  const [principal, setPrincipal] = useState(
    report.scope === "TASK_CREATION" ? "task-worker-local" : "",
  );
  const [target, setTarget] = useState(""),
    [content, setContent] = useState(""),
    [actionReason, setActionReason] = useState("");
  const [approval, setApproval] = useState<{
    id: string;
    action: object;
    principal: string;
  } | null>(null);
  const stableActionId = useRef<string | null>(null);
  const [task, setTask] = useState("");
  async function apply() {
    const common = { reason: reason.trim(), operation: op };
    let cmd: object;
    if (op === "register")
      cmd = {
        ...common,
        subjectId: value.trim(),
        documentId: fact.documentId,
        documentRevision: fact.documentRevision,
      };
    else
      cmd = {
        ...common,
        factId: fact.factId,
        expectedRevision: fact.revision,
        ...(op === "supersede" ? { successorId: value.trim() } : {}),
        ...(op === "exclude-subject" ? { scope: report.scope } : {}),
      };
    if (await write("fact-decisions", cmd)) {
      setReason("");
      setValue("");
    }
  }
  async function approve() {
    const action = {
      actionId: (stableActionId.current ??= crypto.randomUUID()),
      factId: fact.factId,
      subjectId: fact.subjectId,
      factRevision: fact.revision,
      scope: report.scope,
      target: target.trim(),
      content,
    };
    const receipt = await write<{ authorizationId: string }>("action-approvals", {
      principalId: principal.trim(),
      reason: actionReason.trim(),
      action,
    });
    if (receipt) setApproval({ id: receipt.authorizationId, action, principal: principal.trim() });
  }
  return (
    <div className="grid gap-4">
      {options.length > 0 && (
        <fieldset className="grid gap-2 rounded-md border border-border p-3" disabled={disabled}>
          <legend className="px-1 font-semibold">Decyzja operatora</legend>
          <label className={labelClass}>
            Zmiana stanu
            <select
              className={fieldClass}
              value={op}
              onChange={(e) => {
                setOp(e.target.value);
                setValue("");
              }}
            >
              {options.map((k) => (
                <option key={k} value={k}>
                  {operations[k]}
                </option>
              ))}
            </select>
          </label>
          {(op === "register" || op === "supersede") && (
            <label className={labelClass}>
              {op === "register" ? "Identyfikator podmiotu" : "Identyfikator faktu następcy"}
              <input
                className={fieldClass}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                maxLength={200}
              />
            </label>
          )}
          <label className={labelClass}>
            Powód decyzji
            <input
              className={fieldClass}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
            />
          </label>
          {op === "exclude-subject" && (
            <p>
              Trwałe wykluczenie podmiotu {fact.subjectId} w zakresie „{scopes[report.scope]}”.
            </p>
          )}
          <Btn
            variant="outline"
            className="justify-self-start"
            disabled={!reason.trim() || (["register", "supersede"].includes(op) && !value.trim())}
            onClick={() => void apply()}
          >
            Potwierdź decyzję
          </Btn>
        </fieldset>
      )}
      {fact.factId && report.query && (
        <Btn
          variant="outline"
          disabled={disabled}
          onClick={() =>
            void write("fact-trace", {
              traceFactId: fact.factId,
              scope: report.scope,
              query: report.query,
              mode: report.mode,
              limit: report.limit,
            })
          }
        >
          Wykonaj odczyt i zapisz ślad
        </Btn>
      )}
      {fact.factId &&
        fact.eligibility === "ELIGIBLE" &&
        ["FOLLOW_UP", "EMAIL", "CALL", "TASK_CREATION"].includes(report.scope) && (
          <details className="rounded-md border border-border p-3">
            <summary className="cursor-pointer font-semibold">Jednorazowa zgoda na akcję</summary>
            <fieldset
              disabled={disabled || !!approval}
              onChange={() => {
                stableActionId.current = null;
              }}
              className="mt-3 grid gap-2"
            >
              <label className={labelClass}>
                Wykonawca
                <input
                  className={fieldClass}
                  value={principal}
                  onChange={(e) => setPrincipal(e.target.value)}
                  maxLength={200}
                />
              </label>
              <label className={labelClass}>
                Odbiorca lub cel
                <input
                  className={fieldClass}
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  maxLength={500}
                />
              </label>
              <label className={labelClass}>
                Treść akcji
                <textarea
                  className={fieldClass}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  maxLength={16000}
                />
              </label>
              <label className={labelClass}>
                Uzasadnienie zgody
                <input
                  className={fieldClass}
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  maxLength={500}
                />
              </label>
              <Btn
                disabled={
                  !principal.trim() || !target.trim() || !content.trim() || !actionReason.trim()
                }
                onClick={() => void approve()}
              >
                Zatwierdź akcję na 5 minut
              </Btn>
            </fieldset>
            {approval && (
              <p className="mt-2 break-all">
                Identyfikator zgody: <code>{approval.id}</code>
              </p>
            )}
            {approval &&
              approval.principal === "task-worker-local" &&
              report.scope === "TASK_CREATION" && (
                <Btn
                  className="mt-2"
                  disabled={disabled || !!task}
                  onClick={async () => {
                    const r = await write<{ taskDocumentId: string }>("action-task", {
                      authorizationId: approval.id,
                      action: approval.action,
                    });
                    if (r) setTask(r.taskDocumentId);
                  }}
                >
                  Utwórz zatwierdzone zadanie
                </Btn>
              )}
            {task && <p className="mt-2 break-all">Utworzono zadanie SQLite · {task}</p>}
          </details>
        )}
    </div>
  );
}

export function FactLifecycle({ request, halted }: { request: Request; halted: boolean }) {
  const [fields, setFields] = useState(initial),
    [applied, setApplied] = useState(initial),
    [offset, setOffset] = useState(0);
  const [report, setReport] = useState<Report | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(""),
    [loading, setLoading] = useState(false);
  const seq = useRef(0),
    locked = useRef(false);
  const refresh = useCallback(async () => {
    const order = ++seq.current;
    setLoading(true);
    try {
      const current = await request<Report>("fact-review", {
        ...applied,
        status: applied.status || undefined,
        offset,
      });
      if (order === seq.current) setReport(current);
    } catch (e) {
      if (order === seq.current) {
        setReport(null);
        setMessage(errorText(e));
      }
    } finally {
      if (order === seq.current) setLoading(false);
    }
  }, [request, applied, offset]);
  useEffect(() => {
    void refresh();
    return () => {
      seq.current++;
    };
  }, [refresh]);
  const write: Write = async <T,>(op: string, body: object) => {
    if (locked.current || halted || stopPending()) {
      setMessage("Operacja wstrzymana.");
      return;
    }
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await request<T>(op, { ...body, confirm: true });
      setMessage("Potwierdzono w Brain API.");
      return result;
    } catch (e) {
      setMessage(errorText(e));
      return undefined;
    } finally {
      await refresh();
      locked.current = false;
      setBusy(false);
    }
  };
  return (
    <section
      id="cykl-faktow"
      aria-label="Cykl życia faktów"
      className="my-3 grid gap-4 border-y border-border py-5"
    >
      <h3 className="font-display text-lg font-semibold">Cykl życia faktów</h3>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          setOffset(0);
          setSelected("");
          setMessage("");
          setApplied({ ...fields });
        }}
      >
        <label className={labelClass}>
          Zapytanie agenta
          <input
            className={fieldClass}
            maxLength={1000}
            value={fields.query}
            onChange={(e) => setFields({ ...fields, query: e.target.value })}
          />
        </label>
        <label className={labelClass}>
          Tryb odczytu
          <select
            className={fieldClass}
            value={fields.mode}
            onChange={(e) => setFields({ ...fields, mode: e.target.value })}
          >
            {["ACTIONABLE", "CURRENT", "HISTORY"].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          Zakres działania
          <select
            className={fieldClass}
            value={fields.scope}
            onChange={(e) => setFields({ ...fields, scope: e.target.value })}
          >
            {Object.entries(scopes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          Stan faktu
          <select
            className={fieldClass}
            value={fields.status}
            onChange={(e) => setFields({ ...fields, status: e.target.value })}
          >
            <option value="">Wszystkie stany</option>
            {Object.entries(statuses).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          Limit wyników agenta
          <input
            className={fieldClass}
            type="number"
            min={1}
            max={100}
            required
            value={fields.limit || ""}
            onChange={(e) => setFields({ ...fields, limit: Number(e.target.value) })}
          />
        </label>
        <Btn type="submit" className="self-end" disabled={busy || loading}>
          Sprawdź odczyt
        </Btn>
      </form>
      {message && <p role="status">{message}</p>}
      {loading && <p role="status">Odczyt projektu…</p>}
      {report && (
        <>
          <p className="text-muted-foreground">
            {report.total} rekordów · {report.mode} · {scopes[report.scope]}
            {report.query && " · „" + report.query + "”"}
          </p>
          {report.records.map((r) => {
            const key = r.documentId + "@" + r.documentRevision;
            return (
              <article key={key} className="grid min-w-0 gap-3 rounded-lg border border-border p-3">
                <button
                  type="button"
                  className="grid min-w-0 gap-1 text-left [overflow-wrap:anywhere]"
                  aria-expanded={selected === key}
                  onClick={() => setSelected(selected === key ? "" : key)}
                >
                  <strong className="break-words">{r.title}</strong>
                  <span>
                    {statuses[r.status]} · {r.status} · źródło r{r.documentRevision}
                  </span>
                  {r.included !== null && (
                    <span>{r.included ? "W wyniku zapytania" : "Pominięto w odczycie"}</span>
                  )}
                </button>
                {selected === key && (
                  <>
                    <p>Ocena działania · {reasons[r.reason] ?? r.reason}</p>
                    {r.included === false &&
                      (report.mode === "HISTORY" || r.eligibility === "ELIGIBLE") && (
                        <p>{reasons["OUTSIDE_RESULT"]}</p>
                      )}
                    <p className="break-all font-mono text-xs">
                      Dokument {r.documentId} · fakt {r.factId ?? "nieprzypisany"}
                      {r.subjectId && " · podmiot " + r.subjectId}
                    </p>
                    {r.supersededBy && (
                      <p className="break-all">Zastąpiony przez {r.supersededBy}</p>
                    )}
                    {r.predecessors.length > 0 && (
                      <p className="break-all">Zastępuje {r.predecessors.join(", ")}</p>
                    )}
                    <h4 className="font-semibold">Historia decyzji</h4>
                    {r.history.length ? (
                      <ol className="grid gap-2 border-l border-border pl-3">
                        {r.history.map((h) => (
                          <li key={h.id}>
                            <strong>{eventNames[h.event] ?? h.event}</strong> · {h.actor} ·{" "}
                            {time(h.at)}
                            <p>
                              {h.reason}
                              {h.scope && " · " + scopes[h.scope]}
                            </p>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p>Brak zapisanej decyzji.</p>
                    )}
                    <FactControls
                      key={[key, r.revision, report.scope, r.reason].join("/")}
                      fact={r}
                      report={report}
                      disabled={busy || loading || halted}
                      write={write}
                    />
                  </>
                )}
              </article>
            );
          })}
          {(offset > 0 || offset + report.records.length < report.total) && (
            <div className="flex flex-wrap gap-2">
              <Btn
                variant="outline"
                disabled={loading || offset === 0}
                onClick={() => setOffset(Math.max(0, offset - 25))}
              >
                Poprzednie
              </Btn>
              <Btn
                variant="outline"
                disabled={loading || offset + 25 >= report.total}
                onClick={() => setOffset(offset + 25)}
              >
                Następne
              </Btn>
            </div>
          )}
          <details>
            <summary className="cursor-pointer font-semibold">
              Proof Center · ostatnie ślady ({report.recent.length})
            </summary>
            <ul className="mt-2 grid gap-2">
              {report.recent.map((e) => (
                <li key={e.id} className="rounded-md border border-border p-2">
                  <strong>{eventNames[e.type]}</strong> · {time(e.at)}
                  <p className="break-all">
                    {e.data["actor"] ?? e.data["principalId"]} ·{" "}
                    {e.data["query"] ?? e.data["actionId"]} ·{" "}
                    {e.data["focusedFactId"] ?? e.data["factId"]}
                  </p>
                  {e.type === "FACT_RECALL_TRACED" && (
                    <p>
                      {e.data["included"] ? "Zwrócono" : "Pominięto"} ·{" "}
                      {reasons[String(e.data["reason"])] ?? e.data["reason"]}
                    </p>
                  )}
                  <code className="break-all text-xs">{e.id}</code>
                </li>
              ))}
            </ul>
            <Btn
              variant="outline"
              className="mt-3"
              onClick={() =>
                downloadText(
                  JSON.stringify(report, null, 2),
                  "neurosa-fact-review.json",
                  "application/json",
                )
              }
            >
              Eksportuj widoczny raport JSON
            </Btn>
          </details>
        </>
      )}
    </section>
  );
}
