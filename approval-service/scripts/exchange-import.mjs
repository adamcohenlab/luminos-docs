// Uploads Luminos packages to the lab exchange from this computer, as a member
// who has signed in to the portal at least once (their latest sign-in supplies
// the identity). Packages stay drafts unless --submit sends them to review or,
// for an administrator, --publish submits and publishes them in one step.
//
//   node --env-file=.env scripts/exchange-import.mjs --as you@harvard.edu [--submit | --publish] package.zip ...
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { readConfig } from "../src/config.mjs";
import { Exchange } from "../src/exchange.mjs";
import { Store } from "../src/store.mjs";

const args = process.argv.slice(2);
const as = args[args.indexOf("--as") + 1];
const publish = args.includes("--publish"), submit = publish || args.includes("--submit");
const files = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--as");
if (!as || args.indexOf("--as") < 0 || !files.length) {
  console.error("Usage: node --env-file=.env scripts/exchange-import.mjs --as <email> [--submit | --publish] <package.zip> ...");
  process.exit(2);
}
const config = readConfig();
if (!config.exchange.enabled) throw new Error("The exchange is not configured (APPROVAL_EXCHANGE_ADMINS and APPROVAL_EXCHANGE_IDPS).");
const store = new Store(config.database);
const exchange = new Exchange(store, config.exchange);
try {
  const row = store.db.prepare("SELECT * FROM web_sessions WHERE lower(email) = lower(?) AND idp IS NOT NULL ORDER BY created_at DESC LIMIT 1").get(as);
  if (!row) throw new Error(`${as} has not signed in to the portal since the exchange was added.`);
  const who = { issuer: row.issuer, subject: row.subject, name: row.display_name, email: row.email, idp: row.idp };
  const access = exchange.access(who);
  if (!access.member) throw new Error(`${as} is not an exchange member from a trusted identity provider.`);
  if (publish && !access.admin) throw new Error("--publish needs an exchange administrator.");
  for (const file of files) {
    const added = exchange.upload(who, readFileSync(file));
    let status = "draft";
    if (submit) {
      const { sha256 } = exchange.submit(who, added.public_id);
      status = publish ? exchange.review(who, added.public_id, "publish", sha256, "Imported from the Luminos repository by its author.").status : "pending";
    }
    console.log(`${basename(file)}: ${added.id} ${added.version} ${status} (${added.public_id})`);
  }
} finally {
  store.close();
}
