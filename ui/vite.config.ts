// Local One runtime preserves its bridge; web deployment uses explicit browser storage.
import { defineConfig as localConfig } from "@lovable.dev/vite-tanstack-config";
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { nitro } from "nitro/vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";

export default process.env["NEUROSA_WEB_BUILD"] === "1"
  ? defineConfig({
      plugins: [tsConfigPaths(), tailwindcss(), tanstackStart({ server: { entry: "server" } }), nitro({ preset: "vercel" }), react()],
      define: { "import.meta.env.VITE_N71_WEB": JSON.stringify("1"), "import.meta.env.VITE_N3_PERSONAL": JSON.stringify("0"), "import.meta.env.VITE_N3": JSON.stringify("0") },
    })
  : localConfig({ tanstackStart: { server: { entry: "server" } } });
