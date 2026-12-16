// IndexedDB storage: games (patched ROMs), in-game saves, and save-state slots.
const DB_NAME = "romhack-emulator";

let dbPromise;
function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("games", { keyPath: "id" });
      db.createObjectStore("saves", { keyPath: "gameId" });
      db.createObjectStore("states", { keyPath: ["gameId", "slot"] }).createIndex("gameId", "gameId");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

const done = req => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function store(name, mode = "readonly") {
  return (await open()).transaction(name, mode).objectStore(name);
}

export const getGame = async id => done((await store("games")).get(id));
export const listGames = async () => done((await store("games")).getAll());
export const putGame = async game => done((await store("games", "readwrite")).put(game));
export async function updateGame(id, changes) {
  const game = await getGame(id);
  if (game) await putGame({ ...game, ...changes });
}

export const getSave = async gameId => done((await store("saves")).get(gameId));
export const putSave = async (gameId, data) => done((await store("saves", "readwrite")).put({ gameId, data, updated: Date.now() }));

export const getState = async (gameId, slot) => done((await store("states")).get([gameId, slot]));
export const listStates = async gameId => done((await store("states")).index("gameId").getAll(gameId));
export const putState = async state => done((await store("states", "readwrite")).put({ ...state, updated: Date.now() }));
export const deleteState = async (gameId, slot) => done((await store("states", "readwrite")).delete([gameId, slot]));

export async function deleteGame(id) {
  const db = await open();
  const tx = db.transaction(["games", "saves", "states"], "readwrite");
  tx.objectStore("games").delete(id);
  tx.objectStore("saves").delete(id);
  const states = tx.objectStore("states");
  for (const key of await done(states.index("gameId").getAllKeys(id))) states.delete(key);
  return new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
}

// Ask the browser not to evict our data under storage pressure.
export const requestPersistence = () => navigator.storage?.persist?.().catch(() => false);
