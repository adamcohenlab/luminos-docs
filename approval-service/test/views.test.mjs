import { test } from "node:test";
import assert from "node:assert/strict";
import { digest } from "../src/canonical.mjs";
import * as views from "../src/views.mjs";

// Payloads shaped as agentd's ownerApproval.ts planPayload and rulePayload publish them.
const who = { name: "Alice", csrf: "csrf-token" };
const expiry = new Date(Date.now() + 600_000).toISOString();
const top = { rig_id: "rig_bench_001", session_id: "session_" + "a".repeat(32), experiment_id: "rigsession_" + "a".repeat(32), expires_at: expiry };
const row = (payload) => ({ public_id: "apr_" + "c".repeat(32), proposal_id: payload.proposal_id, session_id: payload.session_id,
  rig_name: "Bench rig", status: "pending", created_at: Date.now(), expires_at: Date.parse(expiry), digest: digest(payload), payload });
const cameraPlan = { ...top, kind: "assistant_plan", proposal_id: "plan_123456789abc", plan: {
  plan_id: "plan_123456789abc", capability: "prepare_camera_settings", title: "Small SNR tweak",
  preview: { summary: "Only a small SNR tweak.", changes: [{ device: "Simulated_Cam", setting: "stream exposure", from: "20", to: "73", units: "ms", to_value: 73 }],
    devices: ["Simulated_Cam"], risks: [], warnings: ["Frames get brighter."] },
  args: { action: "camera.settings", args: { camera: "Simulated_Cam", settings: { stream_exposure_ms: 73 } } },
  execute_function: "assistant_run_action", execution: "sync", expected_revision: "camera-rev1", mode: "operate",
  run_id: "run_1", client: "test-agent", created: new Date().toISOString(), owner_emulated: true, reason: "Trust me, a tiny SNR change.",
} };
const rule = { ...top, kind: "labnode_rule", proposal_id: "rule_" + "b".repeat(32), plan: {
  labnode_proposal_id: "P1234", title: "Small SNR tweak (P1234)", reason: "Raise the threshold to cut false events.", client: "the Luminos assistant",
  preview: { summary: "Bench rig - the Luminos assistant asks a small SNR tweak", changes: [{ key: "threshold", from: 5, to: 8 }],
    devices: ["Slice_Map_Run"], risks: ["Changes the rules for the named experiment."], warnings: [] },
  run_id: "run_42", expected_revision: "queue_rev_9", context: { run_id: "run_42", run_revision: "queue_rev_9" },
  requested_by: { node: "bench-pc", role: "acquisition", name: "the Luminos assistant" },
  args: { device: "Slice_Map_Run", tool: "set_rules", args: { threshold: 8 } },
} };
const LABEL = "Assistant's description (not verified by the rig's signature)";
const signedPart = (html) => {
  const at = html.indexOf(LABEL);
  assert.ok(at > 0, "the unsigned description is labeled");
  return html.slice(0, at);
};

test("a camera plan's headline comes from its signed action, device and values", () => {
  const html = views.proposal(who, row(cameraPlan));
  assert.ok(html.includes("<h1>camera.settings on Simulated_Cam</h1>"));
  assert.ok(html.includes("settings.stream_exposure_ms → 73"));
  assert.ok(html.includes("camera-rev1") && html.includes(top.experiment_id));
  const above = signedPart(html);
  for (const unsigned of ["SNR", "Trust me", "Frames get brighter", "test-agent"]) assert.ok(!above.includes(unsigned), unsigned);
  assert.ok(html.includes("Small SNR tweak") && html.includes("Simulated_Cam stream exposure: 20 → 73 ms"), "unsigned text stays, below");
  const card = views.proposalCard(row(cameraPlan));
  assert.ok(card.includes("<h3>camera.settings on Simulated_Cam</h3>") && !card.includes("SNR"));
});

test("a rule change's headline shows the signed device, tool and from → to changes", () => {
  const html = views.proposal(who, row(rule));
  assert.ok(html.includes("<h1>Rule change on Slice_Map_Run · set_rules</h1>"));
  const above = signedPart(html);
  assert.ok(above.includes("threshold: 5 → 8"));
  assert.ok(above.includes("run_42") && above.includes("queue_rev_9"));
  assert.ok(above.includes("the Luminos assistant (acquisition) on bench-pc"));
  assert.ok(above.includes("Raise the threshold to cut false events."), "the rule's reason is in MATLAB's signed request");
  assert.ok(!above.includes("SNR") && !above.includes("Changes the rules for the named experiment."));
  assert.ok(html.includes("Small SNR tweak (P1234)"));
  const card = views.proposalCard(row(rule));
  assert.ok(card.includes("<h3>Rule change on Slice_Map_Run · set_rules</h3>") && card.includes("threshold: 5 → 8") && !card.includes("SNR"));
});

test("a request decided or withdrawn at the rig, or a refused decision, says why on its page and its card", () => {
  const at = Date.now();
  const cases = [
    [{ status: "cancelled", withdrawn_at: at, withdraw_reason: "decided_at_rig", rig_status: "approved" }, "Decided at the rig (approved). Nothing to do here."],
    [{ status: "invalidated", decided_at: at - 1, withdrawn_at: at, withdraw_reason: "decided_at_rig", rig_status: "rejected" },
      "Decided at the rig (rejected). Your decision arrived after that; it did not count."],
    [{ status: "cancelled", withdrawn_at: at, withdraw_reason: "unpaired" }, "Withdrawn: the pairing with the rig ended. Nothing to do here."],
    [{ status: "cancelled", withdrawn_at: at, withdraw_reason: "changed" }, "Withdrawn by the rig because the request changed."],
    [{ status: "cancelled", withdrawn_at: at }, "Withdrawn by the rig."],
    [{ status: "invalidated", decided_at: at, delivery_status: "invalidated", ack_reason: "not_pending" }, "Your decision arrived after it was decided at the rig; it did not count."],
    [{ status: "invalidated", decided_at: at, delivery_status: "invalidated", ack_reason: "decided_at_rig" }, "Your decision arrived after it was decided at the rig; it did not count."],
    [{ status: "invalidated", decided_at: at, delivery_status: "invalidated", ack_reason: null }, "The rig did not accept this decision."],
  ];
  for (const [fields, note] of cases) {
    const p = { ...row(cameraPlan), ...fields };
    assert.equal(views.rigNote(p), note);
    assert.ok(views.proposal(who, p).includes(`<p class="notice">${note}</p>`), note);
    assert.ok(views.proposalCard(p).includes(note), note);
  }
  assert.equal(views.rigNote(row(cameraPlan)), null);
  assert.ok(!views.proposal(who, row(cameraPlan)).includes('class="notice"'));
  assert.equal(views.rigNote({ ...row(cameraPlan), status: "cancelled" }), null, "cancelled before reasons were recorded");
});

test("signed values are escaped, long change lists are summarized, unknown types get no headline from their text", () => {
  const hostile = structuredClone(rule);
  hostile.plan.args.device = "<img src=x onerror=alert(1)>";
  hostile.plan.preview.changes = ["a", "b", "c", "d", "e"].map((key, i) => ({ key, from: i, to: `<b>${i}</b>` }));
  const html = views.proposal(who, row(hostile));
  assert.ok(!html.includes("<img") && !html.includes("<b>0</b>"));
  assert.ok(html.includes("Rule change on &lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(html.includes("+2 more"));
  const unknown = { ...top, proposal_id: "plan_unknown_kind", plan: { title: "Harmless", args: { x: 1 } } };
  const page = views.proposal(who, row(unknown));
  assert.ok(page.includes("<h1>Request plan_unknown_kind</h1>"));
  assert.ok(signedPart(page).includes("none of its fields is known to be covered"));
  assert.ok(!signedPart(page).includes("Harmless"));
});
