import { isIP } from "node:net";

// A token bucket per key: `limit` requests at once, refilled evenly over
// `windowMs`. Keys live in a Map kept in least-recently-used order and capped
// at `maxKeys`, so a flood of new addresses cannot grow it without bound; an
// evicted key simply starts again with a full bucket.
export class RateLimiter {
  constructor({ limit, windowMs, maxKeys = 10_000, now = () => Date.now() }) {
    if (!(limit >= 1) || !(windowMs > 0) || !(maxKeys >= 1)) throw new Error("Invalid rate limit.");
    Object.assign(this, { limit, windowMs, maxKeys, now, keys: new Map() });
  }
  get size() { return this.keys.size; }
  tokens(key, now) {
    const entry = this.keys.get(key);
    return entry ? Math.min(this.limit, entry.tokens + (now - entry.at) * this.limit / this.windowMs) : this.limit;
  }
  // Spends one token. Answers 0 when allowed, else the seconds until a token is free.
  take(key) {
    const now = this.now(), tokens = this.tokens(key, now);
    if (tokens < 1) return Math.max(1, Math.ceil((1 - tokens) * this.windowMs / this.limit / 1000));
    this.keys.delete(key);
    while (this.keys.size >= this.maxKeys) this.keys.delete(this.keys.keys().next().value);
    this.keys.set(key, { tokens: tokens - 1, at: now });
    return 0;
  }
}

// The address a request is limited by. Without trusted proxies it is the
// socket's peer and X-Forwarded-For is ignored. With n trusted hops it is the
// n-th X-Forwarded-For entry from the right (each proxy appends the address it
// received the request from), or the leftmost entry when there are fewer.
export function clientAddress(req, trustedHops = 0) {
  let address = req.socket?.remoteAddress || "";
  if (trustedHops > 0) {
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",").map((part) => part.trim()).filter(Boolean);
    const hops = [address, ...forwarded.reverse()];
    address = hops[Math.min(trustedHops, hops.length - 1)];
  }
  return addressKey(address);
}

// IPv4-mapped IPv6 counts as IPv4. Other IPv6 addresses count by their /64,
// which a single host usually holds whole.
export function addressKey(address) {
  const text = String(address || "unknown").slice(0, 100);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(text);
  if (mapped) return mapped[1];
  const bare = text.split("%")[0];
  if (isIP(bare) !== 6) return text;
  const [head, tail] = bare.split("::");
  const left = head ? head.split(":") : [], right = tail ? tail.split(":") : [];
  const rightCount = right.length + (right.at(-1)?.includes(".") ? 1 : 0);
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - rightCount).fill("0"), ...right];
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":") + "::/64";
}
