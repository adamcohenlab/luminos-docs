import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server.mjs";
import { readConfig } from "../src/config.mjs";
import { secret } from "../src/canonical.mjs";
import { checkArchive, sha256 } from "../src/packages.mjs";
import { readZip, writeZip } from "../src/zip.mjs";

const testKey = secret(), IDP = "urn:luminos:test-idp";
const testConfig = (dir, extra = {}) => readConfig({
  NODE_ENV: "test", APPROVAL_AUTH_MODE: "test", APPROVAL_TEST_AUTH: "loopback-tests-only",
  APPROVAL_TEST_KEY: testKey, APPROVAL_HOST: "127.0.0.1", APPROVAL_BASE_URL: "http://127.0.0.1:3015", APPROVAL_DATABASE: ":memory:",
  APPROVAL_EXCHANGE_DIR: dir, APPROVAL_EXCHANGE_ADMINS: "admin@lab.example", APPROVAL_EXCHANGE_MEMBERS: "alice@lab.example, Bob@Lab.example",
  APPROVAL_EXCHANGE_IDPS: IDP, ...extra,
});
async function boot(t, extra) {
  const dir = mkdtempSync(join(tmpdir(), "luminos-exchange-"));
  const config = testConfig(dir, extra), app = createApp(config);
  app.server.listen(0, "127.0.0.1");
  await once(app.server, "listening");
  const origin = "http://127.0.0.1:" + app.server.address().port;
  config.base = origin;
  t.after(async () => { await new Promise((r) => app.server.close(r)); app.store.close(); rmSync(dir, { recursive: true, force: true }); });
  return { ...app, origin };
}
async function login(origin, subject, email, idp = IDP) {
  const response = await fetch(origin + "/__test/login", { method: "POST", headers: { "content-type": "application/json", "x-luminos-test-key": testKey },
    body: JSON.stringify({ subject, email, idp, idp_name: "Test University", name: subject[0].toUpperCase() + subject.slice(1) }) });
  assert.equal(response.status, 200);
  return { cookie: response.headers.get("set-cookie").split(";")[0], csrf: (await response.json()).csrf };
}
const get = (origin, path, user) => fetch(origin + path, { redirect: "manual", headers: user ? { cookie: user.cookie } : {} });
const post = (origin, path, user, fields, originHeader = origin) => fetch(origin + path, { method: "POST", redirect: "manual",
  headers: { "content-type": "application/x-www-form-urlencoded", cookie: user.cookie, ...(originHeader ? { origin: originHeader } : {}) },
  body: new URLSearchParams({ csrf: user.csrf, ...fields }).toString() });
function upload(origin, path, user, field, data, { originHeader = origin, csrf = user.csrf } = {}) {
  const form = new FormData();
  form.set("csrf", csrf);
  form.set(field, new Blob([data]), field === "archive" ? "package.zip" : "preview.png");
  return fetch(origin + path, { method: "POST", body: form, redirect: "manual", headers: { cookie: user.cookie, ...(originHeader ? { origin: originHeader } : {}) } });
}

const TAB = "src/User_Interface/frontend/src/userTabs", DEVICE = "src/Devices/User_Devices/Live_ALI";
const FILES = [
  { path: `${DEVICE}/Live_ALI.m`, data: Buffer.from("classdef Live_ALI < Device\nend\n") },
  { path: `${DEVICE}/Live_ALI_Initializer.m`, data: Buffer.from("classdef Live_ALI_Initializer < Device_Initializer\nend\n") },
  { path: `${TAB}/LiveAli.tsx`, data: Buffer.from('export { default } from "./LiveAli/LiveAli";\n') },
  { path: `${TAB}/LiveAli/LiveAli.tsx`, data: Buffer.from("export default function LiveAli() { return null; }\n") },
];
const manifestFor = (files, extra = {}) => ({
  format: "luminos-package/1", id: "live-ali", name: "Live ALI", version: "1.0.0", kind: "tab+device", summary: "", description: "",
  authors: [{ name: "Alice" }],
  components: { device: { class: "Live_ALI", path: DEVICE }, tab: { name: "LiveAli", entry: `${TAB}/LiveAli.tsx`, path: `${TAB}/LiveAli`, tests: [] } },
  designed_for: { rigs: ["Cokecan"], hardware: [], notes: "" },
  requires: { luminos: "0.92", matlab_release: "R2025b", matlab_products: ["MATLAB"], luminos_devices: ["Camera"], npm_packages: [], python: [], other: [] },
  config_example: { deviceType: "Live_ALI", camera_name: "" },
  files: files.map((f) => ({ path: f.path, size: f.data.length, sha256: sha256(f.data) })),
  packaged: { at: "2026-12-01T00:00:00Z", luminos_version: "0.92", luminos_commit: "020790f1c", matlab_release: "R2025b", tool: "test" },
  ...extra,
});
const archive = ({ files = FILES, manifest = manifestFor(files), extra = [] } = {}) =>
  writeZip([{ name: "luminos-package.json", data: Buffer.from(JSON.stringify(manifest)) }, ...files.map((f) => ({ name: f.path, data: f.data })), ...extra]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const versionOf = (response) => /\/exchange\/versions\/(pkv_[a-f0-9]{32})/.exec(response.headers.get("location"))?.[1];

test("the exchange admits listed members from trusted identity providers only", async (t) => {
  const app = await boot(t);
  let page = await get(app.origin, "/exchange");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Lab exchange[\s\S]*return_to=%2Fexchange/, "signed-out visitors are asked to sign in and come back");
  const alice = await login(app.origin, "alice", "alice@lab.example");
  page = await get(app.origin, "/exchange", alice);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /User tabs and devices/);
  const bob = await login(app.origin, "bob", "bob@lab.example");
  assert.equal((await get(app.origin, "/exchange", bob)).status, 200, "listed emails match without regard to case");
  for (const [who, idp] of [["mallory", "urn:social:provider"], ["nobody", IDP]]) {
    const user = await login(app.origin, who, who === "mallory" ? "alice@lab.example" : "nobody@lab.example", idp);
    page = await get(app.origin, "/exchange", user);
    assert.equal(page.status, 403);
    assert.match(await page.text(), /does not have access yet[\s\S]*Test University/);
    assert.doesNotMatch(await (await get(app.origin, "/", user)).text(), /href="\/exchange"/, "non-members get no exchange link");
  }
  assert.match(await (await get(app.origin, "/", alice)).text(), /href="\/exchange"/, "members see the exchange link next to their sessions");
});

test("the exchange stays off without an administrator and a trusted identity provider", async (t) => {
  const app = await boot(t, { APPROVAL_EXCHANGE_ADMINS: "" });
  const alice = await login(app.origin, "alice", "alice@lab.example");
  const page = await get(app.origin, "/exchange", alice);
  assert.equal(page.status, 404);
  assert.match(await page.text(), /not set up yet/);
});

test("a member publishes, the administrator reviews the exact archive, and members download the reviewed manifest", async (t) => {
  const app = await boot(t);
  const alice = await login(app.origin, "alice", "alice@lab.example"), bob = await login(app.origin, "bob", "bob@lab.example");
  const admin = await login(app.origin, "admin", "admin@lab.example");
  let response = await upload(app.origin, "/exchange/publish", alice, "archive", archive());
  assert.equal(response.status, 303);
  const id = versionOf(response);
  assert.ok(id);
  assert.equal(response.headers.get("location"), `/exchange/versions/${id}/edit`);
  for (const path of [`/exchange/versions/${id}`, `/exchange/versions/${id}/download`, "/exchange/packages/live-ali"]) {
    assert.equal((await get(app.origin, path, bob)).status, 404, "other members cannot see a draft: " + path);
  }
  assert.equal((await post(app.origin, `/exchange/versions/${id}/submit`, alice, {})).status, 400, "a summary and description are required");
  response = await post(app.origin, `/exchange/versions/${id}/edit`, alice, { action: "save", name: "Live ALI", summary: "Realtime miniALI traces.",
    description: "Runs miniALI on the camera stream.\n\nOpen the Live ALI tab.", authors: "Alice\nCarol", rigs: "Cokecan", hardware: "ORCA-Fusion camera",
    notes: "", luminos_devices: "Camera\nXY stage", python: "", other: "A LabNode analysis computer" });
  assert.equal(response.status, 303);
  response = await upload(app.origin, `/exchange/versions/${id}/preview`, alice, "preview", PNG);
  assert.equal(response.status, 303);
  response = await get(app.origin, `/exchange/versions/${id}/preview`, alice);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
  assert.equal((await upload(app.origin, `/exchange/versions/${id}/preview`, alice, "preview", Buffer.from("<svg onload=alert(1)>"))).status, 400);

  response = await post(app.origin, `/exchange/versions/${id}/submit`, alice, {});
  assert.equal(response.status, 303);
  assert.equal((await get(app.origin, `/exchange/versions/${id}`, bob)).status, 404, "pending versions stay hidden from other members");
  assert.equal((await post(app.origin, `/exchange/versions/${id}/review`, alice, { decision: "publish", sha256: "0".repeat(64) })).status, 403,
    "members cannot review");
  let page = await (await get(app.origin, "/exchange/review", admin)).text();
  assert.match(page, /Live ALI 1\.0\.0/);
  page = await (await get(app.origin, `/exchange/versions/${id}`, admin)).text();
  const reviewed = /name="sha256" value="([a-f0-9]{64})"/.exec(page)[1];
  assert.equal((await post(app.origin, `/exchange/versions/${id}/review`, admin, { decision: "publish", sha256: "f".repeat(64) })).status, 409,
    "the administrator publishes only the archive they looked at");
  assert.equal((await post(app.origin, `/exchange/versions/${id}/review`, admin, { decision: "publish", sha256: reviewed, note: "" })).status, 303);

  page = await (await get(app.origin, "/exchange", bob)).text();
  assert.match(page, /Live ALI[\s\S]*Realtime miniALI traces\./);
  page = await (await get(app.origin, "/exchange/packages/live-ali", bob)).text();
  assert.match(page, /A LabNode analysis computer[\s\S]*ORCA-Fusion camera/);
  assert.match(page, new RegExp(reviewed));
  response = await get(app.origin, `/exchange/versions/${id}/download`, bob);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-disposition"), 'attachment; filename="live-ali-1.0.0.zip"');
  const downloaded = Buffer.from(await response.arrayBuffer());
  assert.equal(sha256(downloaded), reviewed);
  const { manifest, files } = checkArchive(downloaded);
  assert.equal(manifest.summary, "Realtime miniALI traces.");
  assert.deepEqual(manifest.authors, [{ name: "Alice" }, { name: "Carol" }]);
  assert.deepEqual(manifest.designed_for.hardware, ["ORCA-Fusion camera"]);
  assert.deepEqual(manifest.requires.matlab_products, ["MATLAB"], "packager facts are not editable");
  assert.deepEqual(files.map((f) => f.path).sort(), FILES.map((f) => f.path).sort());
  assert.equal(readZip(downloaded)[0].name, "luminos-package.json");

  assert.equal((await upload(app.origin, "/exchange/publish", bob, "archive", archive())).status, 403, "the id belongs to its first publisher");
  assert.equal((await upload(app.origin, "/exchange/publish", alice, "archive", archive())).status, 409, "a submitted version number is final");
  response = await upload(app.origin, "/exchange/publish", alice, "archive", archive({ manifest: manifestFor(FILES, { version: "1.10.0" }) }));
  assert.equal(response.status, 303);
  assert.equal((await upload(app.origin, "/exchange/publish", alice, "archive", archive({ manifest: manifestFor(FILES, { version: "1.9.0" }) }))).status, 303,
    "drafts do not block lower numbers");
  assert.equal((await post(app.origin, `/exchange/versions/${versionOf(response)}/delete`, alice, {})).status, 303);
  assert.equal((await post(app.origin, `/exchange/versions/${id}/withdraw`, bob, {})).status, 403, "only the owner withdraws");
  assert.equal((await post(app.origin, `/exchange/versions/${id}/withdraw`, alice, {})).status, 303);
  assert.equal((await get(app.origin, `/exchange/versions/${id}/download`, bob)).status, 404, "withdrawn versions are gone for other members");
});

test("uploads are checked: paths, file types, hashes, sizes, damage and the form protections", async (t) => {
  const app = await boot(t);
  const alice = await login(app.origin, "alice", "alice@lab.example");
  const refused = async (data, pattern, label) => {
    const response = await upload(app.origin, "/exchange/publish", alice, "archive", data);
    assert.equal(response.status, 400, label);
    assert.match(await response.text(), pattern, label);
  };
  const evil = (path, data = Buffer.from("x")) => {
    const files = [...FILES, { path, data }];
    return archive({ files });
  };
  await refused(Buffer.from("not a zip at all, just text"), /not a ZIP archive/, "not a zip");
  await refused(evil(`${DEVICE}/../../../../startup.m`), /not an allowed path/, "traversal");
  await refused(evil(`${DEVICE}/helper.dll`), /file type packages cannot contain/, "compiled code");
  await refused(evil("src/Devices/Camera/Camera.m"), /outside the package&#39;s components/, "core files");
  await refused(archive({ manifest: manifestFor(FILES, { files: manifestFor(FILES).files.map((f, i) => i ? f : { ...f, sha256: "0".repeat(64) }) }) }),
    /does not match its size or SHA-256/, "hash mismatch");
  await refused(archive({ extra: [{ name: `${DEVICE}/unlisted.m`, data: Buffer.from("%") }] }), /do not match/, "unlisted file");
  await refused(writeZip(FILES.map((f) => ({ name: f.path, data: f.data }))), /no luminos-package\.json/, "no manifest");
  await refused(archive({ manifest: { ...manifestFor(FILES), surprise: true } }), /unknown field/, "unknown field");
  await refused(archive({ manifest: manifestFor(FILES, { kind: "device" }) }), /exactly the device/, "kind and components disagree");
  await refused(archive({ manifest: manifestFor(FILES, { id: "Live ALI" }) }), /id is not valid/, "bad id");

  // An entry that inflates beyond its declared size (a ZIP bomb) is refused.
  const big = { path: `${DEVICE}/data.json`, data: Buffer.alloc(200_000, 0x20) };
  const bomb = archive({ files: [...FILES, big] });
  const entries = readZip(bomb), target = entries.find((e) => e.name === big.path);
  const directory = bomb.indexOf(Buffer.from(big.path, "latin1"), target.dataStart + target.compressedSize) - 46;
  bomb.writeUInt32LE(100, directory + 24);
  await refused(bomb, /could not be decompressed|damaged/, "zip bomb");
  // Encrypted entries are refused.
  const locked = archive(), first = readZip(locked)[0];
  const lockedDirectory = locked.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), first.dataStart);
  locked.writeUInt16LE(locked.readUInt16LE(lockedDirectory + 8) | 1, lockedDirectory + 8);
  await refused(locked, /Encrypted/, "encryption");

  assert.equal((await upload(app.origin, "/exchange/publish", alice, "archive", archive(), { originHeader: null })).status, 403, "no Origin");
  assert.equal((await upload(app.origin, "/exchange/publish", alice, "archive", archive(), { originHeader: "https://evil.example" })).status, 403, "foreign Origin");
  assert.equal((await upload(app.origin, "/exchange/publish", alice, "archive", archive(), { csrf: secret() })).status, 403, "wrong CSRF token");
  assert.equal((await upload(app.origin, "/exchange/publish", alice, "archive", Buffer.alloc(26 * 1024 * 1024))).status, 413, "too large");
});

test("profiles show https links only, next to the member's packages", async (t) => {
  const app = await boot(t);
  const alice = await login(app.origin, "alice", "alice@lab.example");
  assert.equal((await post(app.origin, "/exchange/profile", alice, { display_name: "Alice A.", link_label_1: "Site", link_url_1: "javascript:alert(1)" })).status, 400);
  assert.equal((await post(app.origin, "/exchange/profile", alice, { display_name: "Alice A.", link_label_1: "Site", link_url_1: "http://example.org" })).status, 400);
  assert.equal((await post(app.origin, "/exchange/profile", alice, { display_name: "Alice A.", affiliation: "Cohen Lab",
    link_label_1: "Google Scholar", link_url_1: "https://scholar.google.com/citations?user=abc" })).status, 303);
  const response = await upload(app.origin, "/exchange/publish", alice, "archive", archive());
  const page = await (await get(app.origin, `/exchange/versions/${versionOf(response)}`, alice)).text();
  assert.match(page, /Alice A\.[\s\S]*Cohen Lab[\s\S]*href="https:\/\/scholar\.google\.com\/citations\?user=abc" rel="noopener noreferrer nofollow"/);
});

test("administrators admit and refuse people who signed in, by identity, and every page links back to the website", async (t) => {
  const app = await boot(t);
  const signedOut = await (await get(app.origin, "/")).text();
  assert.match(signedOut, /href="https:\/\/www\.luminosmicroscopy\.com\/"/, "signed-out pages link back to the website");
  const admin = await login(app.origin, "admin", "admin@lab.example"), alice = await login(app.origin, "alice", "alice@lab.example");
  const carol = await login(app.origin, "carol", "carol@gmail.example", "urn:social:provider");
  let page = await get(app.origin, "/exchange", carol);
  assert.equal(page.status, 403);
  assert.match(await page.text(), /waiting for the lab&#39;s exchange administrator/);
  assert.equal((await get(app.origin, "/exchange/members", alice)).status, 403, "members cannot manage access");
  let members = await (await get(app.origin, "/exchange/members", admin)).text();
  assert.match(members, /Members \(1\)/, "the administrator's menu counts waiting requests");
  assert.match(members, /href="https:\/\/www\.luminosmicroscopy\.com\/"/);
  assert.match(members, /Waiting for access[\s\S]*Carol[\s\S]*carol@gmail\.example[\s\S]*urn:social:provider[\s\S]*Members you admitted/);
  const id = /\/exchange\/members\/(acc_[a-f0-9]{32})\/grant/.exec(members)[1];
  assert.equal((await post(app.origin, `/exchange/members/${id}/grant`, alice, {})).status, 403, "only administrators grant");
  assert.equal((await post(app.origin, `/exchange/members/${id}/grant`, admin, {}, null)).status, 403, "the Origin check applies");
  assert.equal((await post(app.origin, `/exchange/members/${id}/grant`, admin, {})).status, 303);
  assert.equal((await get(app.origin, "/exchange", carol)).status, 200, "a granted identity is a member whatever its provider");
  assert.equal((await post(app.origin, `/exchange/members/${id}/remove`, admin, {})).status, 303);
  page = await get(app.origin, "/exchange", carol);
  assert.equal(page.status, 403);
  assert.match(await page.text(), /has not given this identity access/);
  members = await (await get(app.origin, "/exchange/members", admin)).text();
  assert.match(members, /Rejected or removed[\s\S]*carol@gmail\.example/, "visiting again does not reopen a decision");
  assert.doesNotMatch(members, /Members \(\d\)/);
  assert.equal((await post(app.origin, `/exchange/members/${id}/remove`, admin, {})).status, 409);
  assert.equal((await post(app.origin, `/exchange/members/${id}/grant`, admin, {})).status, 303);
  assert.equal((await get(app.origin, "/exchange", carol)).status, 200);
  const other = await login(app.origin, "carol", "carol@gmail.example", "urn:social:provider");
  assert.equal((await get(app.origin, "/exchange", other)).status, 200, "a new sign-in of the same identity keeps access");
});

test("people who signed in before the exchange recorded requests appear as waiting", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "luminos-access-"));
  const database = join(dir, "approvals.sqlite");
  // The first service records Dave's sign-in and nothing else; the second,
  // started on the same database, finds it.
  const first = await boot(t, { APPROVAL_DATABASE: database, APPROVAL_EXCHANGE_DIR: join(dir, "exchange") });
  await login(first.origin, "dave", "dave@lab.example");
  const second = await boot(t, { APPROVAL_DATABASE: database, APPROVAL_EXCHANGE_DIR: join(dir, "exchange") });
  // Registered last so it runs after both services have closed the database.
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const admin = await login(second.origin, "admin", "admin@lab.example");
  assert.match(await (await get(second.origin, "/exchange/members", admin)).text(), /Waiting for access[\s\S]*dave@lab\.example/);
});

test("the ZIP writer and reader round-trip and the reader refuses ZIP64", () => {
  const data = writeZip([{ name: "a/b.txt", data: Buffer.from("hello") }, { name: "c.json", data: Buffer.alloc(5000, 0x41) }]);
  const entries = readZip(data);
  assert.deepEqual(entries.map((e) => [e.name, e.method, e.size]), [["a/b.txt", 0, 5], ["c.json", 8, 5000]]);
  const end = data.length - 22, zip64 = Buffer.concat([data.subarray(0, end), Buffer.alloc(20), data.subarray(end)]);
  zip64.writeUInt32LE(0x07064b50, end);
  assert.throws(() => readZip(zip64), /ZIP64/);
});
