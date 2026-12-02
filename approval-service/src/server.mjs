import http from "node:http";
import { createReadStream, readFileSync } from "node:fs";
import * as oidc from "openid-client";
import { hash, same } from "./canonical.mjs";
import { Exchange } from "./exchange.mjs";
import * as exchangeViews from "./exchangeViews.mjs";
import { RateLimiter, clientAddress } from "./limits.mjs";
import { LIMITS as PACKAGE_LIMITS } from "./packages.mjs";
import { Refusal, Store } from "./store.mjs";
import * as views from "./views.mjs";

const SESSION_COOKIE = "__Host-luminos";
const AUTH_COOKIE = "__Host-luminos-auth";
const LIMIT = 256 * 1024;
// Per client address; pairing, decisions, uploads and downloads also per
// signed-in user. rigFailure counts only failed rig credential checks.
// createApp's options.limits overrides these.
export const DEFAULT_LIMITS = {
  login: { limit: 10, windowMs: 60_000 },
  pair: { limit: 10, windowMs: 60_000 },
  decision: { limit: 30, windowMs: 60_000 },
  rigFailure: { limit: 20, windowMs: 60_000 },
  upload: { limit: 30, windowMs: 60 * 60_000 },
  download: { limit: 60, windowMs: 60_000 },
};
const CLEANUP_INTERVAL_MS = 10 * 60_000;
const css = readFileSync(new URL("../public/style.css", import.meta.url));
const isApi = (path) => path.startsWith("/api/") || path.startsWith("/__test/");
const isExchange = (path) => path === "/exchange" || path.startsWith("/exchange/");
const proposalPage = /^\/proposals\/(apr_[a-f0-9]{32})$/;
const exchangePage = /^\/exchange(?:\/[A-Za-z0-9_.\/-]{1,150})?$/;
const signInReturn = (path) => path === "/history" || proposalPage.test(path) || exchangePage.test(path) ? path : "/";
const versionRoute = /^\/exchange\/versions\/(pkv_[a-f0-9]{32})(?:\/(edit|preview|download|submit|review|withdraw|delete))?$/;
const packageRoute = /^\/exchange\/packages\/([a-z][a-z0-9-]{2,59})$/;
const memberRoute = /^\/exchange\/members\/(acc_[a-f0-9]{32})\/(grant|reject|remove)$/;

function cookies(header) {
  const result = Object.create(null);
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const key = part.slice(0, i).trim(), value = part.slice(i + 1).trim();
    if (Object.hasOwn(result, key)) return Object.create(null);
    result[key] = value;
  }
  return result;
}
function cookie(name, value, secure, maxAge) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}
async function read(req, limit) {
  if (Number(req.headers["content-length"]) > limit) throw new Refusal(413, "Request is too large.");
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Refusal(413, "Request is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
// File uploads to the exchange. Values are strings or Files (FormData).
async function multipart(req, limit) {
  const type = String(req.headers["content-type"] || "");
  if (!/^multipart\/form-data;\s*boundary=/i.test(type)) throw new Refusal(415, "Unsupported content type.");
  const data = await read(req, limit);
  try { return await new Response(data, { headers: { "content-type": type } }).formData(); }
  catch { throw new Refusal(400, "The upload could not be read."); }
}
async function uploadedFile(form, name) {
  const values = form.getAll(name);
  if (values.length !== 1 || typeof values[0] === "string" || !values[0].size) throw new Refusal(400, "Choose one file to upload.");
  return Buffer.from(await values[0].arrayBuffer());
}
async function body(req) {
  const text = (await read(req, LIMIT)).toString("utf8");
  const type = String(req.headers["content-type"] || "").split(";")[0];
  if (type === "application/json") {
    let value;
    try { value = JSON.parse(text || "{}"); } catch { throw new Refusal(400, "Invalid JSON."); }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Refusal(400, "An object is required.");
    return value;
  }
  if (type === "application/x-www-form-urlencoded") {
    const params = new URLSearchParams(text), result = Object.create(null);
    for (const [key, value] of params) {
      if (Object.hasOwn(result, key)) throw new Refusal(400, "Duplicate field.");
      result[key] = value;
    }
    return result;
  }
  throw new Refusal(415, "Unsupported content type.");
}
function headers(res, config) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  // Not "no-referrer": browsers then send "Origin: null" with every form POST,
  // even a same-origin one, and the Origin check below refuses them all.
  // "same-origin" sends the real Origin to the portal and no Referer elsewhere.
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (!config.test) res.setHeader("Strict-Transport-Security", "max-age=31536000");
}
function send(res, status, data, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type });
  res.end(type.startsWith("application/json") ? JSON.stringify(data) : data);
}
function redirect(res, target) { res.writeHead(303, { Location: target }); res.end(); }

// options: store, oidcFetch, maxAuthTransactions, limits ({ login: { limit, windowMs, maxKeys } ...}),
// cleanupIntervalMs (how often expired rows are removed while the server listens).
export function createApp(config, options = {}) {
  const store = options.store || new Store(config.database, undefined, { maxAuthTransactions: options.maxAuthTransactions });
  const exchange = config.exchange?.enabled ? new Exchange(store, config.exchange) : null;
  const rigHashes = Object.fromEntries(Object.entries(config.rigs).map(([rig, value]) => [rig, hash(value)]));
  const secure = !config.test;
  const sessionCookieName = secure ? SESSION_COOKIE : "luminos-test-session";
  const limits = Object.fromEntries(Object.entries(DEFAULT_LIMITS).map(([name, value]) => [name, new RateLimiter({ ...value, ...options.limits?.[name] })]));
  const throttle = (limiter, ...keys) => {
    for (const key of keys) {
      const wait = limiter.take(key);
      if (wait) throw new Refusal(429, `Too many requests. Try again in ${wait} seconds.`, wait);
    }
  };
  const userKey = (who) => "user " + who.issuer + " " + who.subject;
  const sweep = () => {
    try { store.cleanup(); } catch (error) { console.error("Approval service cleanup failed:", error?.name || "Error"); }
  };
  let oidcConfiguration;
  const oidcConfig = () => {
    if (!oidcConfiguration) {
      oidcConfiguration = oidc.discovery(new URL(config.issuer), config.clientId, config.clientSecret, undefined,
        {
          execute: [oidc.enableNonRepudiationChecks],
          timeout: 15,
          ...(options.oidcFetch ? { [oidc.customFetch]: options.oidcFetch } : {}),
        }).catch((error) => {
          oidcConfiguration = undefined;
          throw error;
        });
    }
    return oidcConfiguration;
  };
  const html = (res, content, status = 200) => send(res, status, content, "text/html; charset=utf-8");
  const stream = (res, path, head) => {
    res.writeHead(200, head);
    createReadStream(path).on("error", () => res.destroy()).pipe(res);
  };
  // The lab exchange. Every route needs a signed-in member; forms use the same
  // Origin and CSRF checks as the approval forms.
  const exchangeRoute = async (req, res, { path, method, who, address, target }) => {
    if (!exchange) return html(res, exchangeViews.disabledPage(who), 404);
    const access = exchange.access(who);
    if (!access.member) return html(res, exchangeViews.notMemberPage(who, access.status), 403);
    const version = versionRoute.exec(path), pkg = packageRoute.exec(path);
    if (method === "GET") {
      if (path === "/exchange") return html(res, exchangeViews.catalog(who, exchange.catalog(who)));
      if (path === "/exchange/publish") return html(res, exchangeViews.publishPage(who));
      if (path === "/exchange/mine") return html(res, exchangeViews.minePage(who, exchange.mine(who)));
      if (path === "/exchange/review") return html(res, exchangeViews.reviewPage(who, exchange.queue(who)));
      if (path === "/exchange/profile") return html(res, exchangeViews.profilePage(who, exchange.profile(who), target.searchParams.get("saved") === "1"));
      if (path === "/exchange/members") {
        return html(res, exchangeViews.membersPage(who, exchange.accessList(who), { admins: [...exchange.admins], members: [...exchange.members] }));
      }
      if (pkg) return html(res, exchangeViews.packagePage(who, exchange.package(who, pkg[1])));
      if (version && !version[2]) {
        const v = exchange.version(who, version[1]);
        return html(res, exchangeViews.packagePage(who, exchange.package(who, v.package_id, v.public_id)));
      }
      if (version?.[2] === "edit") {
        const v = exchange.manage(who, version[1]);
        if (v.status !== "draft" && v.status !== "rejected") return redirect(res, "/exchange/versions/" + v.public_id);
        return html(res, exchangeViews.editPage(who, v, target.searchParams.get("saved") === "1"));
      }
      if (version?.[2] === "download") {
        throttle(limits.download, address, userKey(who));
        const file = exchange.download(who, version[1]);
        return stream(res, file.path, { "Content-Type": "application/zip", "Content-Length": String(file.size),
          "Content-Disposition": `attachment; filename="${file.filename}"` });
      }
      if (version?.[2] === "preview") {
        const image = exchange.preview(who, version[1]);
        return stream(res, image.path, { "Content-Type": image.type, "Content-Disposition": "inline" });
      }
      throw new Refusal(404, "Not found.");
    }
    if (method !== "POST") throw new Refusal(404, "Not found.");
    if (req.headers.origin !== config.base) throw new Refusal(403, "Invalid request origin.");
    const upload = path === "/exchange/publish" || version?.[2] === "preview";
    if (upload) throttle(limits.upload, address, userKey(who));
    const data = upload
      ? await multipart(req, (path === "/exchange/publish" ? PACKAGE_LIMITS.archiveBytes : PACKAGE_LIMITS.previewBytes) + 64 * 1024)
      : await body(req);
    if (!same(req.headers["x-csrf-token"] || (upload ? data.get("csrf") : data.csrf), who.csrf)) throw new Refusal(403, "Invalid request token.");
    if (path === "/exchange/publish") {
      const added = exchange.upload(who, await uploadedFile(data, "archive"));
      return redirect(res, `/exchange/versions/${added.public_id}/edit`);
    }
    if (path === "/exchange/profile") {
      exchange.saveProfile(who, data);
      return redirect(res, "/exchange/profile?saved=1");
    }
    const member = memberRoute.exec(path);
    if (member) {
      exchange.decideAccess(who, member[1], member[2]);
      return redirect(res, "/exchange/members");
    }
    if (!version || !version[2]) throw new Refusal(404, "Not found.");
    const id = version[1], page = "/exchange/versions/" + id;
    switch (version[2]) {
      case "preview": exchange.setPreview(who, id, await uploadedFile(data, "preview")); return redirect(res, page);
      case "edit":
        exchange.edit(who, id, data);
        if (data.action === "submit") exchange.submit(who, id);
        return redirect(res, data.action === "submit" ? page : page + "/edit?saved=1");
      case "submit": exchange.submit(who, id); return redirect(res, page);
      case "review": exchange.review(who, id, data.decision, data.sha256, data.note); return redirect(res, "/exchange/review");
      case "withdraw": exchange.withdraw(who, id); return redirect(res, page);
      case "delete": exchange.deleteDraft(who, id); return redirect(res, "/exchange/mine");
      default: throw new Refusal(404, "Not found.");
    }
  };
  const handle = async (req, res) => {
    headers(res, config);
    if (typeof req.url !== "string" || !req.url.startsWith("/") || req.url.startsWith("//")) {
      return send(res, 400, { ok: false, error: "Invalid request target." });
    }
    let target;
    try { target = new URL(req.url, config.base); } catch { /* malformed path */ }
    if (target?.origin !== config.base) return send(res, 400, { ok: false, error: "Invalid request target." });
    const path = target.pathname;
    const method = req.method || "GET";
    const address = "address " + clientAddress(req, config.trustProxy);
    let who = null;
    try {
      if (String(req.headers.host || "").toLowerCase() !== new URL(config.base).host.toLowerCase()) {
        throw new Refusal(400, "Invalid host.");
      }
      const jar = cookies(req.headers.cookie);
      who = store.webSession(jar[sessionCookieName]);
      if (who && exchange) {
        const access = exchange.access(who);
        if (!access.member) exchange.noteRequest(who);
        who.exchange = { ...access, pending: access.admin ? exchange.pendingCount() : 0, requests: access.admin ? exchange.requestCount() : 0 };
      }

      if (method === "GET" && path === "/style.css") return send(res, 200, css, "text/css; charset=utf-8");
      if (method === "GET" && path === "/auth/login") {
        if (config.test) throw new Refusal(404, "Not found.");
        throttle(limits.login, address);
        const provider = await oidcConfig();
        const tx = store.createAuthTransaction(signInReturn(target.searchParams.get("return_to")));
        const challenge = await oidc.calculatePKCECodeChallenge(tx.verifier);
        const url = oidc.buildAuthorizationUrl(provider, {
          redirect_uri: config.base + "/auth/callback", scope: "openid profile email org.cilogon.userinfo",
          code_challenge: challenge, code_challenge_method: "S256", state: tx.state, nonce: tx.nonce,
        });
        res.setHeader("Set-Cookie", cookie(AUTH_COOKIE, tx.token, secure, 600));
        return redirect(res, url.href);
      }
      if (method === "GET" && path === "/auth/callback") {
        if (config.test) throw new Refusal(404, "Not found.");
        const tx = store.takeAuthTransaction(jar[AUTH_COOKIE]);
        res.setHeader("Set-Cookie", cookie(AUTH_COOKIE, "", secure, 0));
        if (!tx) throw new Refusal(400, "The sign-in attempt has expired or was already used.");
        if (!same(target.searchParams.get("state"), tx.state)) throw new Refusal(400, "Invalid sign-in state.");
        const provider = await oidcConfig();
        let tokens;
        try {
          tokens = await oidc.authorizationCodeGrant(provider, target, {
            pkceCodeVerifier: tx.verifier, expectedState: tx.state, expectedNonce: tx.nonce, idTokenExpected: true,
          });
        } catch {
          throw new Refusal(401, "CILogon sign-in could not be verified. Start a new sign-in.");
        }
        const claims = tokens.claims();
        if (!claims || claims.iss !== config.issuer || typeof claims.sub !== "string" || !claims.sub ||
            typeof claims.exp !== "number" || claims.exp * 1000 <= Date.now()) {
          throw new Refusal(401, "The identity response was invalid or expired.");
        }
        // CILogon names the institution that vouched for the user (idp); the
        // exchange trusts an email only from configured providers. If the ID
        // token omits it, the userinfo endpoint may have it.
        const text = (value) => typeof value === "string" && value ? value : null;
        let email = text(claims.email), idp = text(claims.idp), idpName = text(claims.idp_name);
        if (!email || !idp) {
          try {
            const info = await oidc.fetchUserInfo(provider, tokens.access_token, claims.sub);
            email ??= text(info.email); idp ??= text(info.idp); idpName ??= text(info.idp_name);
          } catch { /* Signed in without them; the exchange then treats the user as a non-member. */ }
        }
        const session = store.makeWebSession({ issuer: claims.iss, subject: claims.sub, name: claims.name || "Signed-in user",
          email, idp, idp_name: idpName }, Math.min(claims.exp * 1000, Date.now() + 8 * 60 * 60_000));
        store.deleteWebSession(jar[sessionCookieName]);
        res.setHeader("Set-Cookie", [cookie(AUTH_COOKIE, "", secure, 0), cookie(sessionCookieName, session.token, secure, 8 * 3600)]);
        return redirect(res, signInReturn(tx.return_to));
      }
      if (config.test && method === "POST" && path === "/__test/login") {
        if (!same(req.headers["x-luminos-test-key"], config.testKey)) throw new Refusal(403, "Forbidden.");
        const input = await body(req);
        if (typeof input.subject !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(input.subject)) throw new Refusal(400, "Invalid test identity.");
        if (input.email !== undefined && (typeof input.email !== "string" || !/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(input.email))) throw new Refusal(400, "Invalid test identity.");
        for (const key of ["idp", "idp_name"]) {
          if (input[key] !== undefined && (typeof input[key] !== "string" || input[key].length > 500)) throw new Refusal(400, "Invalid test identity.");
        }
        const session = store.makeWebSession({ issuer: "urn:luminos:test", subject: input.subject, name: typeof input.name === "string" && input.name ? input.name : input.subject, email: input.email,
          idp: input.idp, idp_name: input.idp_name }, Date.now() + 3600_000);
        res.setHeader("Set-Cookie", cookie(sessionCookieName, session.token, secure, 3600));
        return send(res, 200, { ok: true, csrf: session.csrf });
      }

      if (path.startsWith("/api/rig/")) {
        const rig = String(req.headers["x-luminos-rig"] || "");
        const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(String(req.headers.authorization || ""));
        const expected = rigHashes[rig];
        if (!match || !expected || !same(hash(match[1]), expected)) {
          // Only failures count, and a valid credential is never throttled, so
          // others behind the same address cannot lock a rig out.
          const wait = limits.rigFailure.take(address);
          throw wait ? new Refusal(429, "Too many failed rig authentications. Try again later.", wait) : new Refusal(401, "Rig authentication failed.");
        }
        const parts = path.split("/").filter(Boolean).slice(2);
        if (method === "POST" && parts[0] === "pairings" && !parts[1]) return send(res, 201, { ok: true, ...store.createPairing(rig, await body(req)) });
        if (method === "GET" && parts[0] === "sessions" && parts[1] && !parts[2]) return send(res, 200, { ok: true, session: store.rigSession(rig, parts[1]) });
        if (method === "POST" && parts[0] === "sessions" && parts[1] && parts[2] === "close" && !parts[3]) {
          return send(res, 200, { ok: true, ...store.closeRigSession(rig, parts[1]) });
        }
        if (method === "POST" && parts[0] === "proposals" && !parts[1]) return send(res, 201, { ok: true, ...store.submit(rig, await body(req)) });
        if (method === "GET" && parts[0] === "decisions" && !parts[1]) {
          return send(res, 200, { ok: true, decisions: store.decisions(rig, target.searchParams.get("session_id")) });
        }
        if (method === "POST" && parts[0] === "decisions" && parts[1] && parts[2] === "ack" && !parts[3]) {
          const data = await body(req);
          return send(res, 200, { ok: true, ...store.ack(rig, parts[1], data.digest, data.outcome, data.reason) });
        }
        if (method === "POST" && parts[0] === "proposals" && parts[1] && parts[2] === "authorize" && !parts[3]) {
          const data = await body(req);
          return send(res, 200, { ok: true, ...store.authorize(rig, data.session_id, parts[1], data.digest) });
        }
        if (method === "POST" && parts[0] === "proposals" && parts[1] && parts[2] === "outcome" && !parts[3]) {
          const data = await body(req);
          return send(res, 200, { ok: true, ...store.outcome(rig, parts[1], data.digest, data.state, data.outcome) });
        }
        if (method === "POST" && parts[0] === "proposals" && parts[1] && parts[2] === "withdraw" && !parts[3]) {
          const data = await body(req);
          return send(res, 200, { ok: true, ...store.withdraw(rig, data.session_id, parts[1], data.digest, { reason: data.reason, rigStatus: data.rig_status }) });
        }
        throw new Refusal(404, "Not found.");
      }

      if (!who) {
        if (isApi(path)) throw new Refusal(401, "Sign in first.");
        if (method === "GET" && path === "/") return send(res, 200, views.login(), "text/html; charset=utf-8");
        if (method === "GET" && signInReturn(path) !== "/") return send(res, 200, views.login(path), "text/html; charset=utf-8");
        throw new Refusal(401, "Sign in first.");
      }
      if (isExchange(path)) return await exchangeRoute(req, res, { path, method, who, address, target });
      if (method === "GET" && path === "/api/me") return send(res, 200, { ok: true, name: who.name, csrf: who.csrf, expires: who.expires });
      if (method === "GET" && path === "/api/sessions") return send(res, 200, { ok: true, sessions: store.listSessions(who) });
      if (method === "GET" && path === "/api/proposals") return send(res, 200, { ok: true, proposals: store.listProposals(who) });
      const apiProposal = /^\/api\/proposals\/(apr_[a-f0-9]{32})$/.exec(path);
      if (method === "GET" && apiProposal) return send(res, 200, { ok: true, proposal: store.userProposal(who, apiProposal[1]) });
      if (method === "GET" && path === "/") return send(res, 200, views.dashboard(who, store.listSessions(who), store.listProposals(who)), "text/html; charset=utf-8");
      if (method === "GET" && path === "/history") return send(res, 200, views.history(who, store.listProposals(who)), "text/html; charset=utf-8");
      const pageProposal = proposalPage.exec(path);
      if (method === "GET" && pageProposal) return send(res, 200, views.proposal(who, store.userProposal(who, pageProposal[1])), "text/html; charset=utf-8");

      if (method === "POST") {
        if (req.headers.origin !== config.base) throw new Refusal(403, "Invalid request origin.");
        const data = await body(req);
        const submittedCsrf = req.headers["x-csrf-token"] || data.csrf;
        if (!same(submittedCsrf, who.csrf)) throw new Refusal(403, "Invalid request token.");
        if (path === "/auth/logout") {
          store.deleteWebSession(jar[sessionCookieName]);
          res.setHeader("Set-Cookie", cookie(sessionCookieName, "", secure, 0));
          return redirect(res, "/");
        }
        if (path === "/pair" || path === "/api/pair") {
          throttle(limits.pair, address, userKey(who));
          const paired = store.pair(who, String(data.code || "").trim());
          return path.startsWith("/api/") ? send(res, 200, { ok: true, session: paired }) : redirect(res, "/");
        }
        const close = /^\/(?:api\/)?sessions\/([A-Za-z0-9_-]+)\/close$/.exec(path);
        if (close) {
          const result = store.closeSession(who, close[1]);
          return path.startsWith("/api/") ? send(res, 200, { ok: true, ...result }) : redirect(res, "/");
        }
        const decision = /^\/(?:api\/)?proposals\/(apr_[a-f0-9]{32})\/decision$/.exec(path);
        if (decision) {
          throttle(limits.decision, address, userKey(who));
          const result = store.decide(who, decision[1], data.decision, data.digest);
          return path.startsWith("/api/") ? send(res, 200, { ok: true, ...result }) : redirect(res, "/proposals/" + decision[1]);
        }
      }
      throw new Refusal(404, "Not found.");
    } catch (error) {
      const status = error instanceof Refusal ? error.status : 500;
      const message = error instanceof Refusal ? error.message : "The request could not be completed.";
      if (!(error instanceof Refusal)) console.error("Approval service error:", error?.name || "Error");
      if (res.headersSent) return res.destroy();
      if (error instanceof Refusal && error.retryAfter) res.setHeader("Retry-After", String(error.retryAfter));
      return isApi(path) ? send(res, status, { ok: false, error: message })
        : send(res, status, views.errorPage(status, message, who, isExchange(path) && who ? "exchange" : "approvals"), "text/html; charset=utf-8");
    }
  };
  const server = http.createServer((req, res) => { void handle(req, res); });
  // Expired rows go at startup and then periodically while the server listens.
  sweep();
  let timer = null;
  server.on("listening", () => {
    if (timer) return;
    timer = setInterval(sweep, options.cleanupIntervalMs ?? CLEANUP_INTERVAL_MS);
    timer.unref();
  });
  server.on("close", () => { clearInterval(timer); timer = null; });
  return { server, store };
}
