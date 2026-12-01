import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApp } from "../src/server.mjs";
import { readConfig } from "../src/config.mjs";
import { Store } from "../src/store.mjs";
import { digest, hash, secret } from "../src/canonical.mjs";

const rig = "rig_example_001", rigKey = secret(), testKey = secret();
const testConfig = (extra = {}) => readConfig({
  NODE_ENV: "test", APPROVAL_AUTH_MODE: "test", APPROVAL_TEST_AUTH: "loopback-tests-only",
  APPROVAL_TEST_KEY: testKey, APPROVAL_HOST: "127.0.0.1", APPROVAL_BASE_URL: "http://127.0.0.1:3015",
  APPROVAL_DATABASE: ":memory:", APPROVAL_RIG_CREDENTIALS: JSON.stringify({ [rig]: rigKey }), ...extra,
});

async function boot(config, options = {}) {
  const app = createApp(config, options);
  app.server.listen(0, "127.0.0.1");
  await once(app.server, "listening");
  const origin = "http://127.0.0.1:" + app.server.address().port;
  return { ...app, origin, close: async () => { await new Promise((r) => app.server.close(r)); app.store.close(); } };
}
async function call(origin, path, { method = "GET", body, cookie, csrf, rigAuth, host, forwardedFor } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (csrf) { headers["x-csrf-token"] = csrf; headers.origin = origin; }
  if (rigAuth) { headers.authorization = "Bearer " + rigAuth.key; headers["x-luminos-rig"] = rigAuth.rig; }
  if (host) headers.host = host;
  if (forwardedFor) headers["x-forwarded-for"] = forwardedFor;
  return fetch(origin + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: "manual" });
}
async function login(origin, subject, extra = {}) {
  const response = await fetch(origin + "/__test/login", { method: "POST",
    headers: { "content-type": "application/json", "x-luminos-test-key": testKey }, body: JSON.stringify({ subject, ...extra }) });
  assert.equal(response.status, 200);
  return { cookie: response.headers.get("set-cookie").split(";")[0], csrf: (await response.json()).csrf };
}
// A rig session paired by `user`, and a proposal in it.
async function pairedProposal(origin, user, suffix, extra = {}) {
  const rigAuth = { rig, key: rigKey };
  const code = secret(), session = "session_" + suffix.repeat(32), run = "run_" + suffix.repeat(12);
  let response = await call(origin, "/api/rig/pairings", { method: "POST", rigAuth,
    body: { session_id: session, run_id: run, rig_name: "Shared rig", pairing_hash: hash(code) } });
  assert.equal(response.status, 201);
  response = await call(origin, "/api/pair", { method: "POST", ...user, ...extra, body: { code } });
  assert.equal(response.status, 200);
  const expires = new Date(Date.now() + 120_000).toISOString();
  const payload = { rig_id: rig, session_id: session, proposal_id: "plan_" + suffix.repeat(12), expires_at: expires,
    plan: { run_id: run, title: "Small tweak", args: { x: 4 }, expected_revision: "rev1" } };
  response = await call(origin, "/api/rig/proposals", { method: "POST", rigAuth,
    body: { session_id: session, proposal_id: payload.proposal_id, payload, digest: digest(payload), expires_at: expires } });
  assert.equal(response.status, 201);
  return { session, payload, id: (await response.json()).public_id };
}

// A browser form POST: urlencoded, with the session cookie, the CSRF field and
// whatever Origin header the browser chose (none when originHeader is undefined).
const form = (origin, path, user, fields, originHeader) => fetch(origin + path, { method: "POST", redirect: "manual",
  headers: { "content-type": "application/x-www-form-urlencoded", cookie: user.cookie, ...(originHeader === undefined ? {} : { origin: originHeader }) },
  body: new URLSearchParams({ csrf: user.csrf, ...fields }).toString() });

test("browser forms work: pages ask for same-origin referrers, the portal's Origin succeeds and Origin null is refused", async (t) => {
  const config = testConfig(), app = await boot(config);
  config.base = app.origin;
  t.after(() => app.close());
  const page = await call(app.origin, "/");
  assert.equal(page.headers.get("referrer-policy"), "same-origin", "with no-referrer browsers send Origin: null on every form");
  const alice = await login(app.origin, "alice");
  assert.match(alice.cookie, /^luminos-test-session=/);
  const code = secret();
  assert.equal((await call(app.origin, "/api/rig/pairings", { method: "POST", rigAuth: { rig, key: rigKey },
    body: { session_id: "session_" + "f".repeat(32), run_id: "run_" + "f".repeat(12), rig_name: "Form rig", pairing_hash: hash(code) } })).status, 201);
  assert.equal((await form(app.origin, "/pair", alice, { code }, "null")).status, 403);
  assert.equal((await form(app.origin, "/pair", alice, { code })).status, 403, "a missing Origin is refused too");
  let response = await form(app.origin, "/pair", alice, { code }, app.origin);
  assert.equal(response.status, 303, "the refused attempts did not use up the code");
  assert.equal(response.headers.get("location"), "/");

  const p = await pairedProposal(app.origin, alice, "g");
  const status = async () => (await (await call(app.origin, "/api/proposals/" + p.id, alice)).json()).proposal.status;
  const decision = { decision: "reject", digest: digest(p.payload) };
  assert.equal((await form(app.origin, "/proposals/" + p.id + "/decision", alice, decision, "null")).status, 403);
  assert.equal(await status(), "pending");
  response = await form(app.origin, "/proposals/" + p.id + "/decision", alice, decision, app.origin);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/proposals/" + p.id);
  assert.equal(await status(), "rejected");
});

test("the rig withdraws and acks with reasons, the owner sees why, and an experiment pairs again after closing", async (t) => {
  const config = testConfig(), app = await boot(config);
  config.base = app.origin;
  t.after(() => app.close());
  const alice = await login(app.origin, "alice"), rigAuth = { rig, key: rigKey };
  const experiment = "rigsession_" + "9".repeat(32);
  const pairing = (session, code) => call(app.origin, "/api/rig/pairings", { method: "POST", rigAuth,
    body: { session_id: session, scope: "experiment", experiment_id: experiment, rig_name: "Bench rig", pairing_hash: hash(code) } });
  const publish = async (session, suffix) => {
    const expires = new Date(Date.now() + 120_000).toISOString();
    const payload = { kind: "assistant_plan", rig_id: rig, session_id: session, experiment_id: experiment, proposal_id: "plan_" + suffix.repeat(12),
      expires_at: expires, plan: { args: { action: "camera.settings", args: { camera: "Cam", settings: { exposure_ms: 10 } } }, expected_revision: "rev1" } };
    const response = await call(app.origin, "/api/rig/proposals", { method: "POST", rigAuth,
      body: { session_id: session, proposal_id: payload.proposal_id, payload, digest: digest(payload), expires_at: expires } });
    assert.equal(response.status, 201);
    return { payload, id: (await response.json()).public_id };
  };
  const withdraw = (session, p, extra = {}) => call(app.origin, "/api/rig/proposals/" + p.payload.proposal_id + "/withdraw",
    { method: "POST", rigAuth, body: { session_id: session, digest: digest(p.payload), ...extra } });
  const decide = (p) => call(app.origin, "/api/proposals/" + p.id + "/decision", { method: "POST", ...alice, body: { decision: "approve", digest: digest(p.payload) } });
  const page = async (p) => (await call(app.origin, "/proposals/" + p.id, alice)).text();

  const first = "session_" + "7".repeat(32), second = "session_" + "8".repeat(32);
  let code = secret();
  assert.equal((await pairing(first, code)).status, 201);
  assert.equal((await call(app.origin, "/api/pair", { method: "POST", ...alice, body: { code } })).status, 200);
  assert.equal((await pairing(second, secret())).status, 409, "one open session per experiment");

  // Decided at the rig first: the rig withdraws it with its local outcome.
  const local = await publish(first, "h");
  assert.equal((await withdraw(first, local, { reason: "finished" })).status, 400);
  assert.equal((await withdraw(first, local, { reason: "decided_at_rig", rig_status: "Approved" })).status, 400);
  assert.deepEqual(await (await withdraw(first, local, { reason: "decided_at_rig", rig_status: "approved" })).json(), { ok: true, changed: true, status: "cancelled" });
  assert.ok((await page(local)).includes("Decided at the rig (approved). Nothing to do here."));
  assert.equal((await decide(local)).status, 409);

  // An older client sends no reason.
  const plain = await publish(first, "i");
  assert.deepEqual(await (await withdraw(first, plain)).json(), { ok: true, changed: true, status: "cancelled" });
  assert.ok((await page(plain)).includes("Withdrawn by the rig."));

  // The owner's decision lost the race: the rig acks it as invalidated.
  const late = await publish(first, "j");
  assert.equal((await decide(late)).status, 200);
  const [decision] = (await (await call(app.origin, "/api/rig/decisions?session_id=" + first, { rigAuth })).json()).decisions;
  const ack = (body) => call(app.origin, "/api/rig/decisions/" + decision.decision_id + "/ack", { method: "POST", rigAuth, body: { digest: decision.digest, ...body } });
  assert.equal((await ack({ outcome: "invalidated", reason: "too_late" })).status, 400);
  assert.equal((await ack({ outcome: "consumed", reason: "decided_at_rig" })).status, 400);
  assert.deepEqual(await (await ack({ outcome: "invalidated", reason: "decided_at_rig" })).json(), { ok: true, changed: true });
  assert.ok((await page(late)).includes("Your decision arrived after it was decided at the rig; it did not count."));
  const history = await (await call(app.origin, "/history", alice)).text();
  for (const note of ["Decided at the rig (approved).", "Withdrawn by the rig.", "it did not count."]) assert.ok(history.includes(note), note);

  // The operator ends the pairing at the rig, then pairs again in the same experiment.
  const waiting = await publish(first, "k");
  assert.equal((await call(app.origin, "/api/rig/sessions/" + first + "/close", { method: "POST", rigAuth, body: {} })).status, 200);
  assert.ok((await page(waiting)).includes("Withdrawn: the pairing with the rig ended."));
  code = secret();
  assert.equal((await pairing(first, code)).status, 409, "a closed session id is not reused");
  assert.equal((await pairing(second, code)).status, 201);
  assert.equal((await call(app.origin, "/api/pair", { method: "POST", ...alice, body: { code } })).status, 200);
  const view = (await (await call(app.origin, "/api/rig/sessions/" + second, { rigAuth })).json()).session;
  assert.deepEqual([view.status, view.experiment_id], ["active", experiment]);
  const again = await publish(second, "k");
  assert.notEqual(again.id, waiting.id, "a request still waiting at the rig is published again under the new session");
  assert.deepEqual((await (await call(app.origin, "/api/rig/decisions", { rigAuth })).json()).decisions, []);
});

test("test identity cannot be enabled by ordinary production configuration", () => {
  assert.throws(() => readConfig({ ...process.env, NODE_ENV: "production", APPROVAL_AUTH_MODE: "test",
    APPROVAL_TEST_AUTH: "loopback-tests-only", APPROVAL_TEST_KEY: testKey, APPROVAL_BASE_URL: "http://127.0.0.1:3015" }));
  assert.throws(() => readConfig({ NODE_ENV: "test", APPROVAL_AUTH_MODE: "test", APPROVAL_TEST_AUTH: "loopback-tests-only",
    APPROVAL_TEST_KEY: testKey, APPROVAL_HOST: "0.0.0.0", APPROVAL_BASE_URL: "http://127.0.0.1:3015" }));
});

test("actual HTTP boundary separates two owners, rejects replay, and records rig outcome", async (t) => {
  const config = testConfig(), app = await boot(config);
  config.base = app.origin;
  t.after(() => app.close());
  const a = await login(app.origin, "alice"), b = await login(app.origin, "bob");
  const rigAuth = { rig, key: rigKey };
  const create = async (user, suffix) => {
    const code = secret(), session = "session_" + suffix.repeat(32), run = "run_" + suffix.repeat(12);
    let response = await call(app.origin, "/api/rig/pairings", { method: "POST", rigAuth,
      body: { session_id: session, run_id: run, rig_name: "Shared rig", pairing_hash: hash(code) } });
    assert.equal(response.status, 201);
    response = await call(app.origin, "/api/pair", { method: "POST", ...user, body: { code } });
    assert.equal(response.status, 200);
    const expires = new Date(Date.now() + 120_000).toISOString();
    const payload = { rig_id: rig, session_id: session, proposal_id: "plan_" + suffix.repeat(12), expires_at: expires,
      plan: { run_id: run, title: "<script>not executable</script>", args: { x: 4 }, expected_revision: "rev1" } };
    response = await call(app.origin, "/api/rig/proposals", { method: "POST", rigAuth,
      body: { session_id: session, proposal_id: payload.proposal_id, payload, digest: digest(payload), expires_at: expires } });
    assert.equal(response.status, 201);
    return { session, payload, id: (await response.json()).public_id };
  };
  const pa = await create(a, "a"), pb = await create(b, "b");
  let response = await call(app.origin, "/api/proposals", a);
  const visible = (await response.json()).proposals;
  assert.deepEqual(visible.map((p) => p.public_id), [pa.id]);
  response = await call(app.origin, "/api/proposals/" + pa.id, b);
  assert.equal(response.status, 404);
  response = await call(app.origin, "/api/proposals/" + pa.id + "/decision", { method: "POST", ...b,
    body: { decision: "approve", digest: digest(pa.payload) } });
  assert.equal(response.status, 404);
  response = await call(app.origin, "/api/proposals/" + pa.id + "/decision", { method: "POST", cookie: a.cookie,
    body: { decision: "approve", digest: digest(pa.payload) } });
  assert.equal(response.status, 403);
  response = await call(app.origin, "/proposals/" + pa.id, a);
  const html = await response.text();
  assert.ok(html.includes("&lt;script&gt;not executable&lt;/script&gt;"));
  assert.ok(!html.includes("<script>not executable</script>"));
  // An unrecognized proposal type gets no headline from its own text.
  assert.ok(html.includes("<h1>Request " + pa.payload.proposal_id + "</h1>"));
  assert.ok(html.indexOf("not executable") > html.indexOf("Assistant's description (not verified by the rig's signature)"));
  const decisionArgs = { method: "POST", ...a, body: { decision: "approve", digest: digest(pa.payload) } };
  const simultaneous = await Promise.all([call(app.origin, "/api/proposals/" + pa.id + "/decision", decisionArgs),
    call(app.origin, "/api/proposals/" + pa.id + "/decision", decisionArgs)]);
  assert.deepEqual(simultaneous.map((r) => r.status).sort(), [200, 409]);
  response = await call(app.origin, "/api/rig/decisions", { rigAuth });
  const decisions = (await response.json()).decisions;
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].proposal_id, pa.payload.proposal_id);
  response = await call(app.origin, "/api/rig/decisions/" + decisions[0].decision_id + "/ack",
    { method: "POST", rigAuth, body: { digest: digest(pa.payload), outcome: "consumed" } });
  assert.equal(response.status, 200);
  response = await call(app.origin, "/api/rig/proposals/" + pa.payload.proposal_id + "/authorize",
    { method: "POST", rigAuth, body: { session_id: pa.session, digest: digest(pa.payload) } });
  assert.equal(response.status, 200);
  response = await call(app.origin, "/api/rig/proposals/" + pa.payload.proposal_id + "/outcome",
    { method: "POST", rigAuth, body: { digest: digest(pa.payload), state: "succeeded", outcome: { result: "ok" } } });
  assert.equal(response.status, 200);
  response = await call(app.origin, "/api/proposals/" + pa.id, a);
  assert.equal((await response.json()).proposal.execution_status, "succeeded");
  response = await call(app.origin, "/api/sessions/" + pa.session + "/close", { method: "POST", ...a, body: {} });
  assert.equal(response.status, 200);
  response = await call(app.origin, "/api/rig/proposals/" + pa.payload.proposal_id + "/authorize",
    { method: "POST", rigAuth, body: { session_id: pa.session, digest: digest(pa.payload) } });
  assert.equal(response.status, 403);
  response = await call(app.origin, "/api/proposals/" + pb.id, b);
  assert.equal(response.status, 200);
  response = await call(app.origin, "/api/rig/decisions", { rigAuth: { rig, key: secret() } });
  assert.equal(response.status, 401);
});

test("the rig's session view names the paired owner and keeps its existing fields", async (t) => {
  const config = testConfig(), app = await boot(config);
  config.base = app.origin;
  t.after(() => app.close());
  const user = await login(app.origin, "alice", { name: "Alice Researcher", email: "alice@university.edu" });
  const { session } = await pairedProposal(app.origin, user, "n");
  const response = await call(app.origin, "/api/rig/sessions/" + session, { rigAuth: { rig, key: rigKey } });
  const view = (await response.json()).session;
  assert.deepEqual(view.owner, { issuer: "urn:luminos:test", subject: "alice", name: "Alice Researcher", email: "alice@university.edu" });
  assert.deepEqual(Object.keys(view).sort(), ["experiment_id", "id", "owner", "pairing_expires", "rig_id", "run_id", "scope", "status"]);
  assert.equal(view.status, "active");
});

test("rate limits answer 429 with Retry-After; X-Forwarded-For counts only behind trusted proxies", async (t) => {
  const limits = { rigFailure: { limit: 3 }, pair: { limit: 2 }, decision: { limit: 2 } };
  const rigAuth = { rig, key: rigKey }, wrong = { rig, key: secret() };
  const directConfig = testConfig(), direct = await boot(directConfig, { limits });
  directConfig.base = direct.origin;
  t.after(() => direct.close());
  for (let i = 0; i < 3; i++) {
    assert.equal((await call(direct.origin, "/api/rig/decisions", { rigAuth: wrong, forwardedFor: "203.0.113." + i })).status, 401);
  }
  let response = await call(direct.origin, "/api/rig/decisions", { rigAuth: wrong, forwardedFor: "203.0.113.99" });
  assert.equal(response.status, 429, "Without trusted proxies the header does not open a new bucket.");
  assert.ok(Number(response.headers.get("retry-after")) >= 1);
  assert.equal((await call(direct.origin, "/api/rig/decisions", { rigAuth })).status, 200, "A valid rig credential is never throttled.");

  const proxiedConfig = testConfig({ APPROVAL_TRUST_PROXY: "1" }), proxied = await boot(proxiedConfig, { limits });
  proxiedConfig.base = proxied.origin;
  t.after(() => proxied.close());
  const at = (address) => ({ forwardedFor: address });
  for (let i = 0; i < 3; i++) assert.equal((await call(proxied.origin, "/api/rig/decisions", { rigAuth: wrong, ...at("203.0.113.1") })).status, 401);
  assert.equal((await call(proxied.origin, "/api/rig/decisions", { rigAuth: wrong, ...at("203.0.113.1") })).status, 429);
  assert.equal((await call(proxied.origin, "/api/rig/decisions", { rigAuth: wrong, ...at("203.0.113.2") })).status, 401);
  assert.equal((await call(proxied.origin, "/api/rig/decisions", { rigAuth: wrong, ...at("198.51.100.7, 203.0.113.1") })).status, 429,
    "The client is the entry the trusted proxy appended, not one the client wrote.");

  const alice = await login(proxied.origin, "alice"), bob = await login(proxied.origin, "bob"), carol = await login(proxied.origin, "carol");
  const pair = (user, address) => call(proxied.origin, "/api/pair", { method: "POST", ...user, ...at(address), body: { code: secret() } });
  assert.equal((await pair(alice, "192.0.2.5")).status, 404);
  assert.equal((await pair(alice, "192.0.2.5")).status, 404);
  response = await pair(alice, "192.0.2.5");
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get("retry-after")) >= 1);
  assert.equal((await pair(bob, "192.0.2.5")).status, 429, "per address");
  assert.equal((await pair(alice, "192.0.2.6")).status, 429, "per signed-in user");
  assert.equal((await pair(bob, "192.0.2.6")).status, 404);

  const proposal = await pairedProposal(proxied.origin, carol, "d", at("192.0.2.7"));
  const decide = () => call(proxied.origin, "/api/proposals/" + proposal.id + "/decision",
    { method: "POST", ...carol, ...at("192.0.2.7"), body: { decision: "approve", digest: "0".repeat(64) } });
  assert.equal((await decide()).status, 409);
  assert.equal((await decide()).status, 409);
  assert.equal((await decide()).status, 429);
});

test("expired rows are removed at startup and on an interval that stops with the server", async (t) => {
  let now = Date.now();
  const store = new Store(":memory:", () => now);
  t.after(() => store.close());
  store.createAuthTransaction();
  let sweeps = 0;
  const cleanup = store.cleanup.bind(store);
  store.cleanup = () => { sweeps++; return cleanup(); };
  const app = createApp(testConfig(), { store, cleanupIntervalMs: 15 });
  assert.equal(sweeps, 1, "one sweep at startup");
  const rows = () => store.db.prepare("SELECT count(*) AS n FROM auth_transactions").get().n;
  assert.equal(rows(), 1);
  app.server.listen(0, "127.0.0.1");
  await once(app.server, "listening");
  now += 10 * 60_000 + 1;
  for (let i = 0; i < 100 && rows(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(rows(), 0);
  await new Promise((r) => app.server.close(r));
  const after = sweeps;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(sweeps, after, "closing the server stops the sweeps");
});

test("OIDC callback rejects missing, invalid and replayed state before identity is accepted", async (t) => {
  const config = readConfig({ APPROVAL_BASE_URL: "https://approvals.luminosmicroscopy.com",
    CILOGON_CLIENT_ID: "test-client", CILOGON_CLIENT_SECRET: "test-secret", APPROVAL_DATABASE: ":memory:" });
  const app = await boot(config);
  t.after(() => app.close());
  const host = "approvals.luminosmicroscopy.com";
  let response = await call(app.origin, "/auth/callback?state=bad&code=bad", { host });
  assert.equal(response.status, 400);
  const tx = app.store.createAuthTransaction();
  const cookie = "__Host-luminos-auth=" + tx.token;
  response = await call(app.origin, "/auth/callback?state=bad&code=bad", { host, cookie });
  assert.equal(response.status, 400);
  response = await call(app.origin, "/auth/callback?state=" + tx.state + "&code=bad", { host, cookie });
  assert.equal(response.status, 400);
});
