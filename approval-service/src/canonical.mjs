import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// JSON only: sorted object keys, original array order, no non-finite numbers.
// The rig uses the same algorithm and verifies the digest again before use.
export function canonical(value, depth = 0) {
  if (depth > 40) throw new Error("JSON is too deeply nested");
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map((v) => canonical(v, depth + 1)).join(",") + "]";
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return "{" + Object.keys(value).sort().map((k) => JSON.stringify(k) + ":" + canonical(value[k], depth + 1)).join(",") + "}";
  }
  throw new Error("Value is not plain JSON");
}

export const digest = (value) => createHash("sha256").update(canonical(value), "utf8").digest("hex");
export const hash = (value) => createHash("sha256").update(value, "utf8").digest("hex");
export const secret = () => randomBytes(32).toString("base64url");
export function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
