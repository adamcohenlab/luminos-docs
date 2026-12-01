import { randomBytes } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { networkInterfaces } from "node:os";

export async function startPhonePreview(invite, portal) {
  const address = new URL(invite);
  const localIPv4 = Object.values(networkInterfaces()).flat().some((entry) =>
    entry.family === "IPv4" && entry.address === address.hostname && !entry.internal);
  const privateIPv4 = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/u.test(address.hostname);
  if (address.protocol !== "http:" || !localIPv4 || !privateIPv4 || !address.port ||
      address.search || address.hash || address.username || address.password ||
      !/^\/try\/[A-Za-z0-9_-]{22,}$/u.test(address.pathname)) {
    throw new Error("The phone invite must use this computer's private Wi-Fi address and a demo invite path.");
  }
  const inviteCookie = "luminos-phone-preview=" + randomBytes(24).toString("base64url");
  const views = /^\/(?:|history|style\.css|proposals\/apr_[a-f0-9]{32})$/u;
  const forms = /^\/(?:pair|auth\/logout|sessions\/[A-Za-z0-9_-]+\/close|proposals\/apr_[a-f0-9]{32}\/decision)$/u;
  const reply = (res, status, message) => {
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end(message);
  };
  const server = http.createServer((req, res) => {
    if (req.headers.host !== address.host) return reply(res, 400, "Use the phone preview address.");
    const cookies = (req.headers.cookie ?? "").split(";").map((cookie) => cookie.trim());
    const openInvite = req.method === "GET" && req.url === address.pathname;
    const page = req.method === "GET" && views.test(req.url);
    const form = req.method === "POST" && forms.test(req.url);
    if (!openInvite && (!cookies.includes(inviteCookie) || !(page || form))) {
      return reply(res, 404, "Open the phone demo invite to sign in.");
    }
    const headers = { Host: portal.host };
    const loginCookie = cookies.find((cookie) => cookie.startsWith("luminos-test-session="));
    if (loginCookie && !openInvite) headers.Cookie = loginCookie;
    if (form) {
      if (req.headers.origin !== address.origin || !req.headers["content-type"]) {
        return reply(res, 403, "Submit this form from the approval preview.");
      }
      headers.Origin = portal.origin;
      headers["Content-Type"] = req.headers["content-type"];
      if (req.headers["content-length"]) headers["Content-Length"] = req.headers["content-length"];
    }
    const upstream = http.request(portal, {
      method: req.method, path: openInvite ? "/local-preview" : req.url, headers,
    }, (response) => {
      for (const header of ["cache-control", "content-security-policy", "content-type", "location",
        "referrer-policy", "x-content-type-options", "x-frame-options"]) {
        if (response.headers[header]) res.setHeader(header, response.headers[header]);
      }
      const setCookies = response.headers["set-cookie"] ?? [];
      if (openInvite && response.statusCode === 303 && setCookies.length) {
        setCookies.push(inviteCookie + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600");
      }
      if (setCookies.length) res.setHeader("Set-Cookie", setCookies);
      res.statusCode = response.statusCode;
      response.pipe(res);
    });
    upstream.setTimeout(8000, () => upstream.destroy());
    upstream.on("error", () => {
      if (res.headersSent) res.destroy();
      else reply(res, 502, "The Tutorial approval portal is unavailable.");
    });
    req.pipe(upstream);
  });
  server.listen(Number(address.port), address.hostname);
  await once(server, "listening");
  return server;
}
