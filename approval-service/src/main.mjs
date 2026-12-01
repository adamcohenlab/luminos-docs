import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { format } from "node:util";
import { readConfig } from "./config.mjs";
import { createApp } from "./server.mjs";

// A service started by Task Scheduler has no console: APPROVAL_LOG_FILE
// appends its messages to that file instead.
if (process.env.APPROVAL_LOG_FILE) {
  const file = process.env.APPROVAL_LOG_FILE;
  const log = (level) => (...args) => { try { appendFileSync(file, `${new Date().toISOString()} ${level} ${format(...args)}\n`); } catch { /* keep serving */ } };
  console.log = log("info");
  console.error = log("error");
}
const config = readConfig();
if (config.database !== ":memory:") mkdirSync(path.dirname(path.resolve(config.database)), { recursive: true, mode: 0o700 });
const app = createApp(config);
app.server.on("error", (error) => { console.error("Luminos approvals could not listen:", error.code || error.message); process.exit(1); });
app.server.listen(config.port, config.host, () => console.log(`Luminos approvals listening on ${config.host}:${config.port}${config.exchange.enabled ? " (exchange on)" : ""}`));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => app.server.close(() => { app.store.close(); process.exit(0); }));
