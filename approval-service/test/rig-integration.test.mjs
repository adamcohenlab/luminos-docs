/* Exercises the real portal and assistant service together with a fake MATLAB
 * boundary. It never starts MATLAB or connects to an instrument. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createApp } from "../src/server.mjs";
import { readConfig } from "../src/config.mjs";
import { secret } from "../src/canonical.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const agentRoot = process.env.LUMINOS_AGENTD_ROOT || path.resolve(here, "../../../luminos-private/src/assistant/agentd");
const available = existsSync(path.join(agentRoot, "test/helpers.ts"));
const moduleAt = (relative) => import(pathToFileURL(path.join(agentRoot, relative)).href);
const waitFor = async (fn) => {
  for (let i = 0; i < 200; i++) { const value = await fn(); if (value) return value; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error("Timed out waiting for the approval workflow.");
};

test("one rig with two experiment owners: the rig always decides, the portal too while paired, the first decision wins", { skip: !available }, async (t) => {
  const { startFakeRelay, startTestService, defaultHandler, matlabEnvelope, tempDir } = await moduleAt("test/helpers.ts");
  const { ClaudeRunner } = await moduleAt("src/runners/claude.ts");
  const testKey = secret(), rigKey = secret(), localKey = secret(), rigId = "rig_testing_001";
  const config = readConfig({ NODE_ENV: "test", APPROVAL_AUTH_MODE: "test", APPROVAL_TEST_AUTH: "loopback-tests-only", APPROVAL_TEST_KEY: testKey,
    APPROVAL_HOST: "127.0.0.1", APPROVAL_BASE_URL: "http://127.0.0.1:3015", APPROVAL_DATABASE: ":memory:", APPROVAL_RIG_CREDENTIALS: JSON.stringify({ [rigId]: rigKey }) });
  const app = createApp(config);
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  const origin = `http://127.0.0.1:${app.server.address().port}`; config.base = origin;
  t.after(async () => { await new Promise((resolve) => app.server.close(resolve)); app.store.close(); });
  process.env.FAKE_CLAUDE_LOG = path.join(tempDir(), "fake-runner.jsonl");
  const runner = new ClaudeRunner({ command: process.execPath, prefixArgs: [path.join(agentRoot, "test/fake_claude.mjs")] });
  const makeInstrument = async (suffix) => {
    const experiment_id = "rigsession_" + suffix.repeat(32);
    const runs = { portal: 0, rig: 0 };
    const relay = await startFakeRelay((method, args) => {
      const options = args[0] ? JSON.parse(args[0]) : {};
      if (method === "assistant_owner_session") return matlabEnvelope(method, { mode: "emulator", experiment_id });
      if (method === "assistant_prepare_action") {
        // MATLAB: emulated keeps its meaning; owner_eligible says the portal may show it.
        const emulated = options.args.camera === "Emulated Camera";
        return matlabEnvelope(method, {
          title: "Change camera exposure", preview: {}, args: options,
          expected_revision: "camera-rev1", emulated, owner_eligible: emulated, experiment_id,
        });
      }
      if (method === "assistant_run_action") {
        // Approved in the portal: with the owner's claim. At the rig: without one.
        if (options.owner_proof) {
          assert.equal(JSON.parse(options.owner_proof.payload).experiment_id, experiment_id);
          runs.portal++;
        } else runs.rig++;
        return matlabEnvelope(method, { exposure: options.args.settings.stream_exposure_ms });
      }
      return defaultHandler(method, args);
    });
    const { service, base } = await startTestService(relay.url, {
      runners: [runner], approvals: { url: origin, rigId, rigKey, localKey, rigName: "Emulated rig", pollMs: 70 },
    });
    t.after(async () => { await service.close(); await relay.close(); });
    const local = (url, body) => fetch(base + url, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Luminos-Assistant": "1", Origin: "http://localhost:3000" },
      body: JSON.stringify(body),
    });
    return { relay, service, local, experiment_id, runs };
  };
  const login = async (subject) => {
    const r = await fetch(origin + "/__test/login", { method: "POST", headers: { "Content-Type": "application/json", "X-Luminos-Test-Key": testKey }, body: JSON.stringify({ subject }) });
    return { cookie: r.headers.get("set-cookie").split(";")[0], csrf: (await r.json()).csrf };
  };
  const userCall = (user, url, data) => fetch(origin + url, { method: data ? "POST" : "GET", headers: { Cookie: user.cookie, ...(data ? { "Content-Type": "application/json", "X-CSRF-Token": user.csrf, Origin: origin } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
  const alice = await login("alice"), bob = await login("bob");
  const makeRun = async (user, instrument) => {
    const { local, service } = instrument;
    const created = await (await local("/assistant/runs", { provider: "claude", mode: "operate", message: "Test conversation" })).json();
    const run = created.run.id;
    const pairing = await (await local("/assistant/owner/pair", { run_id: run })).json();
    assert.match(pairing.code, /^[A-Za-z0-9_-]{43}$/);
    assert.equal((await userCall(user, "/api/pair", { code: pairing.code })).status, 200);
    await waitFor(() => service.ownerApprovals.status().status === "active");
    return run;
  };
  const first = await makeInstrument("a"), secondInstrument = await makeInstrument("b");
  const { service, relay, local, runs } = first;
  const a = await makeRun(alice, first), b = await makeRun(bob, secondInstrument);
  const ctx = (runId) => ({ mode: "operate", client: "test-agent", runId });
  const prepare = (runId, camera = "Emulated Camera") =>
    service.toolbox.call("prepare_camera_settings", { camera, settings: { stream_exposure_ms: 75 } }, ctx(runId));
  const listed = async (user, planId) => (await (await userCall(user, "/api/proposals")).json()).proposals.find((p) => p.proposal_id === planId);

  // A plan the portal cannot show is the rig's alone: decided and run here.
  const physical = await prepare(a, "Physical Camera");
  assert.equal(physical.ok, true, "every plan works at the rig");
  assert.equal(physical.data.status, "pending");
  assert.ok([200, 202].includes((await local(`/assistant/plans/${physical.data.plan_id}/approve`, {})).status));
  const physicalToken = await waitFor(() => service.plans.tokenFor(physical.data.plan_id)?.token);
  assert.equal((await service.toolbox.call("execute_plan", { plan_id: physical.data.plan_id, approval_token: physicalToken, expected_revision: physical.data.expected_revision }, ctx(a))).ok, true);
  assert.equal(runs.rig, 1);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await listed(alice, physical.data.plan_id), undefined, "never published to the portal");

  // Decided at the rig first: the portal's copy is withdrawn, and a late portal decision does not count.
  const atRig = await prepare(a);
  const atRigProposal = await waitFor(() => listed(alice, atRig.data.plan_id));
  assert.ok([200, 202].includes((await local(`/assistant/plans/${atRig.data.plan_id}/approve`, {})).status));
  const withdrawn = await waitFor(async () => {
    const p = (await (await userCall(alice, `/api/proposals/${atRigProposal.public_id}`)).json()).proposal;
    return p.status === "cancelled" ? p : null;
  });
  assert.equal(withdrawn.withdraw_reason, "decided_at_rig");
  assert.equal(withdrawn.rig_status, "approved");
  assert.equal((await userCall(alice, `/api/proposals/${atRigProposal.public_id}/decision`, { decision: "reject", digest: atRigProposal.digest })).status, 409);
  const atRigToken = service.plans.tokenFor(atRig.data.plan_id)?.token;
  assert.equal((await service.toolbox.call("execute_plan", { plan_id: atRig.data.plan_id, approval_token: atRigToken, expected_revision: atRig.data.expected_revision }, ctx(a))).ok, true);
  assert.equal(runs.rig, 2);

  // Decided in the portal first.
  const prepared = await prepare(a);
  assert.equal(prepared.ok, true); assert.equal(prepared.data.status, "pending");
  const id = prepared.data.plan_id;
  const proposal = await waitFor(async () => (await (await userCall(alice, "/api/proposals")).json()).proposals.find((p) => p.proposal_id === id));
  assert.equal((await userCall(bob, `/api/proposals/${proposal.public_id}`)).status, 404);
  assert.equal((await userCall(bob, `/api/proposals/${proposal.public_id}/decision`, { decision: "approve", digest: proposal.digest })).status, 404);
  assert.equal((await userCall(alice, `/api/proposals/${proposal.public_id}/decision`, { decision: "approve", digest: proposal.digest })).status, 200);
  const token = await waitFor(() => service.plans.tokenFor(id)?.token);
  const execute = (runId) => service.toolbox.call("execute_plan", { plan_id: id, approval_token: token, expected_revision: prepared.data.expected_revision }, ctx(runId));
  assert.equal((await execute(b)).ok, false, "a different conversation cannot execute the approval");
  assert.equal((await execute(a)).ok, true);
  const repeated = await execute(a); assert.equal(repeated.data.repeated, true);
  const executed = () => runs.portal;
  assert.equal(executed(), 1);
  assert.equal((await local(`/assistant/plans/${id}/approve`, {})).status, 409, "already decided in the portal");
  await waitFor(async () => (await (await userCall(alice, `/api/proposals/${proposal.public_id}`)).json()).proposal.execution_status === "succeeded");

  const second = await prepare(a);
  const p2 = await waitFor(async () => (await (await userCall(alice, "/api/proposals")).json()).proposals.find((p) => p.proposal_id === second.data.plan_id));
  service.plans.get(second.data.plan_id).args.args.settings.stream_exposure_ms = 99;
  const alteredDecision = await userCall(alice, `/api/proposals/${p2.public_id}/decision`, { decision: "approve", digest: p2.digest });
  assert.ok([200, 409].includes(alteredDecision.status));
  await waitFor(() => ["cancelled", "invalidated"].includes(app.store.userProposal({ issuer: "urn:luminos:test", subject: "alice" }, p2.public_id).status));
  assert.equal(service.plans.tokenFor(second.data.plan_id), null, "a changed plan never receives a token");
  assert.equal(executed(), 1);

  const offline = await prepare(a);
  const waiting = await waitFor(async () => (await (await userCall(alice, "/api/proposals")).json()).proposals.find((p) => p.proposal_id === offline.data.plan_id));
  assert.equal((await userCall(alice, `/api/proposals/${waiting.public_id}/decision`, { decision: "approve", digest: waiting.digest })).status, 200);
  const offlineToken = await waitFor(() => service.plans.tokenFor(offline.data.plan_id)?.token);
  const port = app.server.address().port;
  await new Promise((resolve) => app.server.close(resolve));
  try {
    const unavailable = await service.toolbox.call("execute_plan", {
      plan_id: offline.data.plan_id, approval_token: offlineToken, expected_revision: offline.data.expected_revision,
    }, ctx(a));
    assert.equal(unavailable.ok, false, "A disconnected rig cannot turn an already delivered token into a claim.");
    assert.equal(executed(), 1);
  } finally {
    app.server.listen(port, "127.0.0.1");
    await once(app.server, "listening");
  }

  const third = await prepare(a);
  const p3 = await waitFor(async () => (await (await userCall(alice, "/api/proposals")).json()).proposals.find((p) => p.proposal_id === third.data.plan_id));
  assert.equal((await userCall(alice, `/api/proposals/${p3.public_id}/decision`, { decision: "approve", digest: p3.digest })).status, 200);
  const token3 = await waitFor(() => service.plans.tokenFor(third.data.plan_id)?.token);
  assert.equal((await userCall(alice, `/api/sessions/${p3.session_id}/close`, {})).status, 200);
  const afterClose = await service.toolbox.call("execute_plan", { plan_id: third.data.plan_id, approval_token: token3, expected_revision: third.data.expected_revision }, ctx(a));
  assert.equal(afterClose.ok, false, "closing the owner session prevents an already delivered approval from running");
  assert.equal(executed(), 1);
  await waitFor(() => service.ownerApprovals.status().status === "closed");

  // Unpaired, the rig decides alone - an emulated plan runs at once again.
  const unpaired = await prepare(a);
  assert.equal(unpaired.ok, true);
  assert.ok(service.plans.get(unpaired.data.plan_id).auto, "emulated devices only, nobody paired: no approval needed");

  // Pair again in the same Luminos session, then end the pairing at the rig.
  const again = await (await local("/assistant/owner/pair", {})).json();
  assert.match(again.code, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await userCall(alice, "/api/pair", { code: again.code })).status, 200);
  await waitFor(() => service.ownerApprovals.status().status === "active");
  const waitingPlan = await prepare(a);
  const waitingProposal = await waitFor(() => listed(alice, waitingPlan.data.plan_id));
  const ended = await (await local("/assistant/owner/unpair", {})).json();
  assert.equal(ended.status, "closed");
  const afterUnpair = (await (await userCall(alice, `/api/proposals/${waitingProposal.public_id}`)).json()).proposal;
  assert.equal(afterUnpair.status, "cancelled", "ending the pairing takes the portal's copies back");
  assert.equal(service.plans.get(waitingPlan.data.plan_id).status, "pending", "the plan itself waits for the rig");

  const bobPlan = await secondInstrument.service.toolbox.call("prepare_camera_settings", {
    camera: "Emulated Camera", settings: { stream_exposure_ms: 80 },
  }, ctx(b));
  assert.equal(bobPlan.ok, true);
  const bobProposal = await waitFor(async () => (await (await userCall(bob, "/api/proposals")).json()).proposals.find((p) => p.proposal_id === bobPlan.data.plan_id));
  assert.equal(bobProposal.status, "pending", "Closing Alice's session leaves Bob's running session active.");
  await secondInstrument.service.ownerApprovals.closeCurrent();
  const closed = await (await userCall(bob, "/api/proposals/" + bobProposal.public_id)).json();
  assert.equal(closed.proposal.status, "cancelled", "Ending the rig session cancels pending owner reviews.");
});
