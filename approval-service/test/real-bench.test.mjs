/* This opt-in test boots only a disposable Camera_Emulator rig. It uses the
 * actual MATLAB dispatcher, relay, acquisition assistant, and LabNode API. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createApp } from "../src/server.mjs";
import { readConfig } from "../src/config.mjs";
import { secret } from "../src/canonical.mjs";

const enabled = process.env.LUMINOS_RUN_BENCH_INTEGRATION === "1";
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = process.env.LUMINOS_PRIVATE_REPO || path.resolve(here, "../../../luminos-private");
const agentRoot = path.join(repo, "src/assistant/agentd");
const fixtures = path.join(repo, "tests/owner_approval");
const mod = (file) => import(pathToFileURL(path.join(agentRoot, file)).href);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, limit = 10_000) {
  const deadline = Date.now() + limit;
  do {
    const value = await fn();
    if (value) return value;
    await sleep(100);
  } while (Date.now() < deadline);
  throw new Error("Timed out waiting for " + label + ".");
}
async function checkFree(port) {
  const listener = createServer();
  listener.listen(port, "127.0.0.1");
  try { await once(listener, "listening"); }
  catch { throw new Error("Test requires free loopback port " + port + "."); }
  await new Promise((resolve) => listener.close(resolve));
}

test("owner decisions reach the real MATLAB emulator and the LabNode rule gate", { skip: !enabled, timeout: 190_000 }, async (t) => {
  await Promise.all([checkFree(3009), checkFree(3010), checkFree(49137)]);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "luminos-approval-integration-"));
  const localKey = secret(), rigKey = secret(), testKey = secret(), rigId = "rig_emulator_fixture";
  const env = {
    ...process.env,
    LABNODE_ROOT: path.join(tmp, "labnode"),
    LUMINOS_APPROVAL_MODE: "emulator",
    LUMINOS_APPROVAL_LOCAL_KEY: localKey,
    LUMINOS_APPROVAL_TEST_REPO: repo,
    LUMINOS_APPROVAL_TEST_FOLDER: tmp,
    LUMINOS_APPROVAL_TEST_FIXTURES: fixtures,
    LUMINOS_AGENTD_PORT: "49137",
  };
  const children = [];
  let service;
  const boot = (name, command, args, cwd, extra = {}) => {
    const log = path.join(tmp, name + ".log");
    const fd = openSync(log, "w");
    const process = spawn(command, args, { cwd, env: { ...env, ...extra }, stdio: ["ignore", fd, fd], windowsHide: true });
    closeSync(fd);
    const stop = new Promise((resolve) => {
      process.once("exit", resolve);
      process.once("error", resolve);
    });
    const part = { process, log, stop };
    children.push(part);
    return part;
  };
  const ready = (file, part) => {
    if (existsSync(file)) return true;
    if (!part.process.pid || part.process.exitCode !== null) throw new Error(readFileSync(part.log, "utf8"));
    return false;
  };
  t.after(async () => {
    try {
      // MATLAB shuts down the process listening on its agentd port. Close
      // the service in this test process before telling the emulator to exit.
      await service?.close();
    } finally {
      writeFileSync(path.join(tmp, "stop"), "");
      for (const [index, part] of children.entries()) {
        if (index === 1) part.process.kill(); // relay
        await Promise.race([part.stop, sleep(5000)]);
        if (part.process.exitCode === null) part.process.kill();
      }
    }
  });

  writeFileSync(path.join(tmp, "Approval_Test_Rig.json"), JSON.stringify({
    objectType: "Rig_Initializer", dataDirectory: tmp, tabs: ["Main"], devices: [
      { deviceType: "Camera_Emulator", name: "Simulated_Cam", hsync_rate: 100000 },
    ],
  }));
  const node = boot("labnode", process.env.LUMINOS_APPROVAL_TEST_PYTHON || "python",
    [path.join(fixtures, "labnode_fixture.py")], repo);
  const portFile = path.join(tmp, "labnode.port");
  await waitFor(() => ready(portFile, node), "LabNode");
  const labnodePort = Number(readFileSync(portFile, "utf8"));
  const relayRoot = path.join(repo, "src/User_Interface/relay");
  boot("relay", process.execPath, ["--input-type=module", "-e",
    'import { Data_Relay } from "./modules/Data_Relay.js"; new Data_Relay(3010, 3009, { localOnly: true });'], relayRoot);
  const matlab = boot("matlab", process.env.MATLAB_EXE || "matlab", [
    ...(process.platform === "win32" ? ["-wait"] : []),
    "-batch", "addpath(getenv('LUMINOS_APPROVAL_TEST_FIXTURES')); owner_approval_fixture",
    "-logfile", path.join(tmp, "matlab-session.log"),
  ], repo, { LUMINOS_LABNODE_PORTS: String(labnodePort) });
  await waitFor(() => ready(path.join(tmp, "matlab.ready"), matlab), "MATLAB emulator", 90_000);

  const portalConfig = readConfig({
    NODE_ENV: "test", APPROVAL_AUTH_MODE: "test", APPROVAL_TEST_AUTH: "loopback-tests-only",
    APPROVAL_TEST_KEY: testKey, APPROVAL_HOST: "127.0.0.1", APPROVAL_BASE_URL: "http://127.0.0.1:3015",
    APPROVAL_DATABASE: ":memory:", APPROVAL_RIG_CREDENTIALS: JSON.stringify({ [rigId]: rigKey }),
  });
  const portal = createApp(portalConfig);
  portal.server.listen(0, "127.0.0.1");
  await once(portal.server, "listening");
  const origin = "http://127.0.0.1:" + portal.server.address().port;
  portalConfig.base = origin;
  t.after(async () => { await new Promise((r) => portal.server.close(r)); portal.store.close(); });

  const { startTestService, testConfig } = await mod("test/helpers.ts");
  const { ClaudeRunner } = await mod("src/runners/claude.ts");
  const config = testConfig("http://127.0.0.1:3009");
  process.env.FAKE_CLAUDE_LOG = path.join(tmp, "fake-runner.jsonl");
  const runner = new ClaudeRunner({ command: process.execPath, prefixArgs: [path.join(agentRoot, "test/fake_claude.mjs")] });
  const agent = await startTestService(config.relayUrl, {
    runners: [runner], matlabTimeoutMs: 20000, port: 49137, dataDir: path.join(tmp, "agentd"),
    remote: { ...config.remote, labnodePort },
    approvals: { url: origin, rigId, rigKey, localKey, rigName: "Emulator fixture", pollMs: 500 },
  });
  service = agent.service;
  const { base } = agent;
  const sendDecision = service.labnode.applyOwnerDecision.bind(service.labnode);
  const sentDecisions = new Map();
  service.labnode.applyOwnerDecision = (id, proof) => {
    sentDecisions.set(id, proof);
    return sendDecision(id, proof);
  };
  const callMatlab = (method, input) => service.bridge.callAppMethod(method, [JSON.stringify(input)], { timeoutMs: 15_000 });
  const context = await callMatlab("assistant_owner_session", {});
  assert.match(context.data.experiment_id, /^rigsession_[a-f0-9]{32}$/);
  assert.equal(context.data.mode, "emulator");
  const local = (url, body) => fetch(base + url, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Luminos-Assistant": "1", Origin: "http://localhost:3000" },
    body: JSON.stringify(body),
  });
  const created = await (await local("/assistant/runs", { provider: "claude", mode: "operate", message: "Test emulated camera" })).json();
  const runId = created.run.id, ctx = { mode: "operate", client: "emulator-test", runId };
  const login = await fetch(origin + "/__test/login", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Luminos-Test-Key": testKey }, body: JSON.stringify({ subject: "owner" }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0], csrf = (await login.json()).csrf;
  const web = (url, data) => fetch(origin + url, {
    method: data ? "POST" : "GET",
    headers: { Cookie: cookie, ...(data ? { "Content-Type": "application/json", "X-CSRF-Token": csrf, Origin: origin } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  const proposal = (match) => waitFor(async () =>
    (await (await web("/api/proposals")).json()).proposals.find(match), "the published proposal");
  const approve = async (p) => {
    const response = await web("/api/proposals/" + p.public_id + "/decision", { decision: "approve", digest: p.digest });
    assert.equal(response.status, 200, await response.text());
  };
  const outcome = (p, expected) => waitFor(async () => {
    const row = (await (await web("/api/proposals/" + p.public_id)).json()).proposal;
    if (row?.execution_status && row.execution_status !== "started") {
      assert.equal(row.execution_status, expected, JSON.stringify(row.execution_outcome));
      return row.execution_outcome;
    }
  }, "the execution outcome", 25_000);
  const readExposure = async () => {
    const state = await service.toolbox.call("get_camera_state", { camera: "Simulated_Cam" }, ctx);
    assert.equal(state.ok, true, JSON.stringify(state));
    return state.data.cameras[0].settings.stream_exposure_ms;
  };
  const ordinary = await service.toolbox.call("prepare_camera_settings", {
    camera: "Simulated_Cam", settings: { stream_exposure_ms: 35 },
  }, ctx);
  assert.equal(ordinary.ok, true, JSON.stringify(ordinary));
  assert.equal(ordinary.data.status, "executed");
  assert.equal(await readExposure(), 35);

  const pairing = await (await local("/assistant/owner/pair", {})).json();
  assert.equal((await web("/api/pair", { code: pairing.code })).status, 200);
  await waitFor(() => service.ownerApprovals.status().status === "active", "owner pairing");
  const startingExposure = await readExposure();
  const prepared = await service.toolbox.call("prepare_camera_settings", {
    camera: "Simulated_Cam", settings: { stream_exposure_ms: 73 },
    review_reason: "Check the preview at a longer exposure.",
  }, ctx);
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.data.status, "pending");
  const plan = service.plans.get(prepared.data.plan_id);
  assert.equal(plan.experiment_id, context.data.experiment_id);
  // A claim that is not the owner's is refused.
  await assert.rejects(callMatlab("assistant_run_action", {
    ...plan.args, expected_revision: plan.expected_revision, owner_proof: { payload: "{}", signature: "0".repeat(64) },
  }), { identifier: "Assistant:OwnerApprovalInvalid" });
  const p = await proposal((row) => row.proposal_id === plan.plan_id);
  assert.equal(p.payload.plan.reason, "Check the preview at a longer exposure.");
  assert.equal(p.status, "pending");
  assert.equal(await readExposure(), startingExposure, "The emulator keeps its current exposure while the portal plan is pending.");
  await approve(p);
  const token = await waitFor(() => service.plans.tokenFor(plan.plan_id)?.token, "the local approval token");
  const done = await service.toolbox.call("execute_plan", { plan_id: plan.plan_id, approval_token: token, expected_revision: plan.expected_revision }, ctx);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(await readExposure(), 73, "MATLAB reported the approved emulated camera setting.");
  await outcome(p, "succeeded");

  // Decided at the rig first: the portal's copy is withdrawn, the plan runs.
  const atRig = await service.toolbox.call("prepare_camera_settings", {
    camera: "Simulated_Cam", settings: { stream_exposure_ms: 74 },
  }, ctx);
  assert.equal(atRig.ok, true, JSON.stringify(atRig));
  const atRigProposal = await proposal((row) => row.proposal_id === atRig.data.plan_id);
  assert.ok([200, 202].includes((await local(`/assistant/plans/${atRig.data.plan_id}/approve`, {})).status));
  await waitFor(async () => {
    const row = (await (await web("/api/proposals/" + atRigProposal.public_id)).json()).proposal;
    return row.status === "cancelled" && row.withdraw_reason === "decided_at_rig";
  }, "the portal copy withdrawn");
  const atRigToken = service.plans.tokenFor(atRig.data.plan_id).token;
  const ran = await service.toolbox.call("execute_plan", { plan_id: atRig.data.plan_id, approval_token: atRigToken, expected_revision: atRig.data.expected_revision }, ctx);
  assert.equal(ran.ok, true, JSON.stringify(ran));
  const after = await service.toolbox.call("get_camera_state", { camera: "Simulated_Cam" }, ctx);
  assert.match(JSON.stringify(after.data), /"stream_exposure_ms":74/, "the rig's approval ran without the portal");

  const proposeRule = async (threshold) => {
    const request = await callMatlab("owner_approval_probe_js", { op: "propose", threshold });
    assert.equal(request.status, "awaiting_approval", JSON.stringify(request));
    return proposal((row) => row.payload.plan.labnode_proposal_id === request.proposal_id);
  };
  // A rule change approved in the portal, applied once.
  const rule = await proposeRule(5);
  await approve(rule);
  await outcome(rule, "succeeded");
  const ruleId = rule.payload.plan.labnode_proposal_id;
  assert.equal((await sendDecision(ruleId, sentDecisions.get(ruleId))).changed, false);
  assert.deepEqual(await callMatlab("owner_approval_probe_js", { op: "state" }), { threshold: 5, applied: 1 });

  // One approved at the rig (the device tab, through LabNode): applied by the
  // rig's own path, and the portal's copy withdrawn.
  const tabRule = await proposeRule(6);
  const direct = await fetch("http://127.0.0.1:" + labnodePort + "/api/assistant/proposals/decide", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: tabRule.payload.plan.labnode_proposal_id, decision: "approve", via: "tab" }),
  });
  assert.equal((await direct.json()).ok, true, "the rig's approval always works");
  await waitFor(async () => {
    const state = await callMatlab("owner_approval_probe_js", { op: "state" });
    return state.threshold === 6 && state.applied === 2;
  }, "the rig-approved rule applied", 25_000);
  await waitFor(async () => {
    const row = (await (await web("/api/proposals/" + tabRule.public_id)).json()).proposal;
    return row.status === "cancelled" && row.withdraw_reason === "decided_at_rig";
  }, "the portal copy of the rule withdrawn");

  // The run changed as a whole before the owner decided: stale.
  const stale = await proposeRule(8);
  await callMatlab("owner_approval_probe_js", { op: "advance" });
  await approve(stale);
  const reason = await outcome(stale, "failed");
  assert.match(reason.message, /run ended, was stopped or replaced, or the approved rule arguments changed/i);
  assert.deepEqual(await callMatlab("owner_approval_probe_js", { op: "state" }), { threshold: 6, applied: 2 });
});
