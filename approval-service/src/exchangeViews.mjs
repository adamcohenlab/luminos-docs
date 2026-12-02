import { escape as e, layout } from "./views.mjs";

// Pages of the lab exchange. Like the approval pages they use no scripts; the
// only images are package previews served by the portal itself.
export const PACKAGE_COMMAND = "Package_User_Extension";
export const INSTALL_COMMAND = "Install_User_Package";
const KIND = { "tab+device": "Tab + device", tab: "Tab", device: "Device", script: "Script" };
const STATUS = { draft: "Draft", pending: "Waiting for review", published: "Published", rejected: "Rejected", withdrawn: "Withdrawn" };
const page = (title, content, who) => layout(title, content, who, "exchange");
const csrf = (who) => `<input type="hidden" name="csrf" value="${e(who.csrf)}">`;
const day = (value) => Number.isFinite(value) ? new Date(value).toISOString().slice(0, 10) : "—";
const size = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : n >= 1024 ? Math.round(n / 1024) + " KB" : n + " B";
const total = (m) => m.files.reduce((sum, f) => sum + f.size, 0);
const item = (label, value) => value ? `<dt>${e(label)}</dt><dd>${e(value)}</dd>` : "";
const items = (label, values) => values?.length ? `<dt>${e(label)}</dt><dd><ul>${values.map((x) => `<li>${e(x)}</li>`).join("")}</ul></dd>` : "";
const versionLink = (v) => `/exchange/versions/${encodeURIComponent(v.public_id)}`;
const preview = (v, cls = "preview") => v.preview_sha256
  ? `<img class="${cls}" src="${versionLink(v)}/preview" alt="Preview of ${e(v.manifest.name)}">`
  : `<div class="${cls} placeholder"><span>No preview yet</span></div>`;
const authors = (m) => m.authors.map((a) => a.name).join(", ");

export function catalog(who, packages) {
  return page("User tabs and devices", `<div class="page-heading"><div><p class="eyebrow">Lab exchange</p><h1>User tabs and devices</h1>
    <p>Tabs, devices and scripts lab members built on their rigs. Each package says what it needs and which rig it was designed for.</p></div>
    <a class="button" href="/exchange/publish">Publish a package</a></div>
    ${packages.length ? `<div class="catalog">${packages.map((v) => `<a class="card package" href="/exchange/packages/${encodeURIComponent(v.package_id)}">
      ${preview(v, "thumb")}<div><p class="tag">${e(KIND[v.manifest.kind])} · v${e(v.version)}</p><h3>${e(v.manifest.name)}</h3>
      <p>${e(v.manifest.summary)}</p><p class="meta">${e(v.profile.display_name)}${v.manifest.designed_for.rigs.length ? " · " + e(v.manifest.designed_for.rigs.join(", ")) : ""}
      · Luminos ${e(v.manifest.requires.luminos)}+</p></div></a>`).join("")}</div>`
      : "<p class='empty'>No packages are published yet.</p>"}`, who);
}

function requirements(m) {
  const r = m.requires;
  return `<dl>${item("Luminos", r.luminos + " or later")}${item("MATLAB", r.matlab_release ? r.matlab_release + " (packaged and tested with)" : "")}
    ${items("MATLAB products", r.matlab_products)}${items("Luminos devices on the rig", r.luminos_devices)}${items("Frontend packages", r.npm_packages)}
    ${items("Python packages", r.python)}${items("Also needs", r.other)}</dl>`;
}
function installs(m) {
  const c = m.components;
  return `<dl>${c.device ? item("Device", c.device.class) + item("Device folder", c.device.path) : ""}
    ${c.tab ? item("Tab", c.tab.name) + item("Tab entry", c.tab.entry) + item("Tab folder", c.tab.path) + items("Tab tests", c.tab.tests) : ""}
    ${c.script ? item("Script folder", c.script.path) : ""}</dl>
    ${m.config_example ? `<details><summary>Configuration example (a device entry for a rig in your user configuration)</summary>
      <pre>${e(JSON.stringify(m.config_example, null, 2))}</pre></details>` : ""}`;
}
function authorPanel(v) {
  const p = v.profile;
  return `<div class="panel"><h3>Shared by</h3><p class="author">${e(p.display_name)}</p>${p.affiliation ? `<p>${e(p.affiliation)}</p>` : ""}
    ${p.links.length ? `<ul class="links">${p.links.map((l) => `<li><a href="${e(l.url)}" rel="noopener noreferrer nofollow" target="_blank">${e(l.label)} ↗</a></li>`).join("")}</ul>` : ""}
    <p class="meta">Authors: ${e(authors(v.manifest))}</p></div>`;
}
function downloadPanel(v, downloads) {
  const sha = v.archive_sha256 || v.upload_sha256, file = `${v.package_id}-${v.version}.zip`;
  return `<div class="panel"><a class="button wide" href="${versionLink(v)}/download">${v.status === "published" ? "Download" : "Download " + e(STATUS[v.status].toLowerCase())}</a>
    <p class="meta">${v.archive_size ? e(size(v.archive_size)) + " · " : ""}${downloads} download${downloads === 1 ? "" : "s"}</p>
    <p class="meta">SHA-256 <span class="digest">${e(sha)}</span></p>
    <p class="meta">Install it in MATLAB from your Luminos checkout:</p><pre>${e(INSTALL_COMMAND)}("${e(file)}")</pre></div>`;
}
function managePanel(who, v) {
  if (!v.manageable) return "";
  const action = (path, label, cls = "secondary") => `<form action="${versionLink(v)}/${path}" method="post">${csrf(who)}<button class="${cls}">${label}</button></form>`;
  const editable = v.status === "draft" || v.status === "rejected";
  return `<div class="panel"><h3>Manage this version</h3><p class="meta">${e(STATUS[v.status])}${v.submitted_at ? " · submitted " + e(day(v.submitted_at)) : ""}</p>
    ${editable ? `<a class="button wide" href="${versionLink(v)}/edit">Edit and submit</a>` : ""}
    ${v.status !== "withdrawn" ? `<form action="${versionLink(v)}/preview" method="post" enctype="multipart/form-data" class="stack">${csrf(who)}
      <label for="preview">${v.preview_sha256 ? "Replace" : "Add"} preview screenshot</label><input id="preview" name="preview" type="file" accept="image/png,image/jpeg,image/webp" required>
      <button class="secondary">Upload preview</button></form>` : ""}
    ${editable ? action("delete", "Delete this version") : ""}
    ${v.status === "pending" || v.status === "published" ? action("withdraw", "Withdraw this version") : ""}</div>`;
}
function reviewPanel(who, v) {
  if (!v.admin || v.status !== "pending") return "";
  return `<div class="panel review"><h3>Review</h3><p class="meta">Publishing makes exactly this archive available to every member.</p>
    <p class="meta">SHA-256 <span class="digest">${e(v.archive_sha256)}</span></p>
    <form action="${versionLink(v)}/review" method="post" class="stack">${csrf(who)}<input type="hidden" name="sha256" value="${e(v.archive_sha256)}">
    <label for="note">Note to the author (optional)</label><textarea id="note" name="note" rows="3" maxlength="1000"></textarea>
    <div class="row"><button name="decision" value="publish">Publish</button><button class="secondary" name="decision" value="reject">Reject</button></div></form></div>`;
}

export function packagePage(who, pkg) {
  const v = pkg.shown, m = v.manifest;
  const note = v.status === "rejected" && v.review_note ? `Rejected: ${v.review_note}` : v.status === "rejected" ? "Rejected. Edit it and submit again, or upload a new version."
    : v.status === "pending" ? "Waiting for an administrator's review. Other members cannot see it yet."
    : v.status === "draft" ? "Draft. Complete the description, add a preview and submit it for review."
    : v.status === "withdrawn" ? "Withdrawn. Members can no longer download this version." : "";
  return page(m.name, `<a class="back" href="/exchange">All packages</a>
    <p class="eyebrow">${e(KIND[m.kind])} · version ${e(m.version)}${v.status === "published" ? "" : " · " + e(STATUS[v.status])}</p><h1>${e(m.name)}</h1>
    ${m.summary ? `<p class="lead">${e(m.summary)}</p>` : ""}${note ? `<p class="notice">${e(note)}</p>` : ""}
    <div class="package-grid"><div class="package-main">${preview(v)}
      <section><h2>What it does</h2>${m.description ? `<div class="prose">${e(m.description)}</div>` : "<p class='empty'>No description yet.</p>"}</section>
      <section><h2>Requirements</h2>${requirements(m)}</section>
      <section><h2>Designed for</h2><dl>${items("Rigs", m.designed_for.rigs)}${items("Hardware", m.designed_for.hardware)}${item("Notes", m.designed_for.notes)}</dl>
        ${!m.designed_for.rigs.length && !m.designed_for.hardware.length && !m.designed_for.notes ? "<p class='empty'>Not stated.</p>" : ""}</section>
      <section><h2>What it installs</h2>${installs(m)}</section>
      <section><h2>Files</h2><details><summary>${m.files.length} file${m.files.length === 1 ? "" : "s"} · ${e(size(total(m)))}</summary>
        <ul class="files">${m.files.map((f) => `<li><span>${e(f.path)}</span><span>${e(size(f.size))}</span></li>`).join("")}</ul></details>
        <p class="meta">Packaged ${e(day(Date.parse(m.packaged.at)))} with Luminos ${e(m.packaged.luminos_version)}${m.packaged.luminos_commit ? " (" + e(m.packaged.luminos_commit.slice(0, 9)) + ")" : ""}${m.packaged.matlab_release ? " and MATLAB " + e(m.packaged.matlab_release) : ""}.</p></section>
    </div><aside>${downloadPanel(v, pkg.downloads)}${reviewPanel(who, v)}${authorPanel(v)}${managePanel(who, v)}
      <div class="panel"><h3>Versions</h3><ul class="versions">${pkg.versions.map((x) => `<li><a href="${versionLink(x)}"${x.public_id === v.public_id ? ' aria-current="page"' : ""}>${e(x.version)}</a>
        <span>${e(STATUS[x.status])} · ${e(day(x.reviewed_at || x.submitted_at || x.created_at))}</span></li>`).join("")}</ul></div></aside></div>`, who);
}

const area = (name, label, value, rows = 4, hint = "") => `<label for="${name}">${e(label)}</label>${hint ? `<p class="hint">${e(hint)}</p>` : ""}
  <textarea id="${name}" name="${name}" rows="${rows}">${e(value)}</textarea>`;
export function editPage(who, v, saved = false) {
  const m = v.manifest, r = m.requires;
  return page("Edit " + m.name, `<a class="back" href="${versionLink(v)}">${e(m.name)} ${e(m.version)}</a><p class="eyebrow">${e(STATUS[v.status])}</p>
    <h1>Describe ${e(m.name)}</h1><p>These fields go into the package's luminos-package.json. Submitting sends the package to an administrator for review.
      Add a preview screenshot on the <a href="${versionLink(v)}">package page</a>.</p>
    ${saved ? "<p class='notice'>Draft saved.</p>" : ""}
    ${v.status === "rejected" && v.review_note ? `<p class="notice">Rejected: ${e(v.review_note)}</p>` : ""}
    <form action="${versionLink(v)}/edit" method="post" class="stack edit">${csrf(who)}
      <label for="name">Name</label><input id="name" name="name" value="${e(m.name)}" maxlength="80" required>
      <label for="summary">Summary</label><p class="hint">One sentence for the catalog, at most 200 characters.</p>
      <input id="summary" name="summary" value="${e(m.summary)}" maxlength="200">
      ${area("description", "What it does", m.description, 12, "What it does, how to use it, and what to check after installing. At most 8,000 characters.")}
      ${area("authors", "Authors", m.authors.map((a) => a.name).join("\n"), 2, "One per line.")}
      ${area("rigs", "Rigs it was designed for", m.designed_for.rigs.join("\n"), 2, "One per line.")}
      ${area("hardware", "Hardware it was designed and tested with", m.designed_for.hardware.join("\n"), 4, "One per line, for example the camera, DMD and DAQ models.")}
      ${area("notes", "Notes on the rig setup", m.designed_for.notes, 3)}
      ${area("luminos_devices", "Luminos devices the rig must have", r.luminos_devices.join("\n"), 3, "One per line, for example Camera, DMD, DAQ.")}
      ${area("python", "Python packages", r.python.join("\n"), 2, "One per line.")}
      ${area("other", "Anything else it needs", r.other.join("\n"), 3, "One per line: data files, drivers, licenses, changes to core Luminos files.")}
      <section class="facts"><h2>Recorded by the packaging command</h2><p class="hint">To change these, package again on the rig and upload a new archive.</p><dl>
        ${item("Package id", m.id)}${item("Version", m.version)}${item("Kind", KIND[m.kind])}${item("Luminos", r.luminos + " or later")}
        ${item("MATLAB release", r.matlab_release)}${items("MATLAB products", r.matlab_products)}${items("Frontend packages", r.npm_packages)}
        ${item("Files", `${m.files.length} (${size(total(m))})`)}</dl></section>
      <div class="row"><button name="action" value="save" class="secondary">Save draft</button><button name="action" value="submit">Save and submit for review</button></div>
    </form>`, who);
}

export function publishPage(who) {
  return page("Publish a package", `<a class="back" href="/exchange">All packages</a><p class="eyebrow">Publish</p><h1>Share a tab, device or script</h1>
    <ol class="steps"><li><strong>Package it on your rig.</strong> In MATLAB, from your Luminos checkout, run for example
      <pre>${e(PACKAGE_COMMAND)}(device="Live_ALI", version="1.0.0")</pre>It collects the device and its paired tab (or use tab=… or script=…) and records the Luminos version,
      the MATLAB products it needs and the rigs it is configured on.</li>
    <li><strong>Upload the .zip here.</strong> The exchange checks every file against the package's manifest.</li>
    <li><strong>Describe it and add a screenshot,</strong> then submit it. An administrator reviews the exact archive before other members can download it.</li></ol>
    <form action="/exchange/publish" method="post" enctype="multipart/form-data" class="stack upload">${csrf(who)}
      <label for="archive">Package archive (.zip, at most 25 MB)</label><input id="archive" name="archive" type="file" accept=".zip,application/zip" required>
      <button>Upload package</button></form>
    <p class="meta">Uploading a higher version of a package you published adds a new version. The package format is described in PACKAGE_FORMAT.md in the portal's source.</p>`, who);
}

const statusList = (rows, empty) => rows.length ? `<div class="list">${rows.map((v) => `<a class="card proposal" href="${versionLink(v)}"><div>
  <h3>${e(v.manifest.name)} ${e(v.version)}</h3><p>${e(v.package_id)} · ${e(STATUS[v.status])}${v.review_note ? " · " + e(v.review_note) : ""}</p></div>
  <span>${e(day(v.reviewed_at || v.submitted_at || v.created_at))}</span></a>`).join("")}</div>` : `<p class='empty'>${e(empty)}</p>`;

export function minePage(who, rows) {
  return page("My packages", `<p class="eyebrow">Lab exchange</p><h1>My packages</h1><p>Every version you uploaded, including drafts and versions waiting for review.</p>
    ${statusList(rows, "You have not uploaded a package yet.")}<p><a class="button" href="/exchange/publish">Publish a package</a></p>`, who);
}

export function reviewPage(who, rows) {
  return page("Review", `<p class="eyebrow">Administrator</p><h1>Waiting for review</h1><p>Open a version to inspect its files and manifest, download it, and publish or reject it.</p>
    ${statusList(rows, "Nothing is waiting for review.")}`, who);
}

export function profilePage(who, profile, saved = false) {
  const links = [...profile.links, ...Array(5).fill({ label: "", url: "" })].slice(0, 5);
  return page("Profile", `<p class="eyebrow">Lab exchange</p><h1>Your profile</h1><p>Shown next to the packages you share, to lab members only.</p>
    ${saved ? "<p class='notice'>Saved.</p>" : ""}
    <form action="/exchange/profile" method="post" class="stack edit">${csrf(who)}
      <label for="display_name">Name</label><input id="display_name" name="display_name" value="${e(profile.display_name)}" maxlength="100" required>
      <label for="affiliation">Affiliation</label><input id="affiliation" name="affiliation" value="${e(profile.affiliation)}" maxlength="150">
      <fieldset><legend>Links</legend><p class="hint">For example LinkedIn, Google Scholar, ORCID or a lab page. https:// addresses only.</p>
      ${links.map((l, i) => `<div class="link-row"><input name="link_label_${i + 1}" value="${e(l.label)}" placeholder="Label" maxlength="40" aria-label="Link ${i + 1} label">
        <input name="link_url_${i + 1}" value="${e(l.url)}" placeholder="https://" maxlength="300" aria-label="Link ${i + 1} address"></div>`).join("")}</fieldset>
      <div class="row"><button>Save profile</button></div></form>`, who);
}

// status: the administrator's decision on this identity's request, if any.
export function notMemberPage(who, status = "requested") {
  const message = status === "rejected"
    ? "You are signed in, but an administrator has not given this identity access to the exchange. If you think that is a mistake, contact the lab."
    : "You are signed in, but this identity does not have access yet. Your request is waiting for the lab's exchange administrator, who sees the details below. Check back here after they approve it.";
  return page("Members only", `<p class="eyebrow">Lab exchange</p><h1>The exchange is for lab members</h1><p>${e(message)}</p>
    <dl class="identity">${item("Name", who.name)}${item("Email", who.email || "Your institution did not release an email address")}
      ${item("Institution", who.idp_name)}${item("Identity provider", who.idp || "Not reported")}</dl>
    <p><a href="/">Return to approvals</a></p>`, who);
}

const when = (value) => Number.isFinite(value) ? new Date(value).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "—";
// Administrators admit or refuse people who signed in, and end access they gave.
export function membersPage(who, rows, listed) {
  const by = (status) => rows.filter((r) => r.status === status);
  const action = (r, path, label, cls = "") => `<form action="/exchange/members/${encodeURIComponent(r.id)}/${path}" method="post">${csrf(who)}
    <button${cls ? ` class="${cls}"` : ""}>${label}</button></form>`;
  const person = (r, actions, note) => `<article class="card person"><div><h3>${e(r.name)}</h3>
    <p>${e(r.email || "No email released")} · ${e(r.idp_name || "Unknown institution")}</p>
    <p class="meta">${e(note)} · identity provider ${e(r.idp || "not reported")}</p></div><div class="row">${actions}</div></article>`;
  const section = (title, list, empty, render) => `<section><div class="section-title"><h2>${e(title)}</h2><span>${list.length}</span></div>
    ${list.length ? `<div class="list">${list.map(render).join("")}</div>` : `<p class="empty">${e(empty)}</p>`}</section>`;
  return page("Members", `<p class="eyebrow">Administrator</p><h1>Members</h1>
    <p>Everyone who signs in to the portal without exchange access appears here. Granting access admits that exact CILogon identity.</p>
    ${section("Waiting for access", by("requested"), "No one is waiting.", (r) => person(r,
      action(r, "grant", "Grant access") + action(r, "reject", "Reject", "secondary"), `First signed in ${when(r.requested_at)}, last seen ${when(r.last_seen)}`))}
    ${section("Members you admitted", by("member"), "No one yet.", (r) => person(r,
      action(r, "remove", "Remove access", "secondary"), `Admitted ${when(r.decided_at)} by ${r.decided_by || "an administrator"}`))}
    ${section("Rejected or removed", by("rejected"), "No one.", (r) => person(r,
      action(r, "grant", "Grant access", "secondary"), `Decided ${when(r.decided_at)} by ${r.decided_by || "an administrator"}`))}
    <section><h2>Listed in the portal's settings</h2><p class="meta">These come from APPROVAL_EXCHANGE_ADMINS and APPROVAL_EXCHANGE_MEMBERS in the portal's
      .env file and are changed there. They need a sign-in from a trusted identity provider.</p>
      <dl class="identity">${items("Administrators", listed.admins)}${items("Members", listed.members)}
      ${!listed.admins.length && !listed.members.length ? "<dd>None</dd>" : ""}</dl></section>`, who);
}

export function disabledPage(who) {
  return page("Exchange", `<p class="eyebrow">Lab exchange</p><h1>The exchange is not set up yet</h1>
    <p>This portal has no exchange administrator or trusted identity provider configured.</p><p><a href="/">Return to approvals</a></p>`, who);
}
