import { createHash } from "node:crypto";
import { Refusal } from "./store.mjs";
import { ZipError, readEntry, readZip, writeZip } from "./zip.mjs";

// The rules of PACKAGE_FORMAT.md. Luminos's packaging and install commands
// enforce the same rules on the instrument computer.
export const FORMAT = "luminos-package/1";
export const MANIFEST = "luminos-package.json";
export const KINDS = ["tab+device", "tab", "device", "script"];
export const LIMITS = { archiveBytes: 25 * 1024 * 1024, entries: 3000, totalBytes: 100 * 1024 * 1024, manifestBytes: 1024 * 1024,
  previewBytes: 3 * 1024 * 1024 };
const EXTENSIONS = new Set([".m", ".mat", ".json", ".md", ".txt", ".csv", ".yaml", ".yml", ".ts", ".tsx", ".js", ".jsx", ".mjs",
  ".css", ".html", ".py", ".png", ".jpg", ".jpeg", ".svg"]);
const ROOTS = { tab: "src/User_Interface/frontend/src/userTabs", device: "src/Devices/User_Devices", script: "src/Experimental_Scripts/User_Scripts" };
const NAMES = { device: /^[A-Za-z][A-Za-z0-9_]{0,62}$/, tab: /^[A-Za-z][A-Za-z0-9]{0,62}$/, script: /^[A-Za-z][A-Za-z0-9_]{0,62}$/ };
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const ID = /^[a-z][a-z0-9-]{2,59}$/;
const VERSION = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/;
const SHA256 = /^[a-f0-9]{64}$/;

const bad = (message) => { throw new Refusal(400, message); };
export const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
// Sorts versions numerically: 1.10.0 after 1.9.0.
export const versionKey = (version) => version.split(".").map((part) => part.padStart(5, "0")).join(".");

function fields(value, keys, label) {
  if (!isObject(value)) bad(`${label} must be an object.`);
  for (const key of Object.keys(value)) if (!keys.includes(key)) bad(`${label} has an unknown field "${key}".`);
  for (const key of keys) if (!Object.hasOwn(value, key)) bad(`${label} is missing "${key}".`);
  return value;
}
// Plain text: newlines only where multiline, no other control characters.
function text(value, label, { max, min = 0, multiline = false }) {
  if (typeof value !== "string") bad(`${label} must be text.`);
  const clean = value.replace(/\r\n?/g, "\n").trim();
  if ((multiline ? /[\u0000-\u0008\u000b-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/).test(clean)) bad(`${label} contains control characters.`);
  if (clean.length < min) bad(`${label} is required.`);
  if (clean.length > max) bad(`${label} is longer than ${max} characters.`);
  return clean;
}
function list(value, label, { max = 50, min = 0, item = (x, l) => text(x, l, { max: 200, min: 1 }) } = {}) {
  if (!Array.isArray(value)) bad(`${label} must be a list.`);
  if (value.length < min) bad(`${label} needs at least ${min} entr${min === 1 ? "y" : "ies"}.`);
  if (value.length > max) bad(`${label} has more than ${max} entries.`);
  return value.map((x, i) => item(x, `${label} entry ${i + 1}`));
}
function pattern(value, regex, label) {
  if (typeof value !== "string" || !regex.test(value)) bad(`${label} is not valid.`);
  return value;
}

// A path inside the archive, relative to the Luminos checkout.
export function checkPath(path) {
  if (typeof path !== "string" || path.length > 240) bad("A file path is too long.");
  const segments = path.split("/");
  if (segments.length > 16 || segments.some((s) => !SEGMENT.test(s) || s === "." || s === "..")) bad(`${path} is not an allowed path.`);
  const extension = /\.[^.]+$/.exec(segments.at(-1))?.[0].toLowerCase();
  if (!extension || !EXTENSIONS.has(extension)) bad(`${path} has a file type packages cannot contain.`);
  return path;
}

function components(value, kind) {
  if (!isObject(value)) bad("components must be an object.");
  for (const key of Object.keys(value)) if (!["device", "tab", "script"].includes(key)) bad(`components has an unknown field "${key}".`);
  const has = { device: !!value.device, tab: !!value.tab, script: !!value.script };
  const expected = { "tab+device": ["tab", "device"], tab: ["tab"], device: ["device"], script: ["script"] }[kind];
  if (Object.keys(has).some((k) => has[k] !== expected.includes(k))) bad(`components must hold exactly the ${expected.join(" and ")} of a "${kind}" package.`);
  const out = {};
  if (has.device) {
    const d = fields(value.device, ["class", "path"], "components.device");
    const name = pattern(d.class, NAMES.device, "components.device.class");
    if (d.path !== `${ROOTS.device}/${name}`) bad(`components.device.path must be ${ROOTS.device}/${name}.`);
    out.device = { class: name, path: d.path };
  }
  if (has.tab) {
    const t = fields(value.tab, ["name", "entry", "path", "tests"], "components.tab");
    const name = pattern(t.name, NAMES.tab, "components.tab.name");
    if (t.entry !== `${ROOTS.tab}/${name}.tsx` && t.entry !== `${ROOTS.tab}/${name}.jsx`) bad(`components.tab.entry must be ${ROOTS.tab}/${name}.tsx or .jsx.`);
    if (t.path !== null && t.path !== `${ROOTS.tab}/${name}`) bad(`components.tab.path must be ${ROOTS.tab}/${name} or null.`);
    const tests = list(t.tests, "components.tab.tests", { max: 3, item: (x, l) => {
      if (![".test.tsx", ".test.ts", ".test.jsx"].some((s) => x === `${ROOTS.tab}/__tests__/${name}${s}`)) bad(`${l} is not an allowed test path.`);
      return x;
    } });
    out.tab = { name, entry: t.entry, path: t.path, tests };
  }
  if (has.script) {
    const s = fields(value.script, ["name", "path"], "components.script");
    const name = pattern(s.name, NAMES.script, "components.script.name");
    if (s.path !== `${ROOTS.script}/${name}`) bad(`components.script.path must be ${ROOTS.script}/${name}.`);
    out.script = { name, path: s.path };
  }
  return out;
}

const inComponent = (path, c) => (c.device && path.startsWith(c.device.path + "/")) || (c.script && path.startsWith(c.script.path + "/")) ||
  (c.tab && (path === c.tab.entry || c.tab.tests.includes(path) || (c.tab.path && path.startsWith(c.tab.path + "/"))));

// Returns the manifest with every field checked and in the documented order.
export function validateManifest(m) {
  fields(m, ["format", "id", "name", "version", "kind", "summary", "description", "authors", "components", "designed_for", "requires",
    "config_example", "files", "packaged"], "luminos-package.json");
  if (m.format !== FORMAT) bad(`format must be "${FORMAT}".`);
  if (!KINDS.includes(m.kind)) bad(`kind must be one of ${KINDS.join(", ")}.`);
  const parts = components(m.components, m.kind);
  const designed = fields(m.designed_for, ["rigs", "hardware", "notes"], "designed_for");
  const requires = fields(m.requires, ["luminos", "matlab_release", "matlab_products", "luminos_devices", "npm_packages", "python", "other"], "requires");
  if (m.config_example !== null && (!isObject(m.config_example) || Buffer.byteLength(JSON.stringify(m.config_example)) > 64 * 1024)) {
    bad("config_example must be an object of at most 64 KB, or null.");
  }
  const seen = new Set();
  const files = list(m.files, "files", { min: 1, max: LIMITS.entries, item: (f, l) => {
    fields(f, ["path", "size", "sha256"], l);
    const path = checkPath(f.path);
    if (!inComponent(path, parts)) bad(`${path} is outside the package's components.`);
    if (seen.has(path.toLowerCase())) bad(`${path} is listed twice.`);
    seen.add(path.toLowerCase());
    if (!Number.isSafeInteger(f.size) || f.size < 0) bad(`${l} has an invalid size.`);
    return { path, size: f.size, sha256: pattern(f.sha256, SHA256, `${l} sha256`) };
  } });
  if (parts.tab && !seen.has(parts.tab.entry.toLowerCase())) bad("The tab's entry file is missing from files.");
  const packaged = fields(m.packaged, ["at", "luminos_version", "luminos_commit", "matlab_release", "tool"], "packaged");
  if (typeof packaged.at !== "string" || !Number.isFinite(Date.parse(packaged.at))) bad("packaged.at must be an ISO 8601 time.");
  return {
    format: FORMAT,
    id: pattern(m.id, ID, "id"),
    name: text(m.name, "name", { min: 1, max: 80 }),
    version: pattern(m.version, VERSION, "version"),
    kind: m.kind,
    summary: text(m.summary, "summary", { max: 200 }),
    description: text(m.description, "description", { max: 8000, multiline: true }),
    authors: list(m.authors, "authors", { min: 1, max: 10, item: (a, l) => ({ name: text(fields(a, ["name"], l).name, `${l} name`, { min: 1, max: 100 }) }) }),
    components: parts,
    designed_for: { rigs: list(designed.rigs, "designed_for.rigs"), hardware: list(designed.hardware, "designed_for.hardware"),
      notes: text(designed.notes, "designed_for.notes", { max: 2000, multiline: true }) },
    requires: {
      luminos: pattern(requires.luminos, /^\d{1,4}(\.\d{1,4}){0,2}$/, "requires.luminos"),
      matlab_release: pattern(requires.matlab_release, /^(R\d{4}[ab])?$/, "requires.matlab_release"),
      matlab_products: list(requires.matlab_products, "requires.matlab_products"),
      luminos_devices: list(requires.luminos_devices, "requires.luminos_devices"),
      npm_packages: list(requires.npm_packages, "requires.npm_packages"),
      python: list(requires.python, "requires.python"),
      other: list(requires.other, "requires.other"),
    },
    config_example: m.config_example,
    files,
    packaged: { at: packaged.at, luminos_version: text(packaged.luminos_version, "packaged.luminos_version", { max: 40 }),
      luminos_commit: pattern(packaged.luminos_commit, /^([a-f0-9]{7,40})?$/, "packaged.luminos_commit"),
      matlab_release: text(packaged.matlab_release, "packaged.matlab_release", { max: 20 }), tool: text(packaged.tool, "packaged.tool", { max: 80 }) },
  };
}

// Checks an uploaded archive without writing anything to disk: the limits,
// every entry name, the manifest, and each file's size and SHA-256.
export function checkArchive(buffer) {
  if (buffer.length > LIMITS.archiveBytes) bad("The archive is larger than 25 MB.");
  try {
    const entries = readZip(buffer, { maxEntries: LIMITS.entries });
    let total = 0, manifestEntry = null;
    const byName = new Map();
    for (const entry of entries) {
      total += entry.size;
      if (total > LIMITS.totalBytes) bad("The archive holds more than 100 MB of files.");
      if (entry.name.endsWith("/")) {
        if (entry.size || entry.name.slice(0, -1).split("/").some((s) => !SEGMENT.test(s))) bad(`${entry.name} is not an allowed folder.`);
        continue;
      }
      if (entry.name === MANIFEST) { manifestEntry = entry; continue; }
      if (byName.has(entry.name)) bad(`${entry.name} appears twice in the archive.`);
      byName.set(entry.name, entry);
    }
    if (!manifestEntry) bad(`The archive has no ${MANIFEST} at its root.`);
    if (manifestEntry.size > LIMITS.manifestBytes) bad(`${MANIFEST} is larger than 1 MB.`);
    let raw;
    try { raw = JSON.parse(readEntry(buffer, manifestEntry).toString("utf8")); }
    catch (error) { if (error instanceof ZipError) throw error; bad(`${MANIFEST} is not valid JSON.`); }
    const manifest = validateManifest(raw);
    if (manifest.files.length !== byName.size) bad(`The archive's files do not match ${MANIFEST}.`);
    const files = manifest.files.map((f) => {
      const entry = byName.get(f.path);
      if (!entry) bad(`${f.path} is listed in ${MANIFEST} but not in the archive.`);
      const data = readEntry(buffer, entry);
      if (data.length !== f.size || sha256(data) !== f.sha256) bad(`${f.path} does not match its size or SHA-256 in ${MANIFEST}.`);
      return { path: f.path, data };
    });
    return { manifest, files };
  } catch (error) {
    if (error instanceof ZipError) bad(error.message);
    throw error;
  }
}

// The archive members download: the reviewed manifest first, then the files
// in path order.
export function buildArchive(manifest, files) {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return writeZip([{ name: MANIFEST, data: Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8") },
    ...sorted.map((f) => ({ name: f.path, data: f.data }))]);
}

const lines = (value) => String(value ?? "").replace(/\r\n?/g, "\n").split("\n").map((x) => x.trim()).filter(Boolean);

// The fields PACKAGE_FORMAT.md marks editable, from the exchange's edit form.
// Lists arrive one entry per line.
export function applyEdits(manifest, form) {
  return validateManifest({
    ...manifest,
    name: form.name ?? manifest.name,
    summary: form.summary ?? manifest.summary,
    description: form.description ?? manifest.description,
    authors: form.authors === undefined ? manifest.authors : lines(form.authors).map((name) => ({ name })),
    designed_for: {
      rigs: form.rigs === undefined ? manifest.designed_for.rigs : lines(form.rigs),
      hardware: form.hardware === undefined ? manifest.designed_for.hardware : lines(form.hardware),
      notes: form.notes ?? manifest.designed_for.notes,
    },
    requires: {
      ...manifest.requires,
      luminos_devices: form.luminos_devices === undefined ? manifest.requires.luminos_devices : lines(form.luminos_devices),
      python: form.python === undefined ? manifest.requires.python : lines(form.python),
      other: form.other === undefined ? manifest.requires.other : lines(form.other),
    },
  });
}

// PNG, JPEG or WebP by content, never by the name the browser sent.
export function previewType(data) {
  if (data.length > LIMITS.previewBytes) bad("The preview is larger than 3 MB.");
  if (data.length > 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.length > 12 && data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  bad("The preview must be a PNG, JPEG or WebP image.");
}
