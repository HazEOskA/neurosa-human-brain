import { createBuilder } from "vite";
process.env.NEUROSA_WEB_BUILD = "1";
const builder = await createBuilder();
await builder.buildApp();
