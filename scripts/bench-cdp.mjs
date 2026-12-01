// Inspect or capture the already running, isolated LuminosBench browser.
// Usage: node scripts/bench-cdp.mjs <JavaScript expression>
import { readFileSync, writeFileSync } from "node:fs";
const targets = await (await fetch("http://127.0.0.1:9333/json/list")).json();
const target = targets.find((item) => item.type === "page" && item.url.startsWith("http://127.0.0.1:3000"));
if (!target) throw new Error("The LuminosBench page is not open.");
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.addEventListener("open", resolve, { once: true }); ws.addEventListener("error", reject, { once: true }); });
const result = await new Promise((resolve, reject) => {
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id !== 1) return;
    if (message.error || message.result?.exceptionDetails) reject(new Error(JSON.stringify(message.error || message.result.exceptionDetails)));
    else resolve(message.result.result.value);
  });
  const expression = process.argv[2] === "--file" ? readFileSync(process.argv[3], "utf8") : process.argv[2];
  ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
});
if (process.argv[4]) writeFileSync(process.argv[4], JSON.stringify(result, null, 2), "utf8");
else console.log(JSON.stringify(result, null, 2));
ws.close();
