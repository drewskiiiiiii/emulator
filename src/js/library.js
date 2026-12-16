import * as db from "./db.js";
import { applyPatch } from "./patch.js";
import { detectSystem, romInfo, titleFromFile } from "./rom.js";
import { $, download, esc, icon, pickFile, readBytes, registerServiceWorker, safeName, timeAgo, toast } from "./ui.js";

registerServiceWorker();

const grid = $("#grid");
const coverUrls = [];

$("#add-btn").innerHTML = `${icon("plus")}<span>Add game</span>`;
for (const [action, ic, label] of [["rename", "edit", "Rename"], ["export-save", "download", "Export in-game save (.sav)"],
  ["import-save", "upload", "Import in-game save"], ["export-rom", "download", "Export patched ROM"], ["delete", "trash", "Delete from library"]]) {
  $(`#game-dialog [data-action=${action}]`).innerHTML = `${icon(ic)}<span>${label}</span>`;
}

async function render() {
  const games = (await db.listGames()).sort((a, b) => (b.lastPlayed || b.added) - (a.lastPlayed || a.added));
  coverUrls.splice(0).forEach(URL.revokeObjectURL);
  $("#empty").hidden = games.length > 0;
  $("#count").textContent = games.length ? `· ${games.length}` : "";
  grid.innerHTML = "";
  for (const g of games) {
    const card = document.createElement("div");
    card.className = "card";
    card.tabIndex = 0;
    card.setAttribute("role", "link");
    card.setAttribute("aria-label", `Play ${g.title}`);
    let cover = `<div class="cover ${g.system}">${g.system === "nds" ? "DS" : "GBA"}</div>`;
    if (g.cover) {
      const url = URL.createObjectURL(g.cover);
      coverUrls.push(url);
      cover = `<img class="cover" src="${url}" alt="">`;
    }
    card.innerHTML = `${cover}
      <div class="card-body">
        <div class="card-title">${esc(g.title)}</div>
        <div class="card-meta"><span class="badge ${g.system}">${g.system === "nds" ? "DS" : "GBA"}</span>${timeAgo(g.lastPlayed)}</div>
      </div>
      <button class="btn icon card-menu" aria-label="Options for ${esc(g.title)}">${icon("more")}</button>`;
    const play = () => (location.href = `play.html?id=${encodeURIComponent(g.id)}`);
    card.addEventListener("click", e => (e.target.closest(".card-menu") ? openGameMenu(g) : play()));
    card.addEventListener("keydown", e => { if (e.key === "Enter" && e.target === card) play(); });
    grid.append(card);
  }
  showStorage();
}

async function showStorage() {
  const est = await navigator.storage?.estimate?.();
  if (est?.usage) $("#storage").textContent = `Using ${(est.usage / 1048576).toFixed(1)} MB of local storage. ROMs and saves never leave this device, so export saves you care about.`;
}

// Add game
const addDialog = $("#add-dialog");
const romInput = $("#rom-input"), patchInput = $("#patch-input"), titleInput = $("#title-input");
let titleTouched = false;

function openAdd() {
  $("#add-form").reset();
  for (const id of ["rom-label", "patch-label"]) $(`#${id}`).classList.remove("has");
  $("#rom-label span").textContent = "Choose a ROM file";
  $("#patch-label span").textContent = "Choose a patch file";
  $("#add-error").hidden = true;
  titleTouched = false;
  addDialog.showModal();
}
$("#add-btn").onclick = openAdd;
$("#empty-add").onclick = openAdd;
titleInput.oninput = () => (titleTouched = true);
$("#add-cancel").onclick = () => addDialog.close();

for (const [input, label] of [[romInput, "#rom-label"], [patchInput, "#patch-label"]]) {
  input.onchange = () => {
    const f = input.files[0];
    $(label).classList.toggle("has", !!f);
    $(`${label} span`).textContent = f ? f.name : "Choose a file";
    // A patch is usually named after the hack, so it makes the better default title.
    const source = patchInput.files[0] || romInput.files[0];
    if (source && !titleTouched) titleInput.value = titleFromFile(source.name);
  };
}

$("#add-form").addEventListener("submit", async e => {
  e.preventDefault();
  const err = $("#add-error");
  err.hidden = true;
  const showError = msg => { err.textContent = msg; err.hidden = false; };
  const romFile = romInput.files[0];
  if (!romFile) return showError("Choose a ROM file first.");
  const submit = $("#add-submit");
  submit.disabled = true;
  try {
    let rom = await readBytes(romFile);
    const system = detectSystem(rom, romFile.name);
    if (!system) return showError("That doesn't look like a GBA or DS ROM. Use an unzipped .gba or .nds file.");
    let warning;
    const patchFile = patchInput.files[0];
    if (patchFile) {
      ({ rom, warning } = applyPatch(rom, await readBytes(patchFile)));
    }
    const info = romInfo(rom, system);
    const game = {
      id: crypto.randomUUID(),
      title: titleInput.value.trim() || titleFromFile((patchFile || romFile).name),
      system, rom, size: rom.length, added: Date.now(), lastPlayed: 0,
      romName: romFile.name, patchName: patchFile?.name || null, ...info,
    };
    await db.putGame(game);
    db.requestPersistence();
    addDialog.close();
    toast(warning || `Added ${game.title}`, warning ? 9000 : 3000);
    render();
  } catch (ex) {
    showError(ex.message || String(ex));
  } finally {
    submit.disabled = false;
  }
});

// Per-game menu
const gameDialog = $("#game-dialog");
let current;
function openGameMenu(game) {
  current = game;
  $("#game-dialog-title").textContent = game.title;
  gameDialog.showModal();
}

gameDialog.addEventListener("click", async e => {
  const action = e.target.closest("[data-action]")?.dataset.action;
  if (!action) return;
  const g = current;
  if (action === "close") return gameDialog.close();
  if (action === "rename") {
    const title = prompt("Name", g.title)?.trim();
    if (title) { await db.updateGame(g.id, { title }); gameDialog.close(); render(); }
  } else if (action === "export-save") {
    const save = await db.getSave(g.id);
    if (!save) return toast("No in-game save yet. Save inside the game first.");
    download(save.data, `${safeName(g.title)}.sav`);
  } else if (action === "import-save") {
    const file = await pickFile(".sav,.srm,.dsv,.bin");
    if (!file) return;
    let data = await readBytes(file);
    // DeSmuME .dsv files carry a 122-byte footer; melonDS wants the raw save.
    if (file.name.toLowerCase().endsWith(".dsv") && data.length > 122) data = data.slice(0, data.length - 122);
    await db.putSave(g.id, data);
    toast("Save imported. It loads the next time you start the game.");
  } else if (action === "export-rom") {
    download(g.rom, `${safeName(g.title)}.${g.system}`);
  } else if (action === "delete") {
    if (!confirm(`Delete ${g.title}, its in-game save and all its save states from this device?`)) return;
    await db.deleteGame(g.id);
    gameDialog.close();
    render();
  }
});

// Install prompt (Chromium). iOS users install via Share > Add to Home Screen.
let installEvent;
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  installEvent = e;
  $("#install").hidden = false;
});
$("#install").onclick = async () => {
  $("#install").hidden = true;
  installEvent?.prompt();
};

render();
