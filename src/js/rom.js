// Reads system, title and game code from a GBA or NDS ROM header.
const text = (rom, start, len) =>
  String.fromCharCode(...rom.subarray(start, start + len)).replace(/[^\x20-\x7e]/g, "").trim();

export function detectSystem(rom, fileName = "") {
  const ext = fileName.toLowerCase().split(".").pop();
  if (ext === "gba") return "gba";
  if (ext === "nds") return "nds";
  if (rom.length > 0xbd && rom[0xb2] === 0x96) return "gba"; // GBA header fixed value
  if (rom.length > 0x200 && rom[0x15c] === 0x56 && rom[0x15d] === 0xcf) return "nds"; // NDS logo CRC
  return null;
}

export function romInfo(rom, system) {
  return system === "gba"
    ? { headerTitle: text(rom, 0xa0, 12), gameCode: text(rom, 0xac, 4) }
    : { headerTitle: text(rom, 0x00, 12), gameCode: text(rom, 0x0c, 4) };
}

// "Pokemon_Unbound_v2.1.bps" -> "Pokemon Unbound v2.1"
export const titleFromFile = name =>
  name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
