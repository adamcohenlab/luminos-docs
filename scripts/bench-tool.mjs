// Call a LuminosBench tool on its isolated loopback assistant, without a model.
import { readFileSync } from "node:fs";
const name = process.argv[2];
const args = process.argv[3] ? JSON.parse(process.argv[3].startsWith("@") ? readFileSync(process.argv[3].slice(1), "utf8") : process.argv[3]) : {};
const response = await fetch("http://127.0.0.1:3913/mcp?mode=operate", {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-luminos-client": "website-preview" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
});
console.log(await response.text());
