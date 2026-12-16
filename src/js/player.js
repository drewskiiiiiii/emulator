import * as db from "./db.js";
import { $, download, esc, icon, pickFile, readBytes, registerServiceWorker, safeName, timeAgo, toast } from "./ui.js";

registerServiceWorker();

const SLOT_COUNT = 8;
const FF_SPEEDS = [1, 2, 4];
const id = new URLSearchParams(location.search).get("id");
const game = id && await db.getGame(id);
if (!game) { location.replace("./"); throw new Error("Game not found"); }
// Read before the emulator starts so the save can be written before the first frame.
const initialSave = await db.getSave(id);

let emu;           // window.EJS_emulator once ready
let started = false;
let activeSlot = Number(localStorage.getItem(`slot:${id}`)) || 1;
let ffIndex = 0;

document.title = `${game.title} · Romhack Arcade`;
$("#title").textContent = game.title;
$("#back").innerHTML = icon("back");
$("#slots-btn").innerHTML = `${icon("slots")}<span class="label">States</span>`;
$("#panel-close").innerHTML = icon("close");
$("#save-export").innerHTML = `${icon("download")}<span>Export .sav</span>`;
$("#save-import").innerHTML = `${icon("upload")}<span>Import .sav</span>`;
renderFF();
db.updateGame(id, { lastPlayed: Date.now() });

// --- EmulatorJS setup -------------------------------------------------------
Object.assign(window, {
  EJS_player: "#game",
  EJS_core: game.system === "gba" ? "mgba" : "melonds",
  EJS_gameUrl: URL.createObjectURL(new Blob([game.rom])),
  // Unique per game so EmulatorJS's own save folder never mixes games. The extension helps the core identify the ROM.
  EJS_gameName: `${id}.${game.system}`,
  EJS_pathtodata: "emulatorjs/data/",
  EJS_startOnLoaded: true,
  EJS_disableDatabases: true, // ROM lives in our DB and cores are cached by the service worker
  EJS_language: "en-US",
  EJS_disableAutoLang: false, // (sic) EmulatorJS skips fetching a translation only when this is false
  EJS_color: "#ef4b3f",
  EJS_backgroundColor: "#000000",
  EJS_defaultOptions: { "save-save-interval": "30" },
  EJS_Buttons: { netplay: false, cacheManager: false, saveSavFiles: false, loadSavFiles: false, exitEmulation: false },
  EJS_ready() {
    emu = window.EJS_emulator;
    emu.on("saveSaveFiles", data => { if (data?.length) db.putSave(id, data); });
    // Route the emulator's own save/load state buttons and hotkeys to our slots.
    emu.on("saveState", () => saveSlot(activeSlot));
    emu.on("loadState", () => loadSlot(activeSlot));
    emu.on("start", onStart);
  },
});

const loader = document.createElement("script");
loader.src = "emulatorjs/data/loader.js";
document.body.append(loader);

function onStart() {
  started = true;
  // Our copy of the in-game save wins: it's what import writes to.
  if (initialSave) writeSaveToEmulator(initialSave.data);
  renderSlots();
}

function writeSaveToEmulator(data) {
  const gm = emu.gameManager, path = gm.getSaveFilePath();
  let dir = "";
  for (const part of path.split("/").slice(1, -1)) {
    dir += "/" + part;
    if (!gm.FS.analyzePath(dir).exists) gm.FS.mkdir(dir);
  }
  if (gm.FS.analyzePath(path).exists) gm.FS.unlink(path);
  gm.FS.writeFile(path, data);
  gm.loadSaveFiles();
}

// Flush the in-game save to our DB (on leave/hide). cmd_savefiles writes asynchronously, so read after a beat.
async function flushSave() {
  if (!started) return;
  try {
    emu.gameManager.saveSaveFiles();
    await new Promise(r => setTimeout(r, 300));
    const data = emu.gameManager.getSaveFile(false);
    if (data?.length) await db.putSave(id, data);
  } catch (e) { console.warn("Save flush failed", e); }
}
document.addEventListener("visibilitychange", () => { if (document.hidden) flushSave(); });
window.addEventListener("pagehide", flushSave);
$("#back").addEventListener("click", async e => {
  e.preventDefault();
  await flushSave();
  location.href = "./";
});

// --- Fast-forward -------------------------------------------------------------
function renderFF() {
  const speed = FF_SPEEDS[ffIndex];
  $("#ff").innerHTML = `${icon("ff")}<span>${speed}×</span>`;
  $("#ff").setAttribute("aria-pressed", String(speed > 1));
}
$("#ff").onclick = () => {
  if (!started) return;
  ffIndex = (ffIndex + 1) % FF_SPEEDS.length;
  const speed = FF_SPEEDS[ffIndex];
  if (speed > 1) emu.gameManager.setFastForwardRatio(speed);
  emu.gameManager.toggleFastForward(speed > 1 ? 1 : 0);
  renderFF();
};

// --- Save-state slots -----------------------------------------------------------
// The core writes the screenshot on its next frame, so the emulator must be running; give up after 2s.
async function screenshotBlob() {
  const paused = emu.paused;
  if (paused) emu.play();
  try {
    const png = await Promise.race([emu.gameManager.screenshot(), new Promise(r => setTimeout(r, 2000))]);
    return png ? new Blob([png], { type: "image/png" }) : null;
  } catch { return null; }
  finally { if (paused) emu.pause(); }
}

async function saveSlot(slot) {
  if (!started) return;
  let data;
  try { data = emu.gameManager.getState(); } catch (e) { return toast("This game can't be saved right now."); }
  const screenshot = await screenshotBlob();
  await db.putState({ gameId: id, slot, data, screenshot });
  if (screenshot) db.updateGame(id, { cover: screenshot });
  setActive(slot);
  toast(`Saved to slot ${slot}`);
  renderSlots();
}

async function loadSlot(slot) {
  if (!started) return;
  const state = await db.getState(id, slot);
  if (!state) return toast(`Slot ${slot} is empty`);
  emu.gameManager.loadState(state.data);
  setActive(slot);
  toast(`Loaded slot ${slot}`);
}

function setActive(slot) {
  activeSlot = slot;
  localStorage.setItem(`slot:${id}`, slot);
  document.querySelectorAll(".slot").forEach(el => el.classList.toggle("active", Number(el.dataset.slot) === slot));
}

const shotUrls = [];
async function renderSlots() {
  const states = new Map((await db.listStates(id)).map(s => [s.slot, s]));
  shotUrls.splice(0).forEach(URL.revokeObjectURL);
  $("#slots").innerHTML = Array.from({ length: SLOT_COUNT }, (_, i) => {
    const n = i + 1, s = states.get(n);
    let shot = "Empty";
    if (s?.screenshot) { const u = URL.createObjectURL(s.screenshot); shotUrls.push(u); shot = `<img src="${u}" alt="Slot ${n} screenshot">`; }
    else if (s) shot = "No preview";
    return `<div class="slot${n === activeSlot ? " active" : ""}" data-slot="${n}">
      <button class="slot-shot" data-act="select" aria-label="Use slot ${n} for hotkeys">${shot}</button>
      <div class="slot-meta"><span>Slot ${n}</span><span>${s ? esc(timeAgo(s.updated)) : ""}</span></div>
      <div class="slot-actions">
        <button class="btn" data-act="save">Save</button>
        <button class="btn" data-act="load"${s ? "" : " disabled"}>Load</button>
        <button class="btn icon" data-act="more" aria-label="More for slot ${n}">${icon("more")}</button>
      </div>
      <div class="slot-actions" data-more hidden>
        <button class="btn icon" data-act="export" aria-label="Export slot ${n}"${s ? "" : " disabled"}>${icon("download")}</button>
        <button class="btn icon" data-act="import" aria-label="Import into slot ${n}">${icon("upload")}</button>
        <button class="btn icon danger" data-act="delete" aria-label="Delete slot ${n}"${s ? "" : " disabled"}>${icon("trash")}</button>
      </div>
    </div>`;
  }).join("");
}

$("#slots").addEventListener("click", async e => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const el = btn.closest(".slot"), slot = Number(el.dataset.slot);
  const act = btn.dataset.act;
  if (act === "select") setActive(slot);
  else if (act === "save") await saveSlot(slot);
  else if (act === "load") { await loadSlot(slot); closePanel(); }
  else if (act === "more") el.querySelector("[data-more]").hidden ^= true;
  else if (act === "export") {
    const s = await db.getState(id, slot);
    download(s.data, `${safeName(game.title)} - slot ${slot}.state`);
  } else if (act === "import") {
    const file = await pickFile(".state");
    if (!file) return;
    await db.putState({ gameId: id, slot, data: await readBytes(file), screenshot: null });
    toast(`Imported into slot ${slot}`);
    renderSlots();
  } else if (act === "delete") {
    if (!confirm(`Delete slot ${slot}?`)) return;
    await db.deleteState(id, slot);
    renderSlots();
  }
});

// --- Panel ---------------------------------------------------------------------
let wasPaused = false;
function openPanel() {
  renderSlots();
  $("#panel").hidden = false;
  if (started) { wasPaused = emu.paused; if (!wasPaused) emu.pause(); }
}
function closePanel() {
  $("#panel").hidden = true;
  if (started && !wasPaused) emu.play();
}
$("#slots-btn").onclick = () => ($("#panel").hidden ? openPanel() : closePanel());
$("#panel-close").onclick = closePanel;
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#panel").hidden) closePanel(); });

$("#save-export").onclick = async () => {
  await flushSave();
  const save = await db.getSave(id);
  if (!save) return toast("No in-game save yet. Save inside the game first.");
  download(save.data, `${safeName(game.title)}.sav`);
};
$("#save-import").onclick = async () => {
  const file = await pickFile(".sav,.srm,.dsv,.bin");
  if (!file) return;
  if (!confirm("Replace this game's in-game save with the imported file? Make a save state first if you want a way back.")) return;
  let data = await readBytes(file);
  if (file.name.toLowerCase().endsWith(".dsv") && data.length > 122) data = data.slice(0, data.length - 122);
  await db.putSave(id, data);
  if (started) { writeSaveToEmulator(data); emu.gameManager.restart(); }
  toast("Save imported. The game restarted to load it.");
};
