import { mkdirSync } from "node:fs";
import path from "node:path";
import { readConfig } from "./config.mjs";
import { createApp } from "./server.mjs";

const config = readConfig();
if (config.database !== ":memory:") mkdirSync(path.dirname(path.resolve(config.database)), { recursive: true, mode: 0o700 });
const app = createApp(config);
app.server.listen(config.port, config.host, () => console.log(`Luminos approvals listening on ${config.host}:${config.port}`));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => app.server.close(() => { app.store.close(); process.exit(0); }));
