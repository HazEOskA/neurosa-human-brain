import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowRight,
  ClipboardCopy,
  FileUp,
  Container,
  Database,
  FileText,
  Gem,
  HardDrive,
  Network,
  Plug,
  type LucideIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, type ReactNode } from "react";

import { GhostLab } from "@/components/ghost/GhostLab";
import { MemoryBridge } from "@/components/neurosa/MemoryBridge";
import { PairQr } from "@/components/neurosa/PairQr";
import { ParticleBrain } from "@/components/neurosa/ParticleBrain";
import { SessionDemo } from "@/components/neurosa/SessionDemo";
import { SiteNav } from "@/components/neurosa/SiteNav";
import { btnClass, CodeBlock } from "@/components/neurosa/ui";
import { LangContext, translate, useDocumentLang, useLang, useT } from "@/lib/i18n";
import { MCP_EXAMPLES } from "@/lib/neurosa";

const WEB = import.meta.env["VITE_N71_WEB"] === "1";
const DESCRIPTION =
  "NeurOSA zapamiętuje decyzje, dokumenty i wyniki pracy. Kolejny agent zaczyna tam, gdzie poprzedni skończył.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const STRIP: { icon: LucideIcon; label: string }[] = [
  { icon: Plug, label: "MCP" },
  { icon: HardDrive, label: "Google Drive" },
  { icon: Gem, label: "Obsidian" },
  { icon: Container, label: "Docker" },
  { icon: Database, label: WEB ? "IndexedDB" : "SQLite" },
];

const HOW: { no: string; icon: LucideIcon; title: string; text: string }[] = [
  {
    no: "01",
    icon: FileText,
    title: "Decyzja",
    text: "Agent zapisuje wynik pracy we wspólnym dokumencie. NeurOSA zachowuje poprzednią wersję i rejestruje zmianę.",
  },
  {
    no: "02",
    icon: Network,
    title: "Powiązania",
    text: "Przy imporcie z Obsidiana notatki stają się neuronami, a linki między nimi tworzą synapsy. Możesz prześledzić, jak rozchodzi się impuls.",
  },
  {
    no: "03",
    icon: Database,
    title: "Kontekst",
    text: "Na początku kolejnej sesji agent pobiera podstawowe informacje i wyszukuje zapisy związane z zadaniem. Stan pamięci przetrwa ponowne otwarcie przeglądarki.",
  },
];

const INTEGRATIONS: { icon: LucideIcon; title: string; tag: string; text: string }[] = [
  {
    icon: Gem,
    title: "Obsidian Vault",
    tag: "Działa w konsoli",
    text: "Import notatek .md jako neuronów i linków [[...]] jako synaps. Eksport pamięci z powrotem do vaulta, z grafem Mermaid.",
  },
  {
    icon: Database,
    title: "SQLite",
    tag: "Model danych",
    text: "Trzy tabele: neurons, synapses, proofs. W wersji przeglądarkowej ten sam model jest trzymany lokalnie na Twoim urządzeniu.",
  },
  {
    icon: Plug,
    title: "MCP Server stdio/HTTP",
    tag: WEB ? "Symulacja w konsoli" : "Działa w konsoli",
    text: "Narzędzia osa_remember, osa_recall i osa_verify w JSON-RPC 2.0. Gotowe wywołania skopiujesz jednym kliknięciem.",
  },
  {
    icon: Container,
    title: "Docker",
    tag: "W planie",
    text: "Rdzeń pomyślany jako jeden kontener uruchamiany obok Twoich agentów.",
  },
  {
    icon: HardDrive,
    title: "Google Drive",
    tag: "W planie",
    text: "Wspólne dokumenty jako źródło neuronów, z zachowaniem poprzednich wersji.",
  },
];

const STEPS = [
  "Otwórz Konsolę OSA — nic nie instalujesz, pamięć zapisuje się lokalnie.",
  "Zapisz decyzję sprzedaży w Sesji 1. Powstaje neuron i pierwszy dowód.",
  "Odpal Sesję 2 z czystym kontekstem. Agent sam odnajdzie zapis.",
  "W OSA Proof zweryfikuj łańcuch i spróbuj go podrobić.",
];

function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.5, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}

function SectionHead({ kicker, title }: { kicker: string; title: string }) {
  return (
    <Reveal className="mb-8 sm:mb-12">
      <p className="label-mono text-primary">{kicker}</p>
      <h2 className="mt-3 max-w-2xl text-3xl font-semibold text-foreground sm:text-4xl">{title}</h2>
    </Reveal>
  );
}

const TITLE = "NeurOSA — jeden mózg, wielu agentów";

function Index() {
  const lang = useLang();
  useDocumentLang(lang);
  useEffect(() => {
    document.title = translate(lang, TITLE);
  }, [lang]);
  return (
    <LangContext value={lang}>
      <Landing />
    </LangContext>
  );
}

function Landing() {
  const t = useT();
  const lang = useLang();
  const recallExample = MCP_EXAMPLES.find((e) => e.label.includes("osa_recall"));

  return (
    <div className="min-h-screen bg-background">
      <SiteNav />

      <main>
        <section className="relative overflow-hidden">
          <div className="pointer-events-none absolute inset-0 bg-halo opacity-60" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-8 px-4 py-14 sm:px-6 lg:grid-cols-2 lg:gap-10 lg:py-10">
            <div className="min-w-0 animate-in fade-in slide-in-from-bottom-4 duration-700">
              <p className="label-mono inline-flex items-center gap-3 text-primary">
                <span className="size-2 rounded-full bg-primary shadow-[0_0_18px_var(--primary)]" />
                {t("Pamięć dla ludzi i agentów AI")}
              </p>
              <h1 className="mt-7 text-5xl font-bold leading-[1.02] sm:text-6xl lg:text-[64px]">
                <span className="block text-foreground">{t("Jeden mózg.")}</span>
                <span className="block text-gradient-primary">{t("Wielu agentów.")}</span>
              </h1>
              <p className="mt-6 max-w-xl text-lg text-muted-foreground">{t(DESCRIPTION)}</p>
              <div className="mt-8 flex flex-wrap gap-3">
                <a
                  href="#memory-input"
                  className={btnClass("primary", "min-h-12 px-5 text-sm sm:px-6 sm:text-base")}
                >
                  <FileUp /> {t("Importuj historię AI")}
                </a>
                <a
                  href="#memory-prompt"
                  className={btnClass("outline", "min-h-12 px-5 text-sm sm:px-6 sm:text-base")}
                >
                  <ClipboardCopy /> {t("Prompt do AI")}
                </a>
                <Link
                  to="/konsola"
                  search={{ tab: "pamiec" }}
                  className={btnClass("outline", "min-h-12 px-5 text-sm sm:px-6 sm:text-base")}
                >
                  <Plug /> {WEB ? t("Konsola / MCP") : t("Podłącz agenta")}
                </Link>
              </div>
            </div>
            <div className="min-w-0">
              <ParticleBrain />
              <PairQr />
            </div>
          </div>

          <div className="relative border-y border-border">
            <ul className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-7 gap-y-4 px-4 py-6 sm:justify-between sm:px-6">
              <li className="label-mono w-full text-center text-muted-foreground sm:w-auto sm:text-left">
                {t("Współpracuje z")}
              </li>
              {STRIP.map(({ icon: Icon, label }) => (
                <li
                  key={label}
                  className="flex items-center gap-2 font-display text-sm font-semibold text-muted-foreground sm:text-base"
                >
                  <Icon className="size-5 text-muted-foreground" />
                  {label}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="ghost-lab" aria-labelledby="ghost-title" className="scroll-mt-16 pt-14">
          <div className="mx-auto max-w-6xl px-4 pb-6 sm:px-6">
            <p className="label-mono text-primary">Ghost Memory Lab</p>
            <h2 id="ghost-title" className="mt-3 text-3xl font-semibold sm:text-4xl">
              {t("Zajrzyj do pamięci agenta.")}
            </h2>
            <p className="mt-3 max-w-3xl text-sm text-muted-foreground">
              {t(
                "Obracaj hologram, klikaj węzły i importuj własne notatki. Wszystko dzieje się w tej karcie, na danych syntetycznych.",
              )}
            </p>
          </div>
          <p
            role="note"
            className="border-y border-warning/50 bg-warning/10 px-4 py-3 text-center font-mono text-xs font-bold tracking-wider text-warning sm:text-sm"
          >
            DEMO MODE — NO PRODUCTION MEMORY ACCESS.
          </p>
          <GhostLab lang={lang} />
        </section>

        <MemoryBridge />

        <section id="jak-dziala" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <SectionHead
            kicker={t("01 / Jak działa")}
            title={t("Co zostaje po zakończeniu sesji?")}
          />
          <div className="grid gap-10 md:grid-cols-3">
            {HOW.map(({ no, title, text }) => (
              <Reveal key={no}>
                <article className="h-full">
                  <span className="font-mono text-sm text-primary">{no}</span>
                  <h3 className="mt-4 text-xl font-semibold text-foreground">{t(title)}</h3>
                  <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{t(text)}</p>
                </article>
              </Reveal>
            ))}
          </div>
          <div id="demo" className="mt-14 scroll-mt-24">
            <Reveal>
              <SessionDemo />
            </Reveal>
          </div>
        </section>

        <section id="integracje" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <SectionHead
            kicker={t("02 / Integracje")}
            title={t("Twoje dokumenty. Wspólna pamięć.")}
          />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {INTEGRATIONS.map(({ icon: Icon, title, tag, text }) => (
              <Reveal key={title}>
                <article className="panel h-full p-6">
                  <div className="flex items-center justify-between gap-3">
                    <Icon className="size-6 shrink-0 text-primary" />
                    <span className="label-mono text-muted-foreground">{t(tag)}</span>
                  </div>
                  <h3 className="mt-5 font-mono text-base font-medium text-foreground">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t(text)}</p>
                </article>
              </Reveal>
            ))}
          </div>
        </section>

        <section id="szybki-start" className="border-t border-border bg-card/40">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <SectionHead
              kicker={t("03 / Szybki start")}
              title={t("Od zera do pierwszego dowodu w czterech krokach.")}
            />
            <div className="grid min-w-0 gap-6 lg:grid-cols-2">
              <Reveal>
                <ol className="grid gap-3">
                  {STEPS.map((step, i) => (
                    <li
                      key={step}
                      className="panel grid grid-cols-[auto_minmax(0,1fr)] items-start gap-4 p-4"
                    >
                      <span className="font-mono text-sm text-primary">0{i + 1}</span>
                      <span className="text-sm text-foreground">{t(step)}</span>
                    </li>
                  ))}
                </ol>
                <Link
                  to="/konsola"
                  className={btnClass("primary", "mt-6 min-h-12 w-full px-6 text-base sm:w-auto")}
                >
                  {t("Otwórz Konsolę OSA")} <ArrowRight />
                </Link>
              </Reveal>
              <Reveal className="min-w-0">
                <p className="label-mono mb-2 text-muted-foreground">JSON-RPC 2.0 · tools/call</p>
                <CodeBlock>{JSON.stringify(recallExample?.request ?? {}, null, 2)}</CodeBlock>
              </Reveal>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-8 font-mono text-xs text-muted-foreground sm:px-6">
          <span>NeurOSA Core / OSA Proof v1.0</span>
          <span className="text-primary">CLAIM != PROOF</span>
        </div>
      </footer>
    </div>
  );
}
