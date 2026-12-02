import { review, shown } from "./review.mjs";

export const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const e = escape;
const date = (value) => Number.isFinite(value) ? new Date(value).toISOString().replace("T", " ").replace(".000Z", " UTC") : "—";
const csrf = (who) => `<input type="hidden" name="csrf" value="${e(who.csrf)}">`;
const state = (p) => {
  if (p.execution_status) return `${p.status} · execution ${p.execution_status}`;
  return p.claimed_at ? `${p.status} · awaiting execution report` : p.status;
};

// Approval works at the rig too, and the first decision wins. This says why
// the rig withdrew a request or refused the owner's decision, or null.
export function rigNote(p) {
  if (p.delivery_status === "invalidated") {
    return p.ack_reason === "decided_at_rig" || p.ack_reason === "not_pending"
      ? "Your decision arrived after it was decided at the rig; it did not count." : "The rig did not accept this decision.";
  }
  if (!p.withdrawn_at) return null;
  switch (p.withdraw_reason) {
    case "decided_at_rig": {
      const decided = `Decided at the rig${p.rig_status ? ` (${p.rig_status.replaceAll("_", " ")})` : ""}.`;
      return p.decided_at ? decided + " Your decision arrived after that; it did not count." : decided + " Nothing to do here.";
    }
    case "unpaired": return "Withdrawn: the pairing with the rig ended. Nothing to do here.";
    case "changed": return "Withdrawn by the rig because the request changed.";
    case "expired": return "Withdrawn by the rig because the request expired there.";
    default: return "Withdrawn by the rig.";
  }
}

// section "exchange" brands the page as the lab exchange and shows its links.
// who.exchange ({ member, admin, pending, requests }) is set by the server for
// signed-in users. Every page links back to the public Luminos website.
export const WEBSITE = "https://www.luminosmicroscopy.com/";
export function layout(titleText, content, who, section = "approvals") {
  const exchange = section === "exchange";
  const count = (n) => n ? ` (${n})` : "";
  const signOut = who ? `<form action="/auth/logout" method="post">${csrf(who)}<button class="link">Sign out</button></form>` : "";
  const links = !who ? "" : exchange && !who.exchange?.member ? `<a href="/">Approvals</a>` : exchange
    ? `<a href="/exchange">Catalog</a><a href="/exchange/publish">Publish</a><a href="/exchange/mine">My packages</a><a href="/exchange/profile">Profile</a>${
      who.exchange?.admin ? `<a href="/exchange/review">Review${count(who.exchange.pending)}</a><a href="/exchange/members">Members${count(who.exchange.requests)}</a>` : ""}<a href="/">Approvals</a>`
    : `<a href="/">My sessions</a><a href="/history">History</a>${who.exchange?.member ? `<a href="/exchange">Exchange</a>` : ""}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${e(titleText)} · Luminos ${exchange ? "Exchange" : "Approvals"}</title><link rel="stylesheet" href="/style.css"></head><body>
    <header><div class="brand-row"><a class="site" href="${WEBSITE}">← luminosmicroscopy.com</a>
      <a class="brand" href="${exchange ? "/exchange" : "/"}">Luminos <span>${exchange ? "Exchange" : "Approvals"}</span></a></div>
      ${who ? `<nav>${links}${signOut}</nav>` : ""}
    </header><main>${content}</main>
    <footer><a href="${WEBSITE}">Luminos website</a><a href="${WEBSITE}exchange">Sharing tabs and devices</a></footer></body></html>`;
}

export function login(returnTo = "/") {
  const signIn = returnTo === "/" ? "/auth/login" : "/auth/login?return_to=" + encodeURIComponent(returnTo);
  if (returnTo.startsWith("/exchange")) {
    return layout("Sign in", `<div class="intro"><p class="eyebrow">Lab exchange</p><h1>User tabs and devices from the lab.</h1>
      <p>Sign in through your institution to browse, download and publish the tabs, devices and scripts lab members built for their rigs.</p>
      <a class="button" href="${e(signIn)}">Sign in with CILogon</a></div>`, null, "exchange");
  }
  return layout("Sign in", `<div class="intro"><p class="eyebrow">Operator approvals</p><h1>Review your experiments, wherever you are.</h1>
    <p>Sign in through your institution to see sessions you have paired with Luminos and review their pending actions.</p>
    <a class="button" href="${e(signIn)}">Sign in with CILogon</a></div>`, null);
}

export function dashboard(who, sessions, proposals, message = "") {
  const pending = proposals.filter((p) => p.status === "pending");
  return layout("My sessions", `<div class="page-heading"><div><p class="eyebrow">Signed in</p><h1>My sessions</h1>
    <p>${e(who.name)} · Review the sessions paired with your account.</p></div></div>
    ${message ? `<p class="notice">${e(message)}</p>` : ""}
    <section><div class="section-title"><h2>Pair a session</h2></div><p>Enter the short-lived code shown by Luminos on the instrument computer.</p>
    <form action="/pair" method="post" class="pair">${csrf(who)}<label for="code">Pairing code</label><input id="code" name="code" autocomplete="off" required>
    <button>Pair session</button></form></section>
    <section><div class="section-title"><h2>Sessions</h2><span>${sessions.length}</span></div>
    ${sessions.length ? `<div class="list">${sessions.map((s) => `<article class="card"><div><h3>${e(s.rig_name)}</h3><p>Session ${e(s.id)} · ${e(s.status)}</p></div><strong>${s.pending} pending</strong>
      ${s.status === "active" ? `<form action="/sessions/${encodeURIComponent(s.id)}/close" method="post">${csrf(who)}<button class="secondary">Close session</button></form>` : ""}</article>`).join("")}</div>` : "<p class='empty'>No paired sessions yet.</p>"}</section>
    <section><div class="section-title"><h2>Pending approvals</h2><span>${pending.length}</span></div>
    ${pending.length ? `<div class="list">${pending.map(proposalCard).join("")}</div>` : "<p class='empty'>Nothing is waiting for your review.</p>"}</section>`, who);
}

// Headlines and change summaries come only from fields the rig's signature
// covers (review.mjs); unsigned description is shown below, labeled.
export function proposalCard(p) {
  const r = review(p), note = rigNote(p);
  return `<a class="card proposal" href="/proposals/${encodeURIComponent(p.public_id)}"><div><h3>${e(r.headline)}</h3>
    ${r.summary ? `<p>${e(r.summary)}</p>` : ""}<p>${e(p.rig_name)} · ${e(p.proposal_id)} · ${e(state(p))}</p>${note ? `<p>${e(note)}</p>` : ""}</div><span>${
    p.execution_at ? "Updated " + e(date(p.execution_at)) : p.withdrawn_at ? "Withdrawn " + e(date(p.withdrawn_at))
      : p.decided_at ? "Decided " + e(date(p.decided_at)) : "Expires " + e(date(p.expires_at))}</span></a>`;
}

const MAX_ROWS = 50;
const item = (label, value, cls = "") => value === null || value === undefined || value === "" ? ""
  : `<dt>${e(label)}</dt><dd${cls ? ` class="${cls}"` : ""}>${e(value)}</dd>`;
const items = (label, values) => values.length ? `<dt>${e(label)}</dt><dd><ul>${values.slice(0, MAX_ROWS).map((x) => `<li>${e(x)}</li>`).join("")}${
  values.length > MAX_ROWS ? `<li>${values.length - MAX_ROWS} more in the exact proposal below</li>` : ""}</ul></dd>` : "";

function signedSection(p, r) {
  const known = r.kind !== "unknown";
  const changes = r.changes.map((c) => c.hasFrom ? `${c.name}: ${shown(c.from)} → ${shown(c.to)}` : `${c.name} → ${shown(c.to)}`);
  const rule = r.kind === "labnode_rule";
  return `<section class="signed"><h2>Signed request</h2>
    <p>${known ? "The rig checks these fields again before it acts. The portal checks the rig, session and expiry."
      : "This request is not a rig-signed proposal type this portal recognizes, so none of its fields is known to be covered by the rig's signature. Review the exact proposal below."}</p>
    <dl>${item("Device", r.device)}${item(rule ? "Tool" : "Action", r.action)}
      ${items(rule ? "Changes" : "Requested values", changes)}
      ${rule && r.toolArgs !== undefined ? item("Tool arguments", shown(r.toolArgs), "digest") : ""}
      ${item("Output folder", r.outDir)}${item("Run", r.run)}${item(rule ? "Run revision" : "Instrument revision", r.revision, "digest")}
      ${item("Experiment session", r.experiment, "digest")}${item("Requested by", r.requester)}
      ${item("Expires", date(p.expires_at))}${item("Reason (signed with the request)", r.reason)}</dl></section>`;
}

function descriptionSection(r) {
  const d = r.description;
  const body = `${item("Title", d.title)}${item("Summary", d.summary)}${item("Reason", d.reason)}${items("Changes as described", d.changes)}
    ${items("Devices as described", d.devices)}${items("Risks and warnings", d.risks)}${item("Requested by", d.requester)}`;
  if (!body.trim()) return "";
  return `<section class="unverified"><h2>Assistant's description (not verified by the rig's signature)</h2>
    <p>Text sent with the request. The rig does not check it; decide from the signed request above.</p><dl>${body}</dl></section>`;
}

export function proposal(who, p) {
  const r = review(p), note = rigNote(p);
  const active = p.status === "pending" && p.expires_at > Date.now();
  return layout("Proposal", `<a class="back" href="/">My sessions</a><p class="eyebrow">${e(state(p))}</p><h1>${e(r.headline)}</h1>
    ${r.summary ? `<p class="lead">${e(r.summary)}</p>` : ""}
    <p>${e(p.rig_name)} · Session ${e(p.session_id)} · Proposal ${e(p.proposal_id)}</p>
    ${note ? `<p class="notice">${e(note)}</p>` : ""}
    <div class="detail-grid">${signedSection(p, r)}
      <section><h2>Record</h2><dl><dt>Prepared</dt><dd>${e(date(p.created_at))}</dd>
        ${p.decided_at ? `<dt>Decided</dt><dd>${e(date(p.decided_at))}</dd>` : ""}
        ${p.withdrawn_at ? `<dt>Withdrawn</dt><dd>${e(date(p.withdrawn_at))}</dd>` : ""}
        ${p.claimed_at ? `<dt>Claimed by rig</dt><dd>${e(date(p.claimed_at))}</dd>` : ""}
        <dt>Plan fingerprint</dt><dd class="digest">${e(p.digest)}</dd></dl></section></div>
    ${descriptionSection(r)}
    <section><h2>Exact proposal</h2><p>The complete record the fingerprint covers, including the unverified description.</p><pre>${e(JSON.stringify(p.payload, null, 2))}</pre></section>
    ${active ? `<div class="decision"><form action="/proposals/${encodeURIComponent(p.public_id)}/decision" method="post">${csrf(who)}
      <input type="hidden" name="digest" value="${e(p.digest)}"><button name="decision" value="approve">Approve</button>
      <button class="secondary" name="decision" value="reject">Reject</button></form></div>` : ""}
    ${p.execution_status ? `<section><h2>Execution outcome</h2><p>${e(p.execution_status)} · ${e(date(p.execution_at))}</p><pre>${e(JSON.stringify(p.execution_outcome, null, 2))}</pre></section>` : ""}`, who);
}

export function history(who, proposals) {
  const done = proposals.filter((p) => p.status !== "pending");
  return layout("History", `<p class="eyebrow">Your sessions</p><h1>History</h1><p>Decisions and execution outcomes are recorded separately.</p>
    ${done.length ? `<div class="list">${done.map(proposalCard).join("")}</div>` : "<p class='empty'>There is no history yet.</p>"}`, who);
}

export function errorPage(status, message, who, section = "approvals") {
  const home = section === "exchange" ? `<a href="/exchange">Return to the exchange</a>` : `<a href="/">Return to approvals</a>`;
  return layout("Request unavailable", `<h1>${e(status === 404 ? "Not found" : "Request unavailable")}</h1><p>${e(message)}</p><p>${home}</p>`, who, section);
}
