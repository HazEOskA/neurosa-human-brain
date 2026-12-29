import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Github, Menu, X } from "lucide-react";
import { useContext, useState } from "react";

import { LangContext, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { LangSwitch } from "./LangSwitch";
import { Logo } from "./Logo";

const GITHUB_URL = "https://github.com/search?q=Neurosa+human+brain&type=repositories";

const LINKS = [
  { href: "/mozg", label: "Mózg 3D" },
  { href: "/#ghost-lab", label: "Ghost Lab" },
  { href: "/#memory-bridge", label: "Memory Bridge" },
  { href: "#jak-dziala", label: "Jak działa" },
  { href: "#integracje", label: "Integracje" },
  { href: "#szybki-start", label: "Szybki start" },
];

export function SiteNav() {
  const t = useT();
  const lang = useContext(LangContext);
  const [open, setOpen] = useState(false);
  const linkClass = "text-sm text-muted-foreground transition-colors hover:text-primary";

  const documentation = (
    <Link
      to="/konsola"
      search={{ tab: "export" }}
      className={linkClass}
      onClick={() => setOpen(false)}
    >
      {t("Dokumentacja")} <ArrowUpRight className="inline size-3.5" aria-hidden />
    </Link>
  );

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur-md">
      <div className="mx-auto flex h-[68px] max-w-6xl items-center gap-3 px-4 sm:px-6">
        <Link to="/" aria-label={t("NeurOSA — strona główna")} className="shrink-0">
          <Logo />
        </Link>
        <nav
          className="ml-5 hidden flex-1 items-center justify-center gap-4 lg:flex"
          aria-label={t("Główna")}
        >
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} className={linkClass}>
              {t(l.label)}
            </a>
          ))}
          {documentation}
        </nav>
        {lang ? <LangSwitch lang={lang} className="ml-auto" /> : null}
        <a
          href={GITHUB_URL}
          target="_blank"
          rel="noreferrer"
          className={cn(
            "inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-input bg-card/30 px-3 text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:px-4",
            !lang && "ml-auto",
          )}
          aria-label="GitHub — Neurosa human brain"
        >
          <Github className="size-5" aria-hidden />
          <span className={cn(lang && "max-sm:sr-only")}>GitHub</span>
          <ArrowUpRight className="size-4" aria-hidden />
        </a>
        <button
          type="button"
          className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground transition-colors hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
          aria-label={open ? t("Zamknij menu") : t("Otwórz menu")}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X className="size-6" /> : <Menu className="size-6" />}
        </button>
      </div>
      {open ? (
        <nav
          className="grid gap-5 border-t border-border bg-background px-4 py-6 lg:hidden"
          aria-label={t("Mobilna")}
        >
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} className={linkClass} onClick={() => setOpen(false)}>
              {t(l.label)}
            </a>
          ))}
          {documentation}
        </nav>
      ) : null}
    </header>
  );
}
