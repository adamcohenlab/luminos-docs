import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { readConfig } from "../src/config.mjs";

const example = parseEnv(readFileSync(new URL("../.env.example", import.meta.url), "utf8"));
// Real-looking values (random, fixed so the test is deterministic).
const real = {
  APPROVAL_BASE_URL: "https://approvals.luminosmicroscopy.com", APPROVAL_DATABASE: ":memory:",
  CILOGON_CLIENT_ID: "cilogon:/client_id/b9698852ca06c5f84b7809febe4dce54",
  CILOGON_CLIENT_SECRET: "We2x7wRWDIZahaSOp70bOhR1ndUnKkjPNvupq9ONTao",
  APPROVAL_RIG_CREDENTIALS: JSON.stringify({ rig_bench_001: "FyKdRfyOrGHq5jwymsatMfjHRLOBjTPyEYhq6w1YC7U",
    rig_bench_002: "dtMtbApLO2BYC4SPvxGY7Dzpy_R3AX5l7QLf2kpYjsM" }),
};
const refused = (env, name, value) => assert.throws(() => readConfig(env), (error) => {
  assert.ok(error.message.includes(name), error.message);
  assert.ok(!error.message.includes(value), "the error must not repeat the value");
  return true;
});

test("the registration template requires the CILogon client secret", () => {
  refused(example, "CILOGON_CLIENT_SECRET", example.CILOGON_CLIENT_SECRET);
  assert.throws(() => readConfig({ ...example, CILOGON_CLIENT_SECRET: "" }), /CILOGON_CLIENT_SECRET is required/);
});

test("the approved registration can start sign-in with no rig credentials", () => {
  const config = readConfig({ ...example, CILOGON_CLIENT_SECRET: real.CILOGON_CLIENT_SECRET });
  assert.equal(config.clientId, "cilogon:oa4mp,2012:/client_id/22e0627957f66ca273f101fdd68e6bc5");
  assert.equal(config.base, "https://approvals.luminosmicroscopy.com");
  assert.equal(config.test, false);
  assert.deepEqual(config.rigs, {});
});

test("obvious placeholder shapes are refused", () => {
  const shapes = ["change-me", "CHANGEME", "Change_Me", "please-replace", "example-secret", "PLACEHOLDER", "your-client-secret",
    "abcXXXXdef", "s".repeat(43), "-".repeat(50)];
  for (const value of shapes) refused({ ...real, CILOGON_CLIENT_SECRET: value }, "CILOGON_CLIENT_SECRET", value);
  for (const value of ["change-me-change-me-change-me-change-me-change-me", "A".repeat(43), "your-rig-credential-goes-here-in-base64url-form"]) {
    refused({ ...real, APPROVAL_RIG_CREDENTIALS: JSON.stringify({ rig_bench_001: value }) }, "APPROVAL_RIG_CREDENTIALS", value);
  }
  const key = "x".repeat(40);
  refused({ NODE_ENV: "test", APPROVAL_AUTH_MODE: "test", APPROVAL_TEST_AUTH: "loopback-tests-only", APPROVAL_TEST_KEY: key,
    APPROVAL_BASE_URL: "http://127.0.0.1:3015" }, "APPROVAL_TEST_KEY", key);
});

test("real-looking random values load", () => {
  const config = readConfig(real);
  assert.equal(config.clientSecret, real.CILOGON_CLIENT_SECRET);
  assert.deepEqual(Object.keys(config.rigs), ["rig_bench_001", "rig_bench_002"]);
  assert.equal(config.trustProxy, 0);
});

test("APPROVAL_TRUST_PROXY takes a small whole number of hops", () => {
  assert.equal(readConfig({ ...real, APPROVAL_TRUST_PROXY: "1" }).trustProxy, 1);
  assert.equal(readConfig({ ...real, APPROVAL_TRUST_PROXY: example.APPROVAL_TRUST_PROXY }).trustProxy, Number(example.APPROVAL_TRUST_PROXY));
  for (const value of ["-1", "1.5", "two", "11"]) assert.throws(() => readConfig({ ...real, APPROVAL_TRUST_PROXY: value }), /APPROVAL_TRUST_PROXY/);
});
