import { setLang, type Lang } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const LANGS: { key: Lang; label: string; name: string }[] = [
  { key: "pl", label: "PL", name: "Polski" },
  { key: "en", label: "EN", name: "English" },
];

export function LangSwitch({ lang, className }: { lang: Lang; className?: string }) {
  return (
    <div
      role="group"
      aria-label="Język / Language"
      className={cn(
        "flex shrink-0 overflow-hidden rounded-lg border border-input font-mono",
        className,
      )}
    >
      {LANGS.map(({ key, label, name }) => (
        <button
          key={key}
          type="button"
          lang={key}
          aria-label={name}
          aria-pressed={lang === key}
          onClick={() => setLang(key)}
          className={cn(
            "min-h-10 cursor-pointer px-2.5 text-xs font-semibold transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            lang === key
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-primary",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
