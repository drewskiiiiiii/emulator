// ROM patchers for IPS, UPS and BPS. Each takes Uint8Arrays and returns
// { rom: Uint8Array, warning?: string }. Malformed patches throw.

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

export function crc32(bytes, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = 0; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const hex = n => n.toString(16).toUpperCase().padStart(8, "0");
const magic = (p, s) => s.split("").every((ch, i) => p[i] === ch.charCodeAt(0));
const u32le = (p, o) => (p[o] | (p[o + 1] << 8) | (p[o + 2] << 16) | (p[o + 3] << 24)) >>> 0;

export function detectPatchType(patch) {
  if (magic(patch, "PATCH")) return "ips";
  if (magic(patch, "UPS1")) return "ups";
  if (magic(patch, "BPS1")) return "bps";
  return null;
}

export function applyPatch(rom, patch) {
  const type = detectPatchType(patch);
  if (type === "ips") return applyIPS(rom, patch);
  if (type === "ups") return applyUPS(rom, patch);
  if (type === "bps") return applyBPS(rom, patch);
  throw new Error("Unrecognized patch file. Expected an IPS, UPS or BPS patch.");
}

export function applyIPS(rom, patch) {
  // First pass finds the output size, since records may write past the end of the ROM.
  let size = rom.length, pos = 5, truncate = -1;
  const records = [];
  for (;;) {
    if (pos + 3 > patch.length) throw new Error("IPS patch is truncated.");
    if (magic(patch.subarray(pos), "EOF")) {
      pos += 3;
      if (pos + 3 <= patch.length) truncate = (patch[pos] << 16) | (patch[pos + 1] << 8) | patch[pos + 2];
      break;
    }
    const offset = (patch[pos] << 16) | (patch[pos + 1] << 8) | patch[pos + 2];
    let len = (patch[pos + 3] << 8) | patch[pos + 4];
    pos += 5;
    if (len === 0) {
      len = (patch[pos] << 8) | patch[pos + 1];
      records.push({ offset, len, rle: patch[pos + 2] });
      pos += 3;
    } else {
      if (pos + len > patch.length) throw new Error("IPS patch is truncated.");
      records.push({ offset, len, data: pos });
      pos += len;
    }
    size = Math.max(size, offset + len);
  }
  const out = new Uint8Array(truncate >= 0 ? truncate : size);
  out.set(truncate >= 0 ? rom.subarray(0, truncate) : rom);
  for (const r of records) {
    if (r.rle !== undefined) out.fill(r.rle, r.offset, Math.min(r.offset + r.len, out.length));
    else out.set(patch.subarray(r.data, r.data + Math.min(r.len, out.length - r.offset)), r.offset);
  }
  return { rom: out };
}

function reader(patch, start) {
  let pos = start;
  return {
    get pos() { return pos; },
    byte() { if (pos >= patch.length) throw new Error("Patch is truncated."); return patch[pos++]; },
    // Variable-length number shared by UPS and BPS. Uses arithmetic, not bit ops, to stay exact past 2^31.
    num() {
      let value = 0, shift = 1;
      for (;;) {
        const x = this.byte();
        value += (x & 0x7f) * shift;
        if (x & 0x80) return value;
        shift *= 128;
        value += shift;
      }
    },
  };
}

function checkFooter(rom, patch, kind) {
  const end = patch.length - 12;
  if (end < 4) throw new Error(`${kind} patch is truncated.`);
  if (crc32(patch, patch.length - 4) !== u32le(patch, end + 8)) throw new Error(`${kind} patch is corrupted (checksum mismatch).`);
  return { sourceCrc: u32le(patch, end), targetCrc: u32le(patch, end + 4), actual: crc32(rom) };
}

// Base ROMs most Pokémon romhacks target, by CRC32.
const KNOWN_BASES = {
  0xdd88761c: "Pokémon FireRed (USA) v1.0, often labelled \"1636 (Squirrels)\"",
  0x84ee4776: "Pokémon FireRed (USA) v1.1",
  0xd69c96cc: "Pokémon LeafGreen (USA) v1.0",
  0x1f1c08fb: "Pokémon Emerald (USA)",
  0xf0815ee7: "Pokémon Ruby (USA) v1.0",
};

function crcWarning(expected, actual, target) {
  if (actual === target) return "This ROM already has this patch applied. Add it without the patch.";
  const want = KNOWN_BASES[expected] ? `a clean ${KNOWN_BASES[expected]}` : `a ROM with CRC32 ${hex(expected)}`;
  return `This patch needs ${want}, but your ROM's CRC32 is ${hex(actual)}, so it's a different version or already modified. The patched game will probably not work.`;
}

export function applyUPS(rom, patch) {
  const { sourceCrc, targetCrc, actual } = checkFooter(rom, patch, "UPS");
  const r = reader(patch, 4);
  const inSize = r.num(), outSize = r.num();
  const out = new Uint8Array(outSize);
  out.set(rom.subarray(0, outSize));
  let ptr = 0;
  while (r.pos < patch.length - 12) {
    ptr += r.num();
    for (;;) {
      const x = r.byte();
      if (ptr < outSize) out[ptr] ^= x;
      ptr++;
      if (x === 0) break;
    }
  }
  const result = { rom: out };
  if (actual !== sourceCrc || rom.length !== inSize) result.warning = crcWarning(sourceCrc, actual, targetCrc);
  else if (crc32(out) !== targetCrc) result.warning = "The patched ROM's checksum doesn't match what the patch expects. The game may not work.";
  return result;
}

export function applyBPS(rom, patch) {
  const { sourceCrc, targetCrc, actual } = checkFooter(rom, patch, "BPS");
  const r = reader(patch, 4);
  const srcSize = r.num(), outSize = r.num(), metaSize = r.num();
  for (let i = 0; i < metaSize; i++) r.byte();
  const out = new Uint8Array(outSize);
  let outPos = 0, srcRel = 0, outRel = 0;
  const end = patch.length - 12;
  while (r.pos < end) {
    const data = r.num();
    const cmd = data % 4, len = Math.floor(data / 4) + 1;
    if (outPos + len > outSize) throw new Error("BPS patch writes past the end of the ROM.");
    if (cmd === 0) { // SourceRead
      for (let i = 0; i < len; i++, outPos++) out[outPos] = rom[outPos] ?? 0;
    } else if (cmd === 1) { // TargetRead
      for (let i = 0; i < len; i++) out[outPos++] = r.byte();
    } else {
      const d = r.num();
      const delta = (d % 2 ? -1 : 1) * Math.floor(d / 2);
      if (cmd === 2) { // SourceCopy
        srcRel += delta;
        for (let i = 0; i < len; i++) out[outPos++] = rom[srcRel++] ?? 0;
      } else { // TargetCopy: byte by byte, since source and destination may overlap
        outRel += delta;
        for (let i = 0; i < len; i++) out[outPos++] = out[outRel++];
      }
    }
  }
  const result = { rom: out };
  if (actual !== sourceCrc || rom.length !== srcSize) result.warning = crcWarning(sourceCrc, actual, targetCrc);
  else if (crc32(out) !== targetCrc) result.warning = "The patched ROM's checksum doesn't match what the patch expects. The game may not work.";
  return result;
}

// Romhacks usually ship their patch inside a .zip. Returns the first .ips/.ups/.bps in it.
export async function patchFromZip(zip) {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = zip.length - 22;
  while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("That .zip file is damaged.");
  let pos = dv.getUint32(eocd + 16, true);
  for (let n = dv.getUint16(eocd + 10, true); n > 0; n--) {
    const method = dv.getUint16(pos + 10, true), size = dv.getUint32(pos + 20, true);
    const nameLen = dv.getUint16(pos + 28, true), local = dv.getUint32(pos + 42, true);
    const name = new TextDecoder().decode(zip.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + dv.getUint16(pos + 30, true) + dv.getUint16(pos + 32, true);
    if (!/\.(ips|ups|bps)$/i.test(name)) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const data = zip.subarray(start, start + size);
    if (method === 0) return { name, patch: data.slice() };
    if (method !== 8) throw new Error(`${name} in the .zip uses an unsupported compression method.`);
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return { name, patch: new Uint8Array(await new Response(stream).arrayBuffer()) };
  }
  throw new Error("No .ips, .ups or .bps patch found in that .zip.");
}
