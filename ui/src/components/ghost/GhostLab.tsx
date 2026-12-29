import {
  mountGhostLab,
  mountGhostWorkspace,
  type GhostReader,
  type GhostWorkspace,
} from "@neurosa/ghost-ui";
import { useEffect, useRef } from "react";

import type { Lang } from "@/lib/i18n";

/** Ghost Memory Lab. Bez `reader` działa wyłącznie na danych syntetycznych. */
export function GhostLab({ lang, reader }: { lang: Lang; reader?: GhostReader }) {
  const host = useRef<HTMLDivElement>(null);
  const lab = useRef<Pick<GhostWorkspace, "setLang" | "destroy"> | null>(null);
  const initialLang = useRef(lang);
  initialLang.current = lang;

  useEffect(() => {
    if (!host.current) return;
    const options = { lang: initialLang.current };
    const mounted = reader
      ? mountGhostWorkspace(host.current, { ...options, reader })
      : mountGhostLab(host.current, options);
    lab.current = mounted;
    return () => mounted.destroy();
  }, [reader]);
  useEffect(() => lab.current?.setLang(lang), [lang]);

  return <div ref={host} data-testid="ghost-lab" />;
}
