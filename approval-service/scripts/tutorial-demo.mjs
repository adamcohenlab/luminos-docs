import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { secret } from "../src/canonical.mjs";
import { readConfig } from "../src/config.mjs";
import { createApp } from "../src/server.mjs";
import { startPhonePreview } from "./tutorial-phone-preview.mjs";

const repository = path.resolve(process.env.LUMINOS_PRIVATE_REPO ||
  fileURLToPath(new URL("../../../luminos-private/", import.meta.url)));
const tutorial = JSON.parse(readFileSync(path.join(repository, "src", "Applications", "Tutorial", "Tutorial_3.json"), "utf8"));
const tutorialDevices = ["Camera_Emulator", "Emulator_DMD", "Processing_Handler"];
if (tutorial.devices.length !== tutorialDevices.length || tutorialDevices.some((type) =>
  !tutorial.devices.some((device) => device.deviceType === type && !device.stands_in_for_hardware))) {
  throw new Error("The demo requires Tutorial 3 with its emulator camera, emulated DMD, and processing tab.");
}

const origin = new URL("http://127.0.0.1:3015");
const rig = "rig_tutorial_demo";
const rigKey = secret();
const localKey = secret();
const config = readConfig({
  NODE_ENV: "test",
  APPROVAL_AUTH_MODE: "test",
  APPROVAL_TEST_AUTH: "loopback-tests-only",
  APPROVAL_TEST_KEY: secret(),
  APPROVAL_HOST: origin.hostname,
  APPROVAL_BASE_URL: origin.origin,
  APPROVAL_PORT: origin.port,
  APPROVAL_DATABASE: ":memory:",
  APPROVAL_RIG_CREDENTIALS: JSON.stringify({ [rig]: rigKey }),
});

const { server, store } = createApp(config);
const [portalRequest] = server.listeners("request");
server.off("request", portalRequest);
server.on("request", (req, res) => {
  if (req.method !== "GET" || req.url !== "/local-preview" || req.headers.host !== origin.host) {
    return portalRequest(req, res);
  }
  // The phone preview forwards this path from its private invite. Reopening
  // that invite signs into the same demo account so it can still see its rig.
  void fetch(new URL("/__test/login", origin), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Luminos-Test-Key": config.testKey },
    body: JSON.stringify({ subject: "tutorial-demo-operator", name: "Tutorial demo operator" }),
  }).then(async (login) => {
    const cookie = login.headers.get("set-cookie");
    await login.text();
    if (!login.ok || !cookie) throw new Error("The local operator could not sign in.");
    res.writeHead(303, { Location: "/", "Set-Cookie": cookie, "Cache-Control": "no-store" });
    res.end();
  }).catch(() => {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("The Tutorial approval demo could not sign you in.");
  });
});

server.listen(config.port, config.host);
await once(server, "listening");
server.once("close", () => store.close());
console.log("Tutorial approval portal running at " + origin.origin + "/local-preview");

const phoneInvite = process.env.LUMINOS_TUTORIAL_PHONE_URL;
const phone = phoneInvite ? await startPhonePreview(phoneInvite, origin).catch((error) => {
  server.close();
  throw error;
}) : undefined;
if (phone) console.log("Phone preview is using the saved QR address.");
const close = () => {
  phone?.close();
  server.close();
};

const data = mkdtempSync(path.join(tmpdir(), "luminos-tutorial-approval-"));
const start = "if exist('Tutorial_App','class') ~= 8, startup; end; " +
  "tutorial = Tutorial_App(Tutorial=3); " +
  "camera = tutorial.getDevice('Camera_Emulator', 'name', 'Simulated_Cam'); " +
  "assert(camera.check_Cpp_instance(), 'The Tutorial 3 camera could not start.'); " +
  "if ~camera.Has_Stream_Control(), camera.restartCamera(); end; " +
  "assistant_service_js(tutorial, 'start');";
const matlab = spawn(process.env.MATLAB_EXE || "matlab", [
  ...(process.platform === "win32" ? ["-wait"] : []),
  "-nosplash", "-sd", repository, "-logfile", path.join(data, "matlab.log"), "-r", start,
], {
  cwd: repository,
  stdio: "ignore",
  env: {
    ...process.env,
    LUMINOS_ASSISTANT_ROLE: "acquisition",
    LUMINOS_RELAY_URL: "http://127.0.0.1:3009",
    LUMINOS_AGENTD_PORT: "3013",
    LUMINOS_AGENTD_DATA: data,
    LUMINOS_APPROVAL_MODE: "emulator",
    LUMINOS_APPROVAL_ON_REQUEST_ONLY: "1",
    LUMINOS_APPROVAL_URL: origin.origin,
    LUMINOS_APPROVAL_RIG_ID: rig,
    LUMINOS_APPROVAL_RIG_KEY: rigKey,
    LUMINOS_APPROVAL_LOCAL_KEY: localKey,
    LUMINOS_APPROVAL_RIG_NAME: "Tutorial 3",
  },
});
matlab.once("error", (error) => {
  console.error("MATLAB could not start:", error.code ?? error.name);
  process.exitCode = 1;
  close();
});
matlab.once("exit", (code) => {
  if (code) process.exitCode = code;
  close();
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, close);
console.log("MATLAB startup log: " + path.join(data, "matlab.log"));
