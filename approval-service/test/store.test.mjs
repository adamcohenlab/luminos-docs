import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store, Refusal } from "../src/store.mjs";
import { digest, hash, secret } from "../src/canonical.mjs";

const rig = "rig_test_001";
const alice = { issuer: "https://cilogon.org", subject: "alice", name: "Alice" };
const bob = { issuer: "https://cilogon.org", subject: "bob", name: "Bob" };

function setup() {
  let now = Date.now();
  const store = new Store(":memory:", () => now);
  const code = secret(), session = "session_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", run = "run_alice_123";
  store.createPairing(rig, { session_id: session, run_id: run, pairing_hash: hash(code) });
  store.pair(alice, code);
  const expires = new Date(now + 120_000).toISOString();
  const payload = { rig_id: rig, session_id: session, proposal_id: "plan_123456789abc", expires_at: expires,
    plan: { run_id: run, title: "Move stage", args: { x: 3 }, expected_revision: "rev1", preview: { risks: ["moves"] } } };
  const proposal = store.submit(rig, { session_id: session, proposal_id: payload.proposal_id, payload, digest: digest(payload), expires_at: expires });
  return { store, code, session, payload, proposal, advance: (ms) => { now += ms; } };
}

test("pairing establishes an immutable issuer/subject owner and cannot be reused", () => {
  const f = setup();
  assert.deepEqual(f.store.rigSession(rig, f.session).owner, { issuer: alice.issuer, subject: alice.subject, name: "Alice" });
  assert.throws(() => f.store.pair(bob, f.code), Refusal);
  assert.equal(f.store.listSessions(alice).length, 1);
  assert.equal(f.store.listSessions(bob).length, 0);
  f.store.close();
});

test("ownership is enforced on reads and decisions; digest and decision are single use", () => {
  const f = setup(), id = f.proposal.public_id;
  assert.equal(f.store.listProposals(alice).length, 1);
  assert.equal(f.store.listProposals(bob).length, 0);
  assert.throws(() => f.store.userProposal(bob, id), (e) => e.status === 404);
  assert.throws(() => f.store.decide(bob, id, "approve", digest(f.payload)), (e) => e.status === 404);
  assert.throws(() => f.store.decide(alice, id, "approve", "0".repeat(64)), (e) => e.status === 409);
  assert.equal(f.store.decide(alice, id, "approve", digest(f.payload)).status, "approved");
  assert.throws(() => f.store.decide(alice, id, "approve", digest(f.payload)), (e) => e.status === 409);
  const decision = f.store.decisions(rig)[0];
  assert.throws(() => f.store.ack("rig_wrong_001", decision.decision_id, decision.digest, "consumed"), (e) => e.status === 404);
  f.store.ack(rig, decision.decision_id, decision.digest, "consumed");
  assert.equal(f.store.ack(rig, decision.decision_id, decision.digest, "consumed").changed, false);
  assert.equal(f.store.authorize(rig, f.session, f.payload.proposal_id, decision.digest).valid, true);
  assert.throws(() => f.store.authorize(rig, f.session, f.payload.proposal_id, decision.digest), (e) => e.status === 409);
  f.store.outcome(rig, f.payload.proposal_id, decision.digest, "started", null);
  f.store.outcome(rig, f.payload.proposal_id, decision.digest, "succeeded", { frames: 5 });
  const stored = f.store.userProposal(alice, id);
  assert.equal(stored.execution_status, "succeeded");
  assert.deepEqual(stored.execution_outcome, { frames: 5 });
  f.store.close();
});

test("tampering, expiry and session closure prevent authorization", () => {
  const f = setup(), id = f.proposal.public_id;
  const altered = structuredClone(f.payload);
  altered.plan.args.x = 9;
  assert.throws(() => f.store.submit(rig, { session_id: f.session, proposal_id: altered.proposal_id,
    payload: altered, digest: digest(f.payload), expires_at: altered.expires_at }), (e) => e.status === 400);
  f.store.decide(alice, id, "approve", digest(f.payload));
  const decision = f.store.decisions(rig)[0];
  f.store.ack(rig, decision.decision_id, decision.digest, "consumed");
  f.store.closeSession(alice, f.session);
  assert.throws(() => f.store.authorize(rig, f.session, f.payload.proposal_id, decision.digest), (e) => e.status === 403);
  f.store.close();

  const g = setup();
  g.advance(121_000);
  assert.throws(() => g.store.decide(alice, g.proposal.public_id, "approve", digest(g.payload)), (e) => e.status === 409);
  assert.equal(g.store.userProposal(alice, g.proposal.public_id).status, "expired");
  g.store.close();
});

test("a pairing expires and an unpaired session cannot publish a proposal", () => {
  let now = Date.now();
  const store = new Store(":memory:", () => now), code = secret();
  store.createPairing(rig, { session_id: "session_expired_123", run_id: "run_expired_123", pairing_hash: hash(code) });
  now += 300_001;
  assert.throws(() => store.pair(alice, code), (e) => e.status === 404);
  store.close();
});

test("pairing records the owner's display name and email for the rig", () => {
  const store = new Store(":memory:"), code = secret(), session = "session_named_owner_1";
  store.createPairing(rig, { session_id: session, run_id: "run_named_owner", pairing_hash: hash(code) });
  assert.equal(store.rigSession(rig, session).owner, null);
  const web = store.makeWebSession({ ...alice, email: " alice@university.edu " }, Date.now() + 60_000);
  const who = store.webSession(web.token);
  assert.equal(who.email, "alice@university.edu");
  store.pair(who, code);
  assert.deepEqual(store.rigSession(rig, session).owner,
    { issuer: alice.issuer, subject: alice.subject, name: "Alice", email: "alice@university.edu" });
  store.close();
});

test("cleanup removes expired sign-ins, web sessions and pairing codes, and expires proposals", () => {
  const f = setup();
  const live = f.store.makeWebSession(bob, Date.now() + 3_600_000), old = f.store.makeWebSession(bob, Date.now() + 60_000);
  f.store.createAuthTransaction();
  const pairing = secret(), waiting = "session_waiting_for_code";
  f.store.createPairing(rig, { session_id: waiting, run_id: "run_waiting_123", pairing_hash: hash(pairing) });
  const count = (table) => f.store.db.prepare("SELECT count(*) AS n FROM " + table).get().n;
  assert.deepEqual(f.store.cleanup(), { auth_transactions: 0, web_sessions: 0, pairing_codes: 0, proposals: 0 });
  f.advance(10 * 60_000 + 1);
  assert.deepEqual(f.store.cleanup(), { auth_transactions: 1, web_sessions: 1, pairing_codes: 1, proposals: 1 });
  assert.equal(count("auth_transactions"), 0);
  assert.equal(f.store.webSession(old.token), null);
  assert.equal(f.store.webSession(live.token).subject, "bob");
  assert.equal(f.store.db.prepare("SELECT status FROM proposals").get().status, "expired");
  const row = f.store.db.prepare("SELECT status, pairing_hash FROM rig_sessions WHERE id = ?").get(waiting);
  assert.deepEqual({ ...row }, { status: "pairing", pairing_hash: null });
  assert.throws(() => f.store.pair(alice, pairing), (e) => e.status === 404);
  // The rig asks again for the same session, with the old or a new code, and pairing works.
  const again = secret();
  f.store.createPairing(rig, { session_id: waiting, run_id: "run_waiting_123", pairing_hash: hash(again) });
  assert.equal(f.store.pair(alice, again).id, waiting);
  f.store.close();
});

test("live sign-in attempts are capped; expired ones stop counting", () => {
  let now = Date.now();
  const store = new Store(":memory:", () => now, { maxAuthTransactions: 3 });
  for (let i = 0; i < 3; i++) store.createAuthTransaction();
  assert.throws(() => store.createAuthTransaction(), (e) => e.status === 503 && e.retryAfter > 0);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM auth_transactions").get().n, 3);
  now += 10 * 60_000 + 1;
  const tx = store.createAuthTransaction();
  assert.ok(store.takeAuthTransaction(tx.token));
  store.close();
});

test("a database from before owner names upgrades, and its owner has a null name", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "luminos-approvals-")), file = path.join(dir, "old.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const old = new DatabaseSync(file);
  for (const name of ["001_initial.sql", "002_experiment_sessions.sql", "003_sign_in_return.sql"]) {
    old.exec(readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8"));
  }
  old.exec(`PRAGMA user_version = 3; INSERT INTO rig_sessions(id,rig_id,run_id,rig_name,owner_issuer,owner_subject,status,pairing_expires,created_at)
    VALUES('session_from_before_004','${rig}','run_before_004','Old rig','https://cilogon.org','alice','active',0,0)`);
  old.close();
  const store = new Store(file);
  assert.equal(store.db.prepare("PRAGMA user_version").get().user_version, 6);
  assert.deepEqual(store.rigSession(rig, "session_from_before_004").owner, { issuer: "https://cilogon.org", subject: "alice", name: null });
  store.close();
});

// A proposal in an existing session; conversation scope unless experiment is given.
function propose(store, session, suffix, { run = "run_alice_123", experiment = null, now = Date.now() } = {}) {
  const expires = new Date(now + 120_000).toISOString();
  const payload = { rig_id: rig, session_id: session, proposal_id: "plan_" + suffix.repeat(12), expires_at: expires,
    ...(experiment ? { kind: "assistant_plan", experiment_id: experiment } : {}),
    plan: { run_id: run, title: "Move stage", args: { action: "stage.move", args: { x: 3 } }, expected_revision: "rev1" } };
  const proposal = store.submit(rig, { session_id: session, proposal_id: payload.proposal_id, payload, digest: digest(payload), expires_at: expires });
  return { payload, id: proposal.public_id, created: proposal.created };
}

test("withdraw records the rig's reason and status; a client that sends neither still works", () => {
  const f = setup();
  const withdraw = (p, options) => f.store.withdraw(rig, f.session, p.proposal_id, digest(p), options);
  assert.throws(() => withdraw(f.payload, { reason: "bored" }), (e) => e.status === 400);
  assert.throws(() => withdraw(f.payload, { reason: "decided_at_rig", rigStatus: "Approved!" }), (e) => e.status === 400);
  assert.throws(() => withdraw(f.payload, { reason: "decided_at_rig", rigStatus: "a".repeat(21) }), (e) => e.status === 400);
  assert.equal(f.store.userProposal(alice, f.proposal.public_id).status, "pending", "a refused withdrawal changes nothing");
  assert.deepEqual(withdraw(f.payload, { reason: "decided_at_rig", rigStatus: "approved" }), { changed: true, status: "cancelled" });
  let stored = f.store.userProposal(alice, f.proposal.public_id);
  assert.deepEqual([stored.status, stored.withdraw_reason, stored.rig_status], ["cancelled", "decided_at_rig", "approved"]);
  assert.ok(stored.withdrawn_at > 0);
  assert.deepEqual(withdraw(f.payload, { reason: "changed" }), { changed: false, status: "cancelled" });
  assert.equal(f.store.userProposal(alice, f.proposal.public_id).withdraw_reason, "decided_at_rig", "the first withdrawal's reason stays");
  assert.throws(() => f.store.decide(alice, f.proposal.public_id, "approve", digest(f.payload)),
    (e) => e.status === 409 && /decided at the rig/.test(e.message));

  const old = propose(f.store, f.session, "o");
  assert.deepEqual(withdraw(old.payload), { changed: true, status: "cancelled" });
  stored = f.store.userProposal(alice, old.id);
  assert.deepEqual([stored.status, stored.withdraw_reason, stored.rig_status], ["cancelled", null, null]);

  // An approval the rig has not claimed is invalidated, and never delivered.
  const approved = propose(f.store, f.session, "p");
  f.store.decide(alice, approved.id, "approve", digest(approved.payload));
  assert.deepEqual(withdraw(approved.payload, { reason: "decided_at_rig", rigStatus: "rejected" }), { changed: true, status: "invalidated" });
  assert.deepEqual(f.store.decisions(rig), []);
  f.store.close();
});

test("ack records why the rig refused a decision", () => {
  const f = setup();
  f.store.decide(alice, f.proposal.public_id, "approve", digest(f.payload));
  const decision = f.store.decisions(rig)[0];
  assert.throws(() => f.store.ack(rig, decision.decision_id, decision.digest, "invalidated", "late"), (e) => e.status === 400);
  assert.throws(() => f.store.ack(rig, decision.decision_id, decision.digest, "consumed", "not_pending"), (e) => e.status === 400);
  assert.deepEqual(f.store.ack(rig, decision.decision_id, decision.digest, "invalidated", "not_pending"), { changed: true });
  const stored = f.store.userProposal(alice, f.proposal.public_id);
  assert.deepEqual([stored.status, stored.delivery_status, stored.ack_reason], ["invalidated", "invalidated", "not_pending"]);
  assert.equal(f.store.ack(rig, decision.decision_id, decision.digest, "invalidated").changed, false);

  const other = propose(f.store, f.session, "q");
  f.store.decide(alice, other.id, "reject", digest(other.payload));
  const second = f.store.decisions(rig)[0];
  assert.deepEqual(f.store.ack(rig, second.decision_id, second.digest, "invalidated"), { changed: true });
  assert.equal(f.store.userProposal(alice, other.id).ack_reason, null);
  f.store.close();
});

test("closing a session cancels its pending proposals as unpaired and hides its decisions from the rig", () => {
  for (const close of [(f) => f.store.closeRigSession(rig, f.session), (f) => f.store.closeSession(alice, f.session)]) {
    const f = setup();
    const rejected = propose(f.store, f.session, "r"), approved = propose(f.store, f.session, "s");
    f.store.decide(alice, rejected.id, "reject", digest(rejected.payload));
    f.store.decide(alice, approved.id, "approve", digest(approved.payload));
    assert.equal(f.store.decisions(rig).length, 2);
    const undelivered = f.store.decisions(rig, f.session);
    assert.deepEqual(close(f), { changed: true });
    assert.deepEqual(f.store.decisions(rig), []);
    assert.deepEqual(f.store.decisions(rig, f.session), []);
    for (const d of undelivered) assert.throws(() => f.store.ack(rig, d.decision_id, d.digest, "consumed"), (e) => e.status === 409);
    const row = (id) => f.store.userProposal(alice, id);
    assert.deepEqual([row(f.proposal.public_id).status, row(f.proposal.public_id).withdraw_reason], ["cancelled", "unpaired"]);
    assert.deepEqual([row(approved.id).status, row(approved.id).withdraw_reason], ["invalidated", "unpaired"]);
    assert.equal(row(rejected.id).status, "rejected", "an owner's rejection stays on record but is never delivered");
    f.store.close();
  }
});

test("an experiment pairs again under a new session id after its approval session closes", () => {
  const store = new Store(":memory:"), experiment = "rigsession_" + "e".repeat(32);
  const register = (session, code) => store.createPairing(rig, { session_id: session, scope: "experiment", experiment_id: experiment, pairing_hash: hash(code) });
  const first = "session_" + "1".repeat(32), second = "session_" + "2".repeat(32), third = "session_" + "3".repeat(32);
  const code1 = secret();
  register(first, code1);
  assert.throws(() => register(second, secret()), (e) => e.status === 409, "one open session while pairing");
  store.pair(alice, code1);
  assert.throws(() => register(second, secret()), (e) => e.status === 409, "one open session while active");
  const waiting = propose(store, first, "w", { experiment });
  const firstX = propose(store, first, "x", { experiment });

  assert.deepEqual(store.closeRigSession(rig, first), { changed: true });
  assert.throws(() => register(first, secret()), (e) => e.status === 409, "a closed session id is not reused");
  const code2 = secret();
  assert.equal(register(second, code2).session_id, second);
  store.pair(bob, code2);
  assert.equal(store.rigSession(rig, second).experiment_id, experiment);
  assert.equal(store.rigSession(rig, first).status, "closed");

  // A request still waiting at the rig is published again under the new session.
  const again = propose(store, second, "w", { experiment });
  assert.equal(again.created, true);
  assert.notEqual(again.id, waiting.id);
  assert.equal(store.userProposal(alice, waiting.id).status, "cancelled");
  assert.equal(store.userProposal(bob, again.id).status, "pending");
  assert.throws(() => propose(store, first, "z", { experiment }), (e) => e.status === 403, "the closed session cannot publish");

  // Executed once in the second session, the id is never offered again.
  const moved = propose(store, second, "x", { experiment });
  store.decide(bob, moved.id, "approve", digest(moved.payload));
  const decision = store.decisions(rig, second)[0];
  store.ack(rig, decision.decision_id, decision.digest, "consumed");
  store.authorize(rig, second, moved.payload.proposal_id, decision.digest);
  store.outcome(rig, moved.payload.proposal_id, decision.digest, "succeeded", { ok: true });
  assert.equal(store.userProposal(bob, moved.id).execution_status, "succeeded");
  assert.equal(store.userProposal(alice, firstX.id).execution_status, null, "the outcome lands on the claimed row only");

  assert.deepEqual(store.closeSession(bob, second), { changed: true }, "the owner may end it on the portal too");
  const code3 = secret();
  register(third, code3);
  assert.throws(() => propose(store, third, "x", { experiment }), (e) => e.status === 403, "not paired yet");
  store.pair(alice, code3);
  assert.throws(() => propose(store, third, "x", { experiment }), (e) => e.status === 409, "a claimed id is not published again");
  assert.equal(propose(store, third, "w", { experiment }).created, true);
  store.close();
});

test("a version 4 database upgrades with its sessions, proposals and references intact", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "luminos-approvals-")), file = path.join(dir, "v4.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const old = new DatabaseSync(file);
  for (const name of ["001_initial.sql", "002_experiment_sessions.sql", "003_sign_in_return.sql", "004_owner_name_and_cleanup.sql"]) {
    old.exec(readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8"));
  }
  const now = Date.now();
  old.exec(`PRAGMA user_version = 4;
    INSERT INTO rig_sessions(id,rig_id,run_id,rig_name,owner_issuer,owner_subject,status,pairing_expires,created_at,closed_at,owner_name)
      VALUES('session_closed_before_005','${rig}','run_upgraded_123','Old rig','https://cilogon.org','alice','closed',0,0,1,'Alice');
    INSERT INTO proposals(public_id,rig_id,session_id,proposal_id,payload,digest,created_at,expires_at,status,decision_id,claimed_at)
      VALUES('apr_${"d".repeat(32)}','${rig}','session_closed_before_005','plan_upgraded_123','{}','${"0".repeat(64)}',0,${now + 60_000},'approved','dec_old',5);`);
  old.close();
  const store = new Store(file);
  try {
    assert.equal(store.db.prepare("PRAGMA user_version").get().user_version, 6);
    assert.equal(store.db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    const kept = store.userProposal(alice, "apr_" + "d".repeat(32));
    assert.deepEqual([kept.status, kept.decision_id, kept.claimed_at, kept.withdraw_reason, kept.ack_reason], ["approved", "dec_old", 5, null, null]);
    assert.equal(store.rigSession(rig, "session_closed_before_005").owner.name, "Alice");
    assert.throws(() => store.db.prepare(`INSERT INTO proposals(public_id,rig_id,session_id,proposal_id,payload,digest,created_at,expires_at,status)
      VALUES('apr_x','${rig}','session_missing','plan_x','{}','0',0,0,'pending')`).run(), /FOREIGN KEY/);
    // The closed run pairs again.
    const code = secret();
    store.createPairing(rig, { session_id: "session_after_005_upgrade", run_id: "run_upgraded_123", pairing_hash: hash(code) });
    assert.equal(store.pair(alice, code).id, "session_after_005_upgrade");
  } finally {
    store.close();
  }
});
