import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { same } from "./canonical.mjs";
import { Refusal } from "./store.mjs";
import { applyEdits, buildArchive, checkArchive, previewType, sha256, versionKey } from "./packages.mjs";

// The lab exchange: members upload Luminos packages (PACKAGE_FORMAT.md), an
// administrator reviews each version, and members download published ones.
// Archives and previews are files named by their SHA-256 under <dir>/blobs;
// everything else lives in the portal's database.
const VERSION_ID = /^pkv_[a-f0-9]{32}$/;
const missing = () => { throw new Refusal(404, "Not found."); };
const bad = (message) => { throw new Refusal(400, message); };
const conflict = (message) => { throw new Refusal(409, message); };
const displayName = (who) => String(who.name || "Signed-in user").slice(0, 200);
const SUBMITTED = "('pending', 'published', 'withdrawn')";

function line(value, label, max, min = 0) {
  const text = String(value ?? "").trim();
  if (/[\u0000-\u001f\u007f]/.test(text)) bad(`${label} contains control characters.`);
  if (text.length < min) bad(`${label} is required.`);
  if (text.length > max) bad(`${label} is longer than ${max} characters.`);
  return text;
}
function httpsUrl(value, label) {
  let url;
  try { url = new URL(String(value).trim()); } catch { bad(`${label} must be a full https:// address.`); }
  if (url.protocol !== "https:" || url.username || url.password || url.href.length > 300) bad(`${label} must be an https:// address of at most 300 characters.`);
  return url.href;
}

export class Exchange {
  // options: { dir, members, admins, idps } from readConfig().exchange.
  constructor(store, { dir, members, admins, idps }) {
    this.store = store;
    this.db = store.db;
    this.dir = dir;
    this.members = new Set(members);
    this.admins = new Set(admins);
    this.idps = new Set(idps);
    mkdirSync(join(dir, "blobs"), { recursive: true });
    // People who signed in before access requests were recorded.
    for (const s of this.db.prepare(`SELECT issuer, subject, display_name AS name, email, idp, idp_name, min(created_at) AS at
      FROM web_sessions GROUP BY issuer, subject`).all()) {
      if (!this.access(s).member) this.noteRequest(s, s.at);
    }
  }

  // Administrators, and members listed in the settings, need a listed email
  // from a trusted identity provider: CILogon also signs in social accounts,
  // whose email claims prove less. Members an administrator admitted on the
  // portal are admitted by their CILogon identity instead.
  access(who) {
    const email = typeof who?.email === "string" ? who.email.trim().toLowerCase() : "";
    const trusted = !!email && typeof who?.idp === "string" && this.idps.has(who.idp);
    const admin = trusted && this.admins.has(email);
    if (admin || (trusted && this.members.has(email))) return { member: true, admin, listed: true };
    const row = who?.issuer && who?.subject
      ? this.db.prepare("SELECT status FROM exchange_access WHERE issuer = ? AND subject = ?").get(who.issuer, who.subject) : null;
    return { member: row?.status === "member", admin: false, listed: false, status: row?.status ?? null };
  }

  // Records a signed-in non-member, so administrators see who asked; refreshes
  // their details at most once a minute and never reopens a decision.
  noteRequest(who, at = this.store.now()) {
    if (!who?.issuer || !who?.subject) return;
    const text = (value, max) => typeof value === "string" && value ? value.slice(0, max) : null;
    this.db.prepare(`INSERT INTO exchange_access(id, issuer, subject, name, email, idp, idp_name, status, requested_at, last_seen)
      VALUES(?,?,?,?,?,?,?,'requested',?,?) ON CONFLICT(issuer, subject) DO UPDATE SET name = excluded.name, email = excluded.email,
      idp = excluded.idp, idp_name = excluded.idp_name, last_seen = excluded.last_seen WHERE last_seen < excluded.last_seen - 60000`)
      .run("acc_" + randomUUID().replaceAll("-", ""), who.issuer, who.subject, displayName(who), text(who.email, 320), text(who.idp, 500),
        text(who.idp_name, 200), at, at);
  }
  accessList(who) {
    this.require(who, { admin: true });
    return this.db.prepare("SELECT * FROM exchange_access ORDER BY status = 'requested' DESC, last_seen DESC").all();
  }
  requestCount() {
    return this.db.prepare("SELECT count(*) AS n FROM exchange_access WHERE status = 'requested'").get().n;
  }
  // grant: admit them; reject: decline the request; remove: end access
  // granted here. Any decision can be changed later.
  decideAccess(who, id, decision) {
    this.require(who, { admin: true });
    const status = { grant: "member", reject: "rejected", remove: "rejected" }[decision];
    if (!status || typeof id !== "string" || !/^acc_[a-f0-9]{32}$/.test(id)) bad("Invalid access decision.");
    const row = this.db.prepare("SELECT * FROM exchange_access WHERE id = ?").get(id);
    if (!row) missing();
    if (decision === "remove" && row.status !== "member") conflict("That person is not a member.");
    this.db.prepare("UPDATE exchange_access SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?").run(status, this.store.now(), displayName(who), id);
    this.store.audit("exchange_access_" + decision, { who, detail: { issuer: row.issuer, subject: row.subject, email: row.email } });
    return { status };
  }
  require(who, { admin = false } = {}) {
    const access = this.access(who);
    if (!access.member) throw new Refusal(403, "The exchange is limited to lab members.");
    if (admin && !access.admin) throw new Refusal(403, "Only an exchange administrator can do that.");
    return access;
  }

  blobPath(name) {
    if (!/^[a-f0-9]{64}$/.test(name)) throw new Error("Invalid blob name.");
    return join(this.dir, "blobs", name);
  }
  saveBlob(data) {
    const name = sha256(data), path = this.blobPath(name);
    if (!existsSync(path)) {
      const temporary = `${path}.${randomUUID()}.tmp`;
      writeFileSync(temporary, data, { flag: "wx" });
      renameSync(temporary, path);
    }
    return name;
  }
  dropBlobs(...names) {
    for (const name of names) {
      if (!name) continue;
      const used = this.db.prepare("SELECT 1 FROM exchange_versions WHERE upload_sha256=? OR archive_sha256=? OR preview_sha256=? LIMIT 1").get(name, name, name);
      if (!used) rmSync(this.blobPath(name), { force: true });
    }
  }

  row(publicId) {
    if (typeof publicId !== "string" || !VERSION_ID.test(publicId)) missing();
    const v = this.db.prepare(`SELECT v.*, p.owner_issuer, p.owner_subject, p.owner_name FROM exchange_versions v
      JOIN exchange_packages p ON p.id = v.package_id WHERE v.public_id = ?`).get(publicId);
    if (!v) missing();
    return { ...v, manifest: JSON.parse(v.manifest) };
  }
  owns(who, v) { return who.issuer === v.owner_issuer && who.subject === v.owner_subject; }
  // Published versions are visible to every member; the others only to the
  // package's owner and administrators, and to everyone else they do not exist.
  version(who, publicId) {
    const access = this.require(who);
    const v = this.row(publicId);
    const manageable = access.admin || this.owns(who, v);
    if (v.status !== "published" && !manageable) missing();
    return { ...v, manageable, admin: access.admin };
  }
  manage(who, publicId) {
    const v = this.version(who, publicId);
    if (!v.manageable) throw new Refusal(403, "Only the package's owner or an administrator can do that.");
    return v;
  }
  latestSubmitted(packageId) {
    return this.db.prepare(`SELECT version, version_key FROM exchange_versions WHERE package_id = ? AND status IN ${SUBMITTED}
      ORDER BY version_key DESC LIMIT 1`).get(packageId);
  }
  checkNewer(packageId, version) {
    const latest = this.latestSubmitted(packageId);
    if (latest && versionKey(version) <= latest.version_key) {
      conflict(`Version ${version} must be higher than ${latest.version}, the latest submitted version of ${packageId}.`);
    }
  }

  upload(who, archive) {
    const access = this.require(who);
    const { manifest } = checkArchive(archive);
    const name = this.saveBlob(archive);
    const result = this.store.tx(() => {
      const pkg = this.db.prepare("SELECT * FROM exchange_packages WHERE id = ?").get(manifest.id);
      if (pkg && !access.admin && !(pkg.owner_issuer === who.issuer && pkg.owner_subject === who.subject)) {
        throw new Refusal(403, `The package id "${manifest.id}" belongs to ${pkg.owner_name}. Choose another id.`);
      }
      this.checkNewer(manifest.id, manifest.version);
      // A draft or rejected version with the same number is replaced; submitted
      // numbers were refused above.
      const replaced = this.db.prepare("SELECT * FROM exchange_versions WHERE package_id = ? AND version = ?").get(manifest.id, manifest.version);
      if (replaced) this.db.prepare("DELETE FROM exchange_versions WHERE public_id = ?").run(replaced.public_id);
      if (!pkg) {
        this.db.prepare("INSERT INTO exchange_packages(id, owner_issuer, owner_subject, owner_name, created_at) VALUES(?,?,?,?,?)")
          .run(manifest.id, who.issuer, who.subject, displayName(who), this.store.now());
      }
      const publicId = "pkv_" + randomUUID().replaceAll("-", "");
      this.db.prepare(`INSERT INTO exchange_versions(public_id, package_id, version, version_key, status, manifest, upload_sha256,
        uploader_issuer, uploader_subject, uploader_name, created_at) VALUES(?,?,?,?,'draft',?,?,?,?,?,?)`)
        .run(publicId, manifest.id, manifest.version, versionKey(manifest.version), JSON.stringify(manifest), name,
          who.issuer, who.subject, displayName(who), this.store.now());
      this.store.audit("exchange_uploaded", { proposal: publicId, who, detail: { package: manifest.id, version: manifest.version, sha256: name } });
      return { public_id: publicId, replaced };
    });
    if (result.replaced) this.dropBlobs(result.replaced.upload_sha256, result.replaced.archive_sha256, result.replaced.preview_sha256);
    return { public_id: result.public_id, id: manifest.id, version: manifest.version };
  }

  edit(who, publicId, form) {
    const v = this.manage(who, publicId);
    if (v.status !== "draft" && v.status !== "rejected") conflict("Only a draft can be edited. Upload a new version to change a submitted one.");
    const manifest = applyEdits(v.manifest, form);
    this.db.prepare("UPDATE exchange_versions SET manifest = ?, status = 'draft' WHERE public_id = ? AND status IN ('draft', 'rejected')")
      .run(JSON.stringify(manifest), publicId);
    return manifest;
  }

  // The preview is not part of the archive, so it can change after review.
  setPreview(who, publicId, data) {
    const v = this.manage(who, publicId);
    if (v.status === "withdrawn") conflict("This version was withdrawn.");
    const type = previewType(data);
    const name = this.saveBlob(data);
    this.db.prepare("UPDATE exchange_versions SET preview_sha256 = ?, preview_type = ? WHERE public_id = ?").run(name, type, publicId);
    this.store.audit("exchange_preview_set", { proposal: publicId, who, detail: { sha256: name } });
    if (v.preview_sha256 !== name) this.dropBlobs(v.preview_sha256);
  }

  // Rebuilds the archive with the edited manifest; the administrator reviews
  // that exact archive.
  submit(who, publicId) {
    const v = this.manage(who, publicId);
    if (v.status !== "draft" && v.status !== "rejected") conflict("This version was already submitted.");
    if (!v.manifest.summary || !v.manifest.description) bad("Add a summary and a description before submitting.");
    const { files } = checkArchive(readFileSync(this.blobPath(v.upload_sha256)));
    const archive = buildArchive(v.manifest, files);
    checkArchive(archive);
    const name = this.saveBlob(archive);
    this.store.tx(() => {
      this.checkNewer(v.package_id, v.version);
      const changed = this.db.prepare(`UPDATE exchange_versions SET status = 'pending', archive_sha256 = ?, archive_size = ?, submitted_at = ?,
        reviewed_at = NULL, reviewer_name = NULL, review_note = NULL WHERE public_id = ? AND status IN ('draft', 'rejected')`)
        .run(name, archive.length, this.store.now(), publicId);
      if (changed.changes !== 1) conflict("This version was already submitted.");
      this.store.audit("exchange_submitted", { proposal: publicId, who, detail: { sha256: name } });
    });
    if (v.archive_sha256 && v.archive_sha256 !== name) this.dropBlobs(v.archive_sha256);
    return { sha256: name };
  }

  review(who, publicId, decision, shownSha256, note) {
    this.require(who, { admin: true });
    if (decision !== "publish" && decision !== "reject") bad("Invalid review decision.");
    const text = line(note, "The review note", 1000);
    return this.store.tx(() => {
      const v = this.row(publicId);
      if (v.status !== "pending") conflict("This version is no longer waiting for review.");
      if (!same(v.archive_sha256, shownSha256)) conflict("The archive is not the one you reviewed. Reload the page and review it again.");
      const status = decision === "publish" ? "published" : "rejected";
      this.db.prepare("UPDATE exchange_versions SET status = ?, reviewed_at = ?, reviewer_name = ?, review_note = ? WHERE public_id = ? AND status = 'pending'")
        .run(status, this.store.now(), displayName(who), text || null, publicId);
      this.store.audit("exchange_" + status, { proposal: publicId, who, detail: { sha256: v.archive_sha256 } });
      return { status };
    });
  }

  withdraw(who, publicId) {
    const v = this.manage(who, publicId);
    if (v.status !== "pending" && v.status !== "published") conflict("Only a submitted or published version can be withdrawn.");
    this.db.prepare("UPDATE exchange_versions SET status = 'withdrawn' WHERE public_id = ?").run(publicId);
    this.store.audit("exchange_withdrawn", { proposal: publicId, who });
  }

  deleteDraft(who, publicId) {
    const v = this.manage(who, publicId);
    if (v.status !== "draft" && v.status !== "rejected") conflict("Only a draft or a rejected version can be deleted.");
    this.store.tx(() => {
      this.db.prepare("DELETE FROM exchange_versions WHERE public_id = ?").run(publicId);
      if (!this.db.prepare("SELECT 1 FROM exchange_versions WHERE package_id = ? LIMIT 1").get(v.package_id)) {
        this.db.prepare("DELETE FROM exchange_packages WHERE id = ?").run(v.package_id);
      }
      this.store.audit("exchange_deleted", { proposal: publicId, who, detail: { package: v.package_id, version: v.version } });
    });
    this.dropBlobs(v.upload_sha256, v.archive_sha256, v.preview_sha256);
    return v.package_id;
  }

  // Drafts download as uploaded; submitted versions as reviewed.
  download(who, publicId) {
    const v = this.version(who, publicId);
    const name = v.archive_sha256 || v.upload_sha256;
    const path = this.blobPath(name);
    this.store.audit("exchange_downloaded", { proposal: publicId, who, detail: { sha256: name } });
    return { path, size: statSync(path).size, filename: `${v.package_id}-${v.version}${v.status === "published" ? "" : "-" + v.status}.zip` };
  }
  preview(who, publicId) {
    const v = this.version(who, publicId);
    if (!v.preview_sha256) missing();
    return { path: this.blobPath(v.preview_sha256), type: v.preview_type };
  }

  downloads(publicId) {
    return this.db.prepare("SELECT count(*) AS n FROM audit WHERE event = 'exchange_downloaded' AND public_id = ?").get(publicId).n;
  }
  withProfile(v) {
    return { ...v, profile: this.profile({ issuer: v.owner_issuer, subject: v.owner_subject }, v.owner_name) };
  }
  // The newest published version of each package.
  catalog(who) {
    this.require(who);
    return this.db.prepare(`SELECT v.*, p.owner_issuer, p.owner_subject, p.owner_name FROM exchange_versions v
      JOIN exchange_packages p ON p.id = v.package_id WHERE v.status = 'published' AND v.version_key =
        (SELECT max(w.version_key) FROM exchange_versions w WHERE w.package_id = v.package_id AND w.status = 'published')
      ORDER BY v.reviewed_at DESC`).all().map((v) => this.withProfile({ ...v, manifest: JSON.parse(v.manifest) }));
  }
  // A package's versions this member may see, newest first, and the one to
  // show: publicId's, else the newest published, else the newest.
  package(who, packageId, publicId = null) {
    const access = this.require(who);
    if (typeof packageId !== "string" || !/^[a-z][a-z0-9-]{2,59}$/.test(packageId)) missing();
    const pkg = this.db.prepare("SELECT * FROM exchange_packages WHERE id = ?").get(packageId);
    if (!pkg) missing();
    const manageable = access.admin || (pkg.owner_issuer === who.issuer && pkg.owner_subject === who.subject);
    const versions = this.db.prepare(`SELECT v.*, p.owner_issuer, p.owner_subject, p.owner_name FROM exchange_versions v
      JOIN exchange_packages p ON p.id = v.package_id WHERE v.package_id = ? ORDER BY v.version_key DESC`).all(packageId)
      .filter((v) => manageable || v.status === "published").map((v) => ({ ...v, manifest: JSON.parse(v.manifest), manageable, admin: access.admin }));
    const shown = publicId ? versions.find((v) => v.public_id === publicId) : versions.find((v) => v.status === "published") || versions[0];
    if (!shown) missing();
    return { id: packageId, versions, shown: this.withProfile(shown), downloads: this.downloads(shown.public_id) };
  }
  mine(who) {
    this.require(who);
    return this.db.prepare(`SELECT v.*, p.owner_name FROM exchange_versions v JOIN exchange_packages p ON p.id = v.package_id
      WHERE p.owner_issuer = ? AND p.owner_subject = ? ORDER BY p.id, v.version_key DESC`).all(who.issuer, who.subject)
      .map((v) => ({ ...v, manifest: JSON.parse(v.manifest) }));
  }
  queue(who) {
    this.require(who, { admin: true });
    return this.db.prepare(`SELECT v.*, p.owner_name FROM exchange_versions v JOIN exchange_packages p ON p.id = v.package_id
      WHERE v.status = 'pending' ORDER BY v.submitted_at`).all().map((v) => ({ ...v, manifest: JSON.parse(v.manifest) }));
  }
  pendingCount() {
    return this.db.prepare("SELECT count(*) AS n FROM exchange_versions WHERE status = 'pending'").get().n;
  }

  profile(who, fallbackName = null) {
    const row = this.db.prepare("SELECT * FROM exchange_profiles WHERE issuer = ? AND subject = ?").get(who.issuer, who.subject);
    return row ? { display_name: row.display_name, affiliation: row.affiliation, links: JSON.parse(row.links) }
      : { display_name: fallbackName ?? displayName(who), affiliation: "", links: [] };
  }
  // Up to five labelled https links, from form fields link_label_N/link_url_N.
  saveProfile(who, form) {
    this.require(who);
    const links = [];
    for (let i = 1; i <= 5; i++) {
      const label = line(form["link_label_" + i], `Link ${i} label`, 40), url = String(form["link_url_" + i] ?? "").trim();
      if (!label && !url) continue;
      if (!label || !url) bad(`Link ${i} needs both a label and an address.`);
      links.push({ label, url: httpsUrl(url, `Link ${i}`) });
    }
    const profile = { display_name: line(form.display_name, "Name", 100, 1), affiliation: line(form.affiliation, "Affiliation", 150), links };
    this.db.prepare(`INSERT INTO exchange_profiles(issuer, subject, display_name, affiliation, links, updated_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(issuer, subject) DO UPDATE SET display_name = excluded.display_name, affiliation = excluded.affiliation,
      links = excluded.links, updated_at = excluded.updated_at`)
      .run(who.issuer, who.subject, profile.display_name, profile.affiliation, JSON.stringify(links), this.store.now());
    return profile;
  }
}
