import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

// A small ZIP reader and writer for Luminos packages (PACKAGE_FORMAT.md). The
// reader works from the central directory of an archive held in memory and
// refuses what packages never need: ZIP64, multiple disks, encryption, methods
// other than stored (0) and deflate (8), and names that are not printable ASCII.
const EOCD = 0x06054b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50, ZIP64_LOCATOR = 0x07064b50;

export class ZipError extends Error {}
const fail = (message) => { throw new ZipError(message); };

export function readZip(buffer, { maxEntries = 3000 } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) fail("The file is not a ZIP archive.");
  let end = -1;
  for (let i = buffer.length - 22, floor = Math.max(0, buffer.length - 22 - 0xffff); i >= floor; i--) {
    if (buffer.readUInt32LE(i) === EOCD && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { end = i; break; }
  }
  if (end < 0) fail("The file is not a ZIP archive.");
  if (end >= 20 && buffer.readUInt32LE(end - 20) === ZIP64_LOCATOR) fail("ZIP64 archives are not accepted.");
  const count = buffer.readUInt16LE(end + 10), size = buffer.readUInt32LE(end + 12), offset = buffer.readUInt32LE(end + 16);
  if (buffer.readUInt16LE(end + 4) !== 0 || buffer.readUInt16LE(end + 6) !== 0 || buffer.readUInt16LE(end + 8) !== count) {
    fail("Multi-part archives are not accepted.");
  }
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) fail("ZIP64 archives are not accepted.");
  if (count > maxEntries) fail(`The archive has more than ${maxEntries} entries.`);
  if (offset + size > end) fail("The archive's directory is damaged.");
  const entries = [];
  for (let p = offset, n = 0; n < count; n++) {
    if (p + 46 > offset + size || buffer.readUInt32LE(p) !== CENTRAL) fail("The archive's directory is damaged.");
    const flags = buffer.readUInt16LE(p + 8), method = buffer.readUInt16LE(p + 10), crc = buffer.readUInt32LE(p + 16);
    const compressedSize = buffer.readUInt32LE(p + 20), uncompressedSize = buffer.readUInt32LE(p + 24);
    const nameEnd = p + 46 + buffer.readUInt16LE(p + 28), local = buffer.readUInt32LE(p + 42);
    if (nameEnd > offset + size) fail("The archive's directory is damaged.");
    if (flags & 0x41) fail("Encrypted archives are not accepted.");
    if (method !== 0 && method !== 8) fail("Only stored and deflated entries are accepted.");
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || local === 0xffffffff) fail("ZIP64 archives are not accepted.");
    const raw = buffer.subarray(p + 46, nameEnd);
    if (!raw.length || raw.some((b) => b < 0x20 || b > 0x7e)) fail("Entry names must be printable ASCII.");
    if (local + 30 > offset || buffer.readUInt32LE(local) !== LOCAL) fail("The archive is damaged.");
    const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    if (dataStart + compressedSize > offset) fail("The archive is damaged.");
    entries.push({ name: raw.toString("latin1"), method, crc, compressedSize, size: uncompressedSize, dataStart });
    p = nameEnd + buffer.readUInt16LE(p + 30) + buffer.readUInt16LE(p + 32);
  }
  return entries;
}

// Decompresses one entry, never beyond its declared size, and checks its CRC.
export function readEntry(buffer, entry) {
  const data = buffer.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
  let out;
  if (entry.method === 0) out = Buffer.from(data);
  else {
    try { out = inflateRawSync(data, { maxOutputLength: Math.max(entry.size, 1) }); }
    catch { fail(`${entry.name} could not be decompressed.`); }
  }
  if (out.length !== entry.size || crc32(out) !== entry.crc) fail(`${entry.name} is damaged.`);
  return out;
}

// Deflated entries (stored when that is smaller), UTF-8 names and one fixed
// timestamp, so the same files always give the same archive bytes.
export function writeZip(files, date = new Date(Date.UTC(2020, 0, 1))) {
  if (files.length >= 0xffff) throw new ZipError("Too many files for one archive.");
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  const day = ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = Buffer.from(name, "utf8"), deflated = deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length, body = stored ? data : deflated, crc = crc32(data);
    const header = (size, signature) => {
      const b = Buffer.alloc(size);
      b.writeUInt32LE(signature, 0);
      return b;
    };
    const local = header(30, LOCAL);
    local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(time, 10); local.writeUInt16LE(day, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = header(46, CENTRAL);
    central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt16LE(time, 12); central.writeUInt16LE(day, 14); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
