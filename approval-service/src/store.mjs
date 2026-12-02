import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { canonical, digest, hash, same, secret } from "./canonical.mjs";

export class Refusal extends Error {
  // retryAfter: seconds, sent as Retry-After with a 429 or 503.
  constructor(status, message, retryAfter = 0) { super(message); this.status = status; this.retryAfter = retryAfter; }
}
const bad = (message) => { throw new Refusal(400, message); };
const missing = () => { throw new Refusal(404, "Not found."); };
const conflict = (message) => { throw new Refusal(409, message); };
const id = (value, label) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,120}$/.test(value)) bad("Invalid " + label + ".");
  return value;
};
const identity = (who) => {
  if (!who || typeof who.issuer !== "string" || !who.issuer || typeof who.subject !== "string" || !who.subject) {
    throw new Refusal(401, "Sign in first.");
  }
  return who;
};
const json = (value) => JSON.parse(value);
const parseTime = (value) => {
  const n = typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(n)) bad("Invalid expiration.");
  return n;
};
// Display fields from the identity provider; neither decides ownership.
const displayName = (who) => String(who.name || "Signed-in user").slice(0, 200);
const email = (who) => typeof who.email === "string" && who.email.trim() ? who.email.trim().slice(0, 320) : null;
// Why the rig withdrew a proposal, and why it refused a delivered decision.
// Optional: older rig clients send neither.
export const WITHDRAW_REASONS = ["decided_at_rig", "changed", "unpaired", "expired"];
export const ACK_REASONS = [...WITHDRAW_REASONS, "not_pending"];
const optional = (value, check, label) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !check(value)) bad("Invalid " + label + ".");
  return value;
};

export class Store {
  // maxAuthTransactions: sign-ins that may be in progress at once; above it
  // a new sign-in is refused rather than stored.
  constructor(path, now = () => Date.now(), { maxAuthTransactions = 10_000 } = {}) {
    this.now = now;
    this.maxAuthTransactions = maxAuthTransactions;
    this.db = new DatabaseSync(path, { timeout: 5000 });
    this.db.exec("PRAGMA journal_mode = WAL;");
    const version = this.db.prepare("PRAGMA user_version").get().user_version;
    const migrations = ["001_initial.sql", "002_experiment_sessions.sql", "003_sign_in_return.sql", "004_owner_name_and_cleanup.sql",
      "005_repairing_and_rig_reasons.sql", "006_exchange.sql", "007_exchange_access.sql"];
    if (version > migrations.length) throw new Error("Database schema is newer than this service.");
    // Rebuilding a table (005) needs foreign keys off, and SQLite ignores the
    // setting inside a transaction, so it is set here and every migration is
    // checked for broken references before it commits.
    this.db.exec("PRAGMA foreign_keys = OFF");
    for (let index = version; index < migrations.length; index++) {
      this.tx(() => {
        this.db.exec(readFileSync(new URL("../migrations/" + migrations[index], import.meta.url), "utf8"));
        if (this.db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("Migration " + migrations[index] + " broke a reference.");
        this.db.exec("PRAGMA user_version = " + (index + 1));
      });
    }
    this.db.exec("PRAGMA foreign_keys = ON");
  }
  close() { this.db.close(); }
  tx(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try { const value = fn(); this.db.exec("COMMIT"); return value; }
    catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  audit(event, { rig = null, session = null, proposal = null, who = null, detail = {} } = {}) {
    this.db.prepare("INSERT INTO audit(at,event,rig_id,session_id,public_id,actor_issuer,actor_subject,detail) VALUES(?,?,?,?,?,?,?,?)")
      .run(this.now(), event, rig, session, proposal, who?.issuer ?? null, who?.subject ?? null, JSON.stringify(detail));
  }
  makeWebSession(who, expiresAt) {
    identity(who);
    const token = secret(), csrf = secret(), now = this.now();
    if (!Number.isFinite(expiresAt) || expiresAt <= now) throw new Refusal(401, "Authentication expired.");
    const provider = (value, max) => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
    this.db.prepare("INSERT INTO web_sessions(token_hash,issuer,subject,display_name,csrf,created_at,expires_at,email,idp,idp_name) VALUES(?,?,?,?,?,?,?,?,?,?)").run(
      hash(token), who.issuer, who.subject, displayName(who), csrf, now, expiresAt, email(who), provider(who.idp, 500), provider(who.idp_name, 200)
    );
    return { token, csrf };
  }
  webSession(token) {
    if (typeof token !== "string" || !token) return null;
    const row = this.db.prepare("SELECT * FROM web_sessions WHERE token_hash = ? AND expires_at > ?").get(hash(token), this.now());
    return row ? { issuer: row.issuer, subject: row.subject, name: row.display_name, email: row.email ?? null, idp: row.idp ?? null,
      idp_name: row.idp_name ?? null, csrf: row.csrf, expires: row.expires_at } : null;
  }
  deleteWebSession(token) {
    if (token) this.db.prepare("DELETE FROM web_sessions WHERE token_hash = ?").run(hash(token));
  }
  createAuthTransaction(returnTo = "/") {
    const token = secret(), state = secret(), nonce = secret(), verifier = secret(), now = this.now();
    // One statement counts and inserts, so the cap holds however requests interleave.
    const added = this.db.prepare(`INSERT INTO auth_transactions(token_hash,state,nonce,verifier,expires_at,return_to)
      SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM auth_transactions WHERE expires_at > ?) < ?`)
      .run(hash(token), state, nonce, verifier, now + 10 * 60_000, returnTo, now, this.maxAuthTransactions);
    if (added.changes !== 1) throw new Refusal(503, "Too many sign-ins are in progress. Try again in a few minutes.", 60);
    return { token, state, nonce, verifier };
  }
  // Deletes expired sign-in attempts and web sessions, forgets expired pairing
  // codes and expires overdue proposals. A rig session still pairing keeps its
  // row: the rig asks for a new code with the same session id.
  cleanup() {
    const now = this.now();
    const removed = this.tx(() => ({
      auth_transactions: Number(this.db.prepare("DELETE FROM auth_transactions WHERE expires_at <= ?").run(now).changes),
      web_sessions: Number(this.db.prepare("DELETE FROM web_sessions WHERE expires_at <= ?").run(now).changes),
      pairing_codes: Number(this.db.prepare("UPDATE rig_sessions SET pairing_hash = NULL WHERE status = 'pairing' AND pairing_hash IS NOT NULL AND pairing_expires <= ?")
        .run(now).changes),
    }));
    return { ...removed, proposals: this.expire() };
  }
  takeAuthTransaction(token) {
    if (typeof token !== "string" || !token) return null;
    return this.tx(() => {
      const key = hash(token);
      const row = this.db.prepare("SELECT * FROM auth_transactions WHERE token_hash = ? AND expires_at > ?").get(key, this.now());
      this.db.prepare("DELETE FROM auth_transactions WHERE token_hash = ?").run(key);
      return row ?? null;
    });
  }
  createPairing(rig, input) {
    id(rig, "rig");
    const session = id(input.session_id, "session");
    const scope = input.scope ?? "conversation";
    if (scope !== "conversation" && scope !== "experiment") bad("Invalid session scope.");
    const run = id(scope === "experiment" ? input.experiment_id : input.run_id, "local session");
    if (scope === "experiment" && !/^rigsession_[a-f0-9]{32}$/.test(run)) bad("Invalid experiment session identity.");
    const codeHash = input.pairing_hash;
    if (typeof codeHash !== "string" || !/^[a-f0-9]{64}$/.test(codeHash)) bad("Invalid pairing challenge.");
    const rigName = String(input.rig_name || rig).slice(0, 150);
    const now = this.now();
    return this.tx(() => {
      const previous = this.db.prepare("SELECT * FROM rig_sessions WHERE id = ?").get(session);
      if (previous) {
        if (previous.rig_id !== rig || previous.run_id !== run || previous.scope !== scope || previous.status !== "pairing") {
          conflict("Session already exists.");
        }
        if (previous.pairing_hash === codeHash && previous.pairing_expires > now) {
          return { session_id: session, expires_at: previous.pairing_expires };
        }
        const expires = now + 5 * 60_000;
        this.db.prepare("UPDATE rig_sessions SET pairing_hash=?,pairing_expires=? WHERE id=? AND status='pairing'").run(codeHash, expires, session);
        this.audit("pairing_reissued", { rig, session });
        return { session_id: session, expires_at: expires };
      }
      // After its approval session closes, a local session may pair again under
      // a new session id; only one may be open at a time.
      if (this.db.prepare("SELECT id FROM rig_sessions WHERE rig_id = ? AND run_id = ? AND status IN ('pairing', 'active')").get(rig, run)) {
        conflict("That local session already has an open approval session. Close it before pairing again.");
      }
      const expires = now + 5 * 60_000;
      this.db.prepare("INSERT INTO rig_sessions(id,rig_id,run_id,rig_name,status,pairing_hash,pairing_expires,created_at,scope) VALUES(?,?,?,?,?,?,?,?,?)")
        .run(session, rig, run, rigName, "pairing", codeHash, expires, now, scope);
      this.audit("pairing_created", { rig, session });
      return { session_id: session, expires_at: expires };
    });
  }
  pair(who, code) {
    identity(who);
    if (typeof code !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(code)) bad("Invalid pairing code.");
    return this.tx(() => {
      const row = this.db.prepare("SELECT * FROM rig_sessions WHERE pairing_hash = ? AND status = 'pairing' AND pairing_expires > ?").get(hash(code), this.now());
      if (!row) missing();
      const updated = this.db.prepare(`UPDATE rig_sessions SET owner_issuer = ?, owner_subject = ?, owner_name = ?, owner_email = ?, status = 'active', pairing_hash = NULL
        WHERE id = ? AND status = 'pairing' AND pairing_expires > ?`)
        .run(who.issuer, who.subject, displayName(who), email(who), row.id, this.now());
      if (updated.changes !== 1) conflict("Pairing was already used.");
      this.audit("session_paired", { rig: row.rig_id, session: row.id, who });
      return { id: row.id, rig_name: row.rig_name };
    });
  }
  rigSession(rig, session) {
    const row = this.db.prepare("SELECT * FROM rig_sessions WHERE rig_id = ? AND id = ?").get(rig, session);
    if (!row) missing();
    return { id: row.id, run_id: row.scope === "conversation" ? row.run_id : null,
      experiment_id: row.scope === "experiment" ? row.run_id : null, scope: row.scope, rig_id: row.rig_id, status: row.status,
      // name is null for sessions paired before owner names were stored; email only when the sign-in gave one.
      owner: row.owner_issuer && row.owner_subject ? { issuer: row.owner_issuer, subject: row.owner_subject, name: row.owner_name ?? null,
        ...(row.owner_email ? { email: row.owner_email } : {}) } : null,
      pairing_expires: row.pairing_expires };
  }
  listSessions(who) {
    identity(who);
    return this.db.prepare(`SELECT s.id,s.rig_name,s.status,s.created_at,s.closed_at,
      (SELECT count(*) FROM proposals p WHERE p.session_id=s.id AND p.status='pending' AND p.expires_at>?) AS pending
      FROM rig_sessions s WHERE s.owner_issuer=? AND s.owner_subject=? ORDER BY s.created_at DESC`)
      .all(this.now(), who.issuer, who.subject);
  }
  closeSession(who, session) {
    identity(who);
    return this.tx(() => {
      const row = this.db.prepare("SELECT * FROM rig_sessions WHERE id=? AND owner_issuer=? AND owner_subject=?").get(session, who.issuer, who.subject);
      if (!row) missing();
      return this.closeSessionRow(row, who);
    });
  }
  closeRigSession(rig, session) {
    return this.tx(() => {
      const row = this.db.prepare("SELECT * FROM rig_sessions WHERE id=? AND rig_id=?").get(session, rig);
      if (!row) missing();
      return this.closeSessionRow(row);
    });
  }
  closeSessionRow(row, who = null) {
    if (row.status === "closed") return { changed: false };
    this.db.prepare("UPDATE rig_sessions SET status='closed',closed_at=?,pairing_hash=NULL WHERE id=?").run(this.now(), row.id);
    this.invalidateSessionProposals(row.id);
    this.audit("session_closed", { rig: row.rig_id, session: row.id, who });
    return { changed: true };
  }
  // A closed session's pending proposals are cancelled and its unclaimed
  // approvals invalidated, both with the reason "unpaired". Its decisions are
  // no longer offered to the rig (decisions() lists active sessions only).
  invalidateSessionProposals(session) {
    const rows = this.db.prepare("SELECT public_id, rig_id, status FROM proposals WHERE session_id=? AND (status='pending' OR (status='approved' AND claimed_at IS NULL))").all(session);
    for (const row of rows) {
      const status = row.status === "pending" ? "cancelled" : "invalidated";
      this.db.prepare("UPDATE proposals SET status=?,withdrawn_at=?,withdraw_reason='unpaired' WHERE public_id=?").run(status, this.now(), row.public_id);
      this.audit("proposal_" + status, { rig: row.rig_id, session, proposal: row.public_id, detail: { reason: "unpaired" } });
    }
  }
  expire() {
    const now = this.now();
    return this.tx(() => {
      const rows = this.db.prepare("SELECT public_id,rig_id,session_id,status FROM proposals WHERE expires_at<=? AND (status='pending' OR (status='approved' AND claimed_at IS NULL))").all(now);
      for (const row of rows) {
        const status = row.status === "pending" ? "expired" : "invalidated";
        this.db.prepare("UPDATE proposals SET status=? WHERE public_id=? AND status=?").run(status, row.public_id, row.status);
        this.audit("proposal_" + status, { rig: row.rig_id, session: row.session_id, proposal: row.public_id });
      }
      return rows.length;
    });
  }
  submit(rig, input) {
    id(rig, "rig");
    const sessionId = id(input.session_id, "session");
    const proposalId = id(input.proposal_id, "proposal");
    const payload = input.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) bad("Proposal details are required.");
    if (payload.rig_id !== rig || payload.session_id !== sessionId || payload.proposal_id !== proposalId) bad("Proposal identity does not match the rig and session.");
    const serial = canonical(payload);
    if (Buffer.byteLength(serial) > 256 * 1024) bad("Proposal is too large.");
    const calculated = digest(payload);
    if (!same(input.digest, calculated)) bad("Proposal digest does not match its contents.");
    const expiry = parseTime(input.expires_at);
    if (expiry !== Date.parse(payload.expires_at)) bad("Proposal expiration does not match its contents.");
    const now = this.now();
    if (expiry <= now || expiry > now + 24 * 60 * 60_000) bad("Proposal expiration is outside the allowed interval.");
    return this.tx(() => {
      const session = this.db.prepare("SELECT * FROM rig_sessions WHERE id=? AND rig_id=? AND status='active'").get(sessionId, rig);
      if (!session || !session.owner_issuer || !session.owner_subject) throw new Refusal(403, "Session is not paired.");
      if (!payload.plan || typeof payload.plan !== "object") bad("Proposal action details are required.");
      if (session.scope === "experiment") {
        if (payload.experiment_id !== session.run_id || !["assistant_plan", "labnode_rule"].includes(payload.kind)) {
          bad("Proposal does not belong to the paired experiment.");
        }
      } else if (payload.plan.run_id !== session.run_id) {
        bad("Proposal does not belong to the paired conversation.");
      }
      const old = this.db.prepare("SELECT * FROM proposals WHERE rig_id=? AND session_id=? AND proposal_id=?").get(rig, sessionId, proposalId);
      if (old) {
        if (!same(old.digest, calculated) || old.payload !== serial) conflict("Proposal id was already used for different contents.");
        return { public_id: old.public_id, status: old.status, created: false };
      }
      // A request still waiting at the rig is published again after re-pairing,
      // under the new session. Its earlier session must be closed, and an id the
      // rig already claimed for execution is never offered again.
      const earlier = this.db.prepare(`SELECT p.public_id FROM proposals p JOIN rig_sessions s ON s.id=p.session_id
        WHERE p.rig_id=? AND p.proposal_id=? AND (s.status<>'closed' OR p.claimed_at IS NOT NULL)`).get(rig, proposalId);
      if (earlier) conflict("Proposal id was already used for different contents.");
      const publicId = "apr_" + randomUUID().replaceAll("-", "");
      this.db.prepare("INSERT INTO proposals(public_id,rig_id,session_id,proposal_id,payload,digest,created_at,expires_at,status) VALUES(?,?,?,?,?,?,?,?,?)")
        .run(publicId, rig, sessionId, proposalId, serial, calculated, now, expiry, "pending");
      this.audit("proposal_created", { rig, session: sessionId, proposal: publicId, detail: { digest: calculated } });
      return { public_id: publicId, status: "pending", created: true };
    });
  }
  userProposal(who, publicId) {
    identity(who);
    this.expire();
    const row = this.db.prepare(`SELECT p.*,s.rig_name FROM proposals p JOIN rig_sessions s ON s.id=p.session_id
      WHERE p.public_id=? AND s.owner_issuer=? AND s.owner_subject=?`).get(publicId, who.issuer, who.subject);
    if (!row) missing();
    return { ...row, payload: json(row.payload), execution_outcome: row.execution_outcome ? json(row.execution_outcome) : null };
  }
  listProposals(who) {
    identity(who);
    this.expire();
    const rows = this.db.prepare(`SELECT p.*,s.rig_name FROM proposals p JOIN rig_sessions s ON s.id=p.session_id
      WHERE s.owner_issuer=? AND s.owner_subject=? ORDER BY p.created_at DESC`).all(who.issuer, who.subject);
    return rows.map((p) => ({ ...p, payload: json(p.payload), execution_outcome: p.execution_outcome ? json(p.execution_outcome) : null }));
  }
  decide(who, publicId, action, shownDigest) {
    identity(who);
    if (action !== "approve" && action !== "reject") bad("Invalid decision.");
    return this.tx(() => {
      const row = this.db.prepare(`SELECT p.*,s.status AS session_status FROM proposals p JOIN rig_sessions s ON s.id=p.session_id
        WHERE p.public_id=? AND s.owner_issuer=? AND s.owner_subject=?`).get(publicId, who.issuer, who.subject);
      if (!row) missing();
      if (row.status !== "pending" || row.session_status !== "active" || row.expires_at <= this.now()) {
        conflict(row.withdraw_reason === "decided_at_rig" ? "This request was already decided at the rig, so your decision did not count."
          : "Proposal is no longer pending and valid.");
      }
      if (!same(row.digest, shownDigest) || !same(row.digest, digest(json(row.payload)))) conflict("Proposal contents do not match the reviewed action.");
      const decisionId = "dec_" + randomUUID().replaceAll("-", "");
      const status = action === "approve" ? "approved" : "rejected";
      const changed = this.db.prepare("UPDATE proposals SET status=?,decision_id=?,decided_at=? WHERE public_id=? AND status='pending' AND expires_at>?")
        .run(status, decisionId, this.now(), publicId, this.now());
      if (changed.changes !== 1) conflict("Proposal was already decided.");
      this.audit("proposal_" + status, { rig: row.rig_id, session: row.session_id, proposal: publicId, who, detail: { digest: row.digest, decision_id: decisionId } });
      return { public_id: publicId, status };
    });
  }
  decisions(rig, sessionId = null) {
    this.expire();
    return this.db.prepare(`SELECT p.public_id,p.proposal_id,p.session_id,p.digest,p.status,p.decision_id,p.expires_at,
      s.owner_issuer,s.owner_subject,s.scope,s.run_id AS local_id FROM proposals p JOIN rig_sessions s ON s.id=p.session_id
      WHERE p.rig_id=? AND (? IS NULL OR p.session_id=?) AND p.status IN ('approved','rejected')
      AND p.delivered_at IS NULL AND s.status='active' AND p.expires_at>?
      ORDER BY p.decided_at`).all(rig, sessionId, sessionId, this.now());
  }
  // reason (optional, invalidated only): why the rig refused the decision, one of ACK_REASONS.
  ack(rig, decisionId, planDigest, outcome, reason = null) {
    if (!["consumed", "invalidated"].includes(outcome)) bad("Invalid delivery outcome.");
    const why = optional(reason, (value) => ACK_REASONS.includes(value), "delivery reason");
    if (why && outcome !== "invalidated") bad("A delivery reason is accepted only with the invalidated outcome.");
    return this.tx(() => {
      const row = this.db.prepare("SELECT * FROM proposals WHERE rig_id=? AND decision_id=?").get(rig, decisionId);
      if (!row) missing();
      if (!same(row.digest, planDigest)) conflict("Decision digest does not match.");
      if (row.delivered_at) {
        if (row.delivery_status !== outcome) conflict("Decision already acknowledged differently.");
        return { changed: false };
      }
      const session = this.db.prepare("SELECT status FROM rig_sessions WHERE id=?").get(row.session_id);
      if (!session || session.status !== "active" || row.expires_at <= this.now() || !["approved", "rejected"].includes(row.status)) {
        conflict("Decision is no longer valid.");
      }
      this.db.prepare("UPDATE proposals SET delivered_at=?,delivery_status=?,status=?,ack_reason=? WHERE public_id=? AND delivered_at IS NULL")
        .run(this.now(), outcome, outcome === "invalidated" ? "invalidated" : row.status, why, row.public_id);
      this.audit("decision_" + outcome, { rig, session: row.session_id, proposal: row.public_id,
        detail: { decision_id: decisionId, ...(why ? { reason: why } : {}) } });
      return { changed: true };
    });
  }
  authorize(rig, sessionId, proposalId, planDigest) {
    return this.tx(() => {
      const row = this.db.prepare(`SELECT p.*,s.status AS session_status FROM proposals p JOIN rig_sessions s ON s.id=p.session_id
        WHERE p.rig_id=? AND p.session_id=? AND p.proposal_id=?`).get(rig, sessionId, proposalId);
      if (!row || row.session_status !== "active" || row.status !== "approved" || row.delivery_status !== "consumed" ||
          row.expires_at <= this.now() || !same(row.digest, planDigest) || !same(row.digest, digest(json(row.payload)))) {
        throw new Refusal(403, "Authorization is absent, expired, closed or invalid.");
      }
      const changed = this.db.prepare("UPDATE proposals SET claimed_at=? WHERE public_id=? AND claimed_at IS NULL").run(this.now(), row.public_id);
      if (changed.changes !== 1) conflict("This approval was already claimed for execution.");
      this.audit("execution_claimed", { rig, session: sessionId, proposal: row.public_id, detail: { decision_id: row.decision_id } });
      return { valid: true, decision_id: row.decision_id, expires_at: row.expires_at };
    });
  }
  // reason (optional): one of WITHDRAW_REASONS; rigStatus (optional): what
  // became of the request at the rig, such as "approved" or "executed".
  withdraw(rig, sessionId, proposalId, planDigest, { reason = null, rigStatus = null } = {}) {
    const why = optional(reason, (value) => WITHDRAW_REASONS.includes(value), "withdrawal reason");
    const atRig = optional(rigStatus, (value) => /^[a-z_]{1,20}$/.test(value), "rig status");
    return this.tx(() => {
      const row = this.db.prepare("SELECT * FROM proposals WHERE rig_id=? AND session_id=? AND proposal_id=?").get(rig, sessionId, proposalId);
      if (!row) missing();
      if (!same(row.digest, planDigest)) conflict("Proposal digest does not match.");
      if (row.claimed_at || !["pending", "approved"].includes(row.status)) return { changed: false, status: row.status };
      const status = row.status === "pending" ? "cancelled" : "invalidated";
      this.db.prepare("UPDATE proposals SET status=?,withdrawn_at=?,withdraw_reason=?,rig_status=? WHERE public_id=?")
        .run(status, this.now(), why, atRig, row.public_id);
      this.audit("proposal_" + status, { rig, session: sessionId, proposal: row.public_id,
        detail: { reason: why ?? "withdrawn_at_rig", ...(atRig ? { rig_status: atRig } : {}) } });
      return { changed: true, status };
    });
  }
  outcome(rig, proposalId, planDigest, state, outcome) {
    if (!["started", "succeeded", "failed", "unknown"].includes(state)) bad("Invalid execution status.");
    const encoded = canonical(outcome ?? null);
    if (Buffer.byteLength(encoded) > 128 * 1024) bad("Outcome is too large.");
    return this.tx(() => {
      // An id published again after re-pairing has a row per session; at most
      // one of them was claimed (submit refuses an id after its claim).
      const row = this.db.prepare("SELECT * FROM proposals WHERE rig_id=? AND proposal_id=? ORDER BY claimed_at IS NULL, created_at DESC LIMIT 1")
        .get(rig, proposalId);
      if (!row) missing();
      if (!same(row.digest, planDigest) || row.status !== "approved" || row.delivery_status !== "consumed" || !row.claimed_at) conflict("No execution claim for that action.");
      if (row.execution_status && row.execution_status !== "started") {
        if (row.execution_status === state && row.execution_outcome === encoded) return { changed: false };
        conflict("Execution outcome is already recorded.");
      }
      if (row.execution_status === "started" && state === "started") return { changed: false };
      this.db.prepare("UPDATE proposals SET execution_status=?,execution_outcome=?,execution_at=? WHERE public_id=?")
        .run(state, encoded, this.now(), row.public_id);
      this.audit("execution_" + state, { rig, session: row.session_id, proposal: row.public_id });
      return { changed: true };
    });
  }
}
