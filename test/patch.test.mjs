import assert from "node:assert/strict";
import test from "node:test";
import { applyPatch, crc32, detectPatchType } from "../src/js/patch.js";

const bytes = (...a) => Uint8Array.from(a.flat());
const ascii = s => [...s].map(c => c.charCodeAt(0));
function num(n) { // UPS/BPS variable-length encoding
  const out = [];
  for (;;) {
    const x = n % 128; n = Math.floor(n / 128);
    if (n === 0) { out.push(0x80 | x); return out; }
    out.push(x); n--;
  }
}
const u32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];
function withFooter(body, src, dst) {
  const p = bytes(body, u32(crc32(src)), u32(crc32(dst)));
  return bytes([...p], u32(crc32(p)));
}

test("crc32 matches the standard check value", () => {
  assert.equal(crc32(bytes(ascii("123456789"))), 0xcbf43926);
});

test("IPS: plain record, RLE record, growth past end", () => {
  const rom = bytes(0, 1, 2, 3, 4);
  const patch = bytes(ascii("PATCH"), [0, 0, 1], [0, 2], [9, 9], [0, 0, 6], [0, 0], [0, 3], 7, ascii("EOF"));
  assert.equal(detectPatchType(patch), "ips");
  assert.deepEqual(applyPatch(rom, patch).rom, bytes(0, 9, 9, 3, 4, 0, 7, 7, 7));
});

test("IPS: truncation extension", () => {
  const patch = bytes(ascii("PATCH"), ascii("EOF"), [0, 0, 2]);
  assert.deepEqual(applyPatch(bytes(1, 2, 3, 4), patch).rom, bytes(1, 2));
});

test("UPS: xor records, size change, CRC checks", () => {
  const src = bytes(10, 20, 30, 40);
  const dst = bytes(10, 21, 30, 40, 0, 5);
  // record 1: skip 1, xor 20^21; record 2: skip 2 (to offset 5), xor 5
  const body = bytes(ascii("UPS1"), num(4), num(6), num(1), [20 ^ 21, 0], num(2), [5, 0]);
  const patch = withFooter([...body], src, dst);
  const res = applyPatch(src, patch);
  assert.deepEqual(res.rom, dst);
  assert.equal(res.warning, undefined);
  assert.match(applyPatch(bytes(1, 2, 3, 4), patch).warning, /needs a ROM with CRC32/);
});

test("BPS: all four commands", () => {
  const src = bytes(ascii("ABCDEFGH"));
  const dst = bytes(ascii("ABCDxyEFGHyEFG"));
  const cmd = (c, len) => num(((len - 1) << 2) | c);
  const body = bytes(ascii("BPS1"), num(8), num(14), num(0),
    cmd(0, 4),              // SourceRead "ABCD"
    cmd(1, 2), ascii("xy"), // TargetRead "xy"
    cmd(2, 4), num(4 << 1), // SourceCopy from source +4: "EFGH"
    cmd(3, 4), num(5 << 1), // TargetCopy from target 5: "yEFG"
  );
  const res = applyPatch(src, withFooter([...body], src, dst));
  assert.deepEqual(res.rom, dst);
  assert.equal(res.warning, undefined);
});

test("BPS: overlapping TargetCopy repeats bytes", () => {
  const src = bytes(ascii("AB"));
  const dst = bytes(ascii("ABABAB"));
  const cmd = (c, len) => num(((len - 1) << 2) | c);
  const body = bytes(ascii("BPS1"), num(2), num(6), num(0), cmd(0, 2), cmd(3, 4), num(0));
  const res = applyPatch(src, withFooter([...body], src, dst));
  assert.deepEqual(res.rom, dst);
  assert.equal(res.warning, undefined);
});

test("rejects corrupted and unknown patches", () => {
  const src = bytes(1, 2);
  const body = bytes(ascii("BPS1"), num(2), num(2), num(0), num(((2 - 1) << 2) | 0));
  const patch = withFooter([...body], src, src);
  patch[5] ^= 1;
  assert.throws(() => applyPatch(src, patch), /corrupted/);
  assert.throws(() => applyPatch(src, bytes(ascii("NOPE"))), /Unrecognized/);
});

test("patchFromZip finds and inflates the patch", async () => {
  const { deflateRawSync } = await import("node:zlib");
  const { patchFromZip } = await import("../src/js/patch.js");
  const enc = s => new TextEncoder().encode(s);
  const entries = [["readme.txt", enc("hi"), 0], ["Hack.ups", enc("UPS1 payload payload payload"), 8]];
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, raw, method] of entries) {
    const data = method ? deflateRawSync(raw) : raw, n = enc(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(method, 8);
    h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(method, 10);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(h, n, data); centrals.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  const res = await patchFromZip(new Uint8Array(Buffer.concat([...locals, cd, end])));
  assert.equal(res.name, "Hack.ups");
  assert.equal(new TextDecoder().decode(res.patch), "UPS1 payload payload payload");
});
