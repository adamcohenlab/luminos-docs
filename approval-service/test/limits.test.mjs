import { test } from "node:test";
import assert from "node:assert/strict";
import { RateLimiter, addressKey, clientAddress } from "../src/limits.mjs";

test("a token bucket allows its limit, then answers the wait until a token returns", () => {
  let now = 0;
  const limiter = new RateLimiter({ limit: 2, windowMs: 60_000, now: () => now });
  assert.equal(limiter.take("a"), 0);
  assert.equal(limiter.take("a"), 0);
  assert.equal(limiter.take("a"), 30);
  assert.equal(limiter.take("b"), 0, "keys are independent");
  now += 30_000;
  assert.equal(limiter.take("a"), 0);
  assert.equal(limiter.take("a"), 30);
});

test("the limiter keeps at most maxKeys keys, dropping the least recently used", () => {
  let now = 0;
  const limiter = new RateLimiter({ limit: 1, windowMs: 60_000, maxKeys: 3, now: () => now });
  for (let i = 0; i < 1000; i++) limiter.take("address " + i);
  assert.equal(limiter.size, 3);
  assert.ok(limiter.take("address 999") > 0, "recent keys keep their state");
  assert.equal(limiter.take("address 0"), 0, "an evicted key starts again with a full bucket");
  assert.equal(limiter.size, 3);
});

test("the client address ignores X-Forwarded-For unless proxies are trusted", () => {
  const req = (forwarded) => ({ socket: { remoteAddress: "::ffff:10.0.0.2" }, headers: forwarded ? { "x-forwarded-for": forwarded } : {} });
  assert.equal(clientAddress(req("203.0.113.9"), 0), "10.0.0.2");
  assert.equal(clientAddress(req("198.51.100.1, 203.0.113.9"), 1), "203.0.113.9");
  assert.equal(clientAddress(req("198.51.100.1, 203.0.113.9"), 2), "198.51.100.1");
  assert.equal(clientAddress(req("203.0.113.9"), 3), "203.0.113.9", "fewer entries than hops: the leftmost");
  assert.equal(clientAddress(req(""), 1), "10.0.0.2", "no header: the socket peer");
});

test("IPv6 clients count by /64", () => {
  assert.equal(addressKey("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
  assert.equal(addressKey("2001:DB8:1:2::9"), "2001:db8:1:2::/64");
  assert.equal(addressKey("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(addressKey("::1"), "0:0:0:0::/64");
  assert.equal(addressKey("fe80::1%eth0"), "fe80:0:0:0::/64");
  assert.equal(addressKey("127.0.0.1"), "127.0.0.1");
});
