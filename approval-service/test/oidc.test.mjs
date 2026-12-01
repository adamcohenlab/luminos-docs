import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { createApp } from "../src/server.mjs";
import { readConfig } from "../src/config.mjs";

// GET through the loopback listener with the public Host header.
const getVia = (local, host) => (route, cookie) => new Promise((resolve, reject) => {
  const request = http.get(local + route, { headers: { host, ...(cookie ? { cookie } : {}) } }, (res) => {
    const chunks = [];
    res.on("data", (chunk) => chunks.push(chunk));
    res.once("end", () => {
      const headers = new Headers();
      for (let i = 0; i < res.rawHeaders.length; i += 2) headers.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
      resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers }));
    });
    res.once("error", reject);
  });
  request.once("error", reject);
});

test("the production OIDC callback verifies the signed identity and PKCE", async (t) => {
  const issuer = "https://cilogon.org";
  const clientId = "test-confidential-client";
  const base = "https://approvals.luminosmicroscopy.com";
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const { privateKey: wrongKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" };
  const encode = (data) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const flow = new Map();
  const config = readConfig({
    CILOGON_CLIENT_ID: clientId, CILOGON_CLIENT_SECRET: "test-client-secret",
    APPROVAL_BASE_URL: base, APPROVAL_DATABASE: ":memory:",
  });
  const app = createApp(config, {
    oidcFetch: async (url, options) => {
      switch (new URL(url).pathname) {
        case "/.well-known/openid-configuration":
          return Response.json({
            issuer, authorization_endpoint: issuer + "/authorize", token_endpoint: issuer + "/token",
            jwks_uri: issuer + "/certs", userinfo_endpoint: issuer + "/userinfo", code_challenge_methods_supported: ["S256"],
            id_token_signing_alg_values_supported: ["RS256"], token_endpoint_auth_methods_supported: ["client_secret_post"],
          });
        case "/certs":
          return Response.json({ keys: [jwk] });
        // CILogon's userinfo answer when the ID token lacks the email or provider.
        case "/userinfo":
          assert.equal(new Headers(options.headers).get("authorization"), "Bearer test-access-token");
          return Response.json({ sub: "stable-subject", email: "researcher@university.edu", idp: "https://idp.university.edu/userinfo", idp_name: "University" });
        case "/token": {
          const body = new URLSearchParams(options.body);
          const code = body.get("code");
          const entry = flow.get(code);
          assert.equal(body.get("redirect_uri"), base + "/auth/callback");
          assert.equal(createHash("sha256").update(body.get("code_verifier")).digest("base64url"), entry.challenge);
          const now = Math.floor(Date.now() / 1000);
          const claims = {
            iss: code === "wrong-issuer" ? "https://unrelated.example" : issuer,
            sub: "stable-subject", name: "Test researcher",
            // "valid" carries the email and identity provider in the ID token; the others only through userinfo.
            ...(code === "valid" ? { email: "researcher@university.edu", idp: "https://idp.university.edu/token", idp_name: "University" } : {}),
            aud: code === "wrong-audience" ? "wrong-client" : clientId,
            nonce: code === "wrong-nonce" ? "wrong-nonce" : entry.nonce,
            iat: now - 120, exp: code === "expired" ? now - 60 : now + 120,
          };
          const message = encode({ alg: "RS256", kid: "test-key", typ: "JWT" }) + "." + encode(claims);
          const signature = sign("RSA-SHA256", Buffer.from(message), code === "wrong-signature" ? wrongKey : privateKey);
          return Response.json({ token_type: "Bearer", access_token: "test-access-token", id_token: message + "." + signature.toString("base64url") });
        }
        default: throw new Error("Unexpected request from the OIDC client.");
      }
    },
  });
  app.server.listen(0, "127.0.0.1");
  await once(app.server, "listening");
  const local = "http://127.0.0.1:" + app.server.address().port;
  t.after(async () => { await new Promise((r) => app.server.close(r)); app.store.close(); });
  const get = getVia(local, new URL(base).host);
  const proposalLink = "/proposals/apr_" + "a".repeat(32);
  const signedOutPage = await get(proposalLink);
  assert.equal(signedOutPage.status, 200);
  const returnLink = "/auth/login?return_to=" + encodeURIComponent(proposalLink);
  assert.match(await signedOutPage.text(), new RegExp(returnLink.replace("?", "\\?")));
  for (const code of ["wrong-signature", "wrong-issuer", "wrong-audience", "wrong-nonce", "expired", "valid", "valid-unsafe-return"]) {
    const valid = code.startsWith("valid");
    const login = await get(code === "valid" ? returnLink :
      code === "valid-unsafe-return" ? "/auth/login?return_to=%2F%2Funrelated.example" : "/auth/login");
    assert.equal(login.status, 303);
    const location = new URL(login.headers.get("location"));
    const query = location.searchParams;
    assert.equal(query.get("code_challenge_method"), "S256");
    assert.equal(query.get("scope"), "openid profile email org.cilogon.userinfo");
    flow.set(code, { nonce: query.get("nonce"), challenge: query.get("code_challenge") });
    const transaction = login.headers.get("set-cookie").split(";")[0];
    const callback = "/auth/callback?" + new URLSearchParams({ code, state: query.get("state") });
    const result = await get(callback, transaction);
    assert.equal(result.status, valid ? 303 : 401, code);
    const cookie = result.headers.getSetCookie().find((value) => value.startsWith("__Host-luminos="));
    if (valid) {
      assert.equal(result.headers.get("location"), code === "valid" ? proposalLink : "/");
      assert.match(cookie, /HttpOnly; SameSite=Lax; .*Secure/);
      const me = await (await get("/api/me", cookie.split(";")[0])).json();
      assert.equal(me.name, "Test researcher");
      const session = app.store.webSession(cookie.split(";")[0].split("=")[1]);
      assert.equal(session.subject, "stable-subject");
      assert.equal(session.email, "researcher@university.edu");
      assert.equal(session.idp, code === "valid" ? "https://idp.university.edu/token" : "https://idp.university.edu/userinfo");
      assert.equal(session.idp_name, "University");
    } else {
      assert.equal(cookie, undefined, "A refused token must not create a session.");
    }
    assert.equal((await get(callback, transaction)).status, 400);
  }
});

test("sign-in starts are rate limited per address and capped while in progress", async (t) => {
  const issuer = "https://cilogon.org", base = "https://approvals.luminosmicroscopy.com";
  const config = readConfig({ CILOGON_CLIENT_ID: "test-confidential-client", CILOGON_CLIENT_SECRET: "test-client-secret",
    APPROVAL_BASE_URL: base, APPROVAL_DATABASE: ":memory:" });
  const app = createApp(config, {
    maxAuthTransactions: 3, limits: { login: { limit: 5 } },
    oidcFetch: async (url) => {
      if (new URL(url).pathname !== "/.well-known/openid-configuration") throw new Error("Unexpected request from the OIDC client.");
      return Response.json({ issuer, authorization_endpoint: issuer + "/authorize", token_endpoint: issuer + "/token",
        jwks_uri: issuer + "/certs", code_challenge_methods_supported: ["S256"] });
    },
  });
  app.server.listen(0, "127.0.0.1");
  await once(app.server, "listening");
  t.after(async () => { await new Promise((r) => app.server.close(r)); app.store.close(); });
  const get = getVia("http://127.0.0.1:" + app.server.address().port, new URL(base).host);
  const rows = () => app.store.db.prepare("SELECT count(*) AS n FROM auth_transactions").get().n;
  for (let i = 0; i < 3; i++) assert.equal((await get("/auth/login")).status, 303);
  for (let i = 0; i < 2; i++) {
    const full = await get("/auth/login");
    assert.equal(full.status, 503, "the cap refuses instead of inserting");
    assert.ok(Number(full.headers.get("retry-after")) >= 1);
  }
  assert.equal(rows(), 3);
  const limited = await get("/auth/login");
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);
  assert.equal(rows(), 3);
});
