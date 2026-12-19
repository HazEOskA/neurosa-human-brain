import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import livingBrainCss from "../styles/living-brain.css?url";

const LivingBrain = lazy(async () => {
  const module = await import("../../../apps/brain-web/components/living-brain-workspace");
  return { default: module.LivingBrainWorkspace };
});

export const Route = createFileRoute("/mozg")({
  head: () => ({
    meta: [
      { title: "Żywy mózg 3D — NeurOSA" },
      {
        name: "description",
        content: "Rzeczywiste neurony, synapsy i zdarzenia podłączonego Brain API.",
      },
    ],
    links: [{ rel: "stylesheet", href: livingBrainCss }],
  }),
  component: LivingBrainPage,
});

function LoadingBrain() {
  return (
    <p className="brain-loading" role="status">
      Wczytuję widok mózgu 3D…
    </p>
  );
}

function LivingBrainPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    <div className="living-brain-page">
      <p className="brain-runtime-note">
        Widok pokazuje pamięć podłączonego Brain API. W Dockerze użyj adresu /brain-api; na stronie
        Vercela podaj adres HTTPS swojego runtime’u. Token pozostaje w tej karcie.{" "}
        <a href="/konsola?tab=pamiec">Pamięć przeglądarki: Konsola OSA</a>.
      </p>
      {mounted ? (
        <Suspense fallback={<LoadingBrain />}>
          <LivingBrain
            defaultApiBaseUrl="/brain-api"
            brainHref="/mozg"
            bridgeHref="/#memory-bridge"
            consoleHref="/konsola"
          />
        </Suspense>
      ) : (
        <LoadingBrain />
      )}
    </div>
  );
}
