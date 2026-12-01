// Reject placeholders from current and earlier deployment templates.
const EXAMPLE_VALUES = new Set([
  "replace-with-client-id",
  "replace-with-client-secret",
  "replace-with-at-least-43-random-base64url-characters",
]);
const PLACEHOLDER = /change[-_]?me|replace|example|placeholder|your-|xxxx/i;
// Names the variable and never repeats its value.
function refusePlaceholder(name, value) {
  if (typeof value !== "string" || !value) return;
  if (EXAMPLE_VALUES.has(value) || PLACEHOLDER.test(value) || /^(.)\1*$/su.test(value)) {
    throw new Error(name + " holds a placeholder value. Set the real value.");
  }
}

export function readConfig(env = process.env) {
  const host = env.APPROVAL_HOST || "127.0.0.1";
  const port = Number(env.APPROVAL_PORT || 3015);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid APPROVAL_PORT.");
  const trustProxy = Number(env.APPROVAL_TRUST_PROXY || 0);
  if (!Number.isInteger(trustProxy) || trustProxy < 0 || trustProxy > 10) throw new Error("APPROVAL_TRUST_PROXY must be a whole number of proxy hops from 0 to 10.");
  const mode = env.APPROVAL_AUTH_MODE || "oidc";
  const base = new URL(env.APPROVAL_BASE_URL || "https://approvals.luminosmicroscopy.com");
  if (base.pathname !== "/" || base.search || base.hash || base.username || base.password) throw new Error("APPROVAL_BASE_URL must be an origin.");
  const test = mode === "test";
  if (test) {
    if (env.NODE_ENV !== "test" || env.APPROVAL_TEST_AUTH !== "loopback-tests-only" ||
        host !== "127.0.0.1" || base.protocol !== "http:" || base.hostname !== "127.0.0.1" ||
        (env.APPROVAL_TEST_KEY || "").length < 32) {
      throw new Error("Test authentication requires explicit test-only loopback configuration.");
    }
    refusePlaceholder("APPROVAL_TEST_KEY", env.APPROVAL_TEST_KEY);
  } else if (mode !== "oidc" || base.protocol !== "https:") {
    throw new Error("Production authentication requires OIDC and an HTTPS origin.");
  }
  if (!test && !env.CILOGON_CLIENT_ID) throw new Error("CILOGON_CLIENT_ID is required.");
  if (!test && !env.CILOGON_CLIENT_SECRET) throw new Error("CILOGON_CLIENT_SECRET is required.");
  refusePlaceholder("CILOGON_CLIENT_ID", env.CILOGON_CLIENT_ID);
  refusePlaceholder("CILOGON_CLIENT_SECRET", env.CILOGON_CLIENT_SECRET);
  let rigs;
  try { rigs = JSON.parse(env.APPROVAL_RIG_CREDENTIALS || "{}"); }
  catch { throw new Error("APPROVAL_RIG_CREDENTIALS must be a JSON object."); }
  if (!rigs || Array.isArray(rigs) || typeof rigs !== "object") throw new Error("Invalid rig credentials.");
  for (const [rig, credential] of Object.entries(rigs)) {
    if (!/^[A-Za-z0-9_-]{8,120}$/.test(rig)) throw new Error("Each rig needs a unique, high-entropy base64url credential.");
    refusePlaceholder("APPROVAL_RIG_CREDENTIALS (rig " + rig + ")", credential);
    if (typeof credential !== "string" || !/^[A-Za-z0-9_-]{43,}$/.test(credential)) {
      throw new Error("Each rig needs a unique, high-entropy base64url credential.");
    }
  }
  if (new Set(Object.values(rigs)).size !== Object.keys(rigs).length) throw new Error("Rig credentials must be unique.");
  return {
    host, port, base: base.origin, test, trustProxy,
    testKey: test ? env.APPROVAL_TEST_KEY : "",
    database: env.APPROVAL_DATABASE || "./data/approvals.sqlite",
    issuer: "https://cilogon.org",
    clientId: env.CILOGON_CLIENT_ID || "",
    clientSecret: env.CILOGON_CLIENT_SECRET || "",
    rigs,
  };
}
