import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { GhostLab } from "@/components/ghost/GhostLab";
import { LangSwitch } from "@/components/neurosa/LangSwitch";
import { Btn, fieldClass, Panel } from "@/components/neurosa/ui";
import { brainApiReader, bridgeReader } from "@/lib/ghost-reader";
import { useLang } from "@/lib/i18n";

const LOCAL = import.meta.env["VITE_N3"] === "1";

/** Ghost UI agenta OSA: Demo, odczyt pamięci i symulacja. Żadna ścieżka nie zapisuje. */
export function GhostTab() {
  const lang = useLang();
  const pl = lang === "pl";
  const [draft, setDraft] = useState("");
  const [token, setToken] = useState("");
  const reader = useMemo(() => (LOCAL ? bridgeReader() : brainApiReader(token)), [token]);

  return (
    <div className="grid min-w-0 gap-4" lang={lang}>
      <Panel className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        {LOCAL ? (
          <p className="min-w-0 flex-1 basis-60">
            {pl
              ? "Odczyt wymaga sesji PAIR. Połączysz ją w zakładce Pamięć. "
              : "Reading needs a PAIR session. Connect it in the Memory tab. "}
            <Link to="/konsola" search={{ tab: "pamiec" }} className="text-primary underline">
              {pl ? "Otwórz Pamięć" : "Open Memory"}
            </Link>
          </p>
        ) : (
          <form
            className="flex min-w-0 flex-1 basis-60 flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setToken(draft.trim());
              setDraft("");
            }}
          >
            <input
              className={fieldClass + " flex-1 basis-52"}
              type="password"
              autoComplete="off"
              aria-label={pl ? "Token odczytu Brain API" : "Brain API read token"}
              placeholder={
                pl
                  ? "Token odczytu jednego projektu (tylko ta karta)"
                  : "Read token of one project (this tab only)"
              }
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <Btn type="submit" disabled={!draft.trim()}>
              {pl ? "Połącz odczyt" : "Connect reading"}
            </Btn>
            {token && (
              <Btn variant="outline" onClick={() => setToken("")}>
                {pl ? "Rozłącz" : "Disconnect"}
              </Btn>
            )}
          </form>
        )}
        <LangSwitch lang={lang} />
      </Panel>
      <div className="-mx-4 sm:mx-0 sm:overflow-hidden sm:rounded-xl sm:border sm:border-border">
        <GhostLab lang={lang} reader={reader} />
      </div>
    </div>
  );
}
