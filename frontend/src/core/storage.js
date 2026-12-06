// Local browser persistence: current project, favorites, and cached uploaded audio (IndexedDB).

const KEY_CURRENT = "seedreal.shader.current.v1";
const KEY_FAVS = "seedreal.shader.favorites.v1";

export function saveCurrent(recipe) {
  try {
    localStorage.setItem(KEY_CURRENT, JSON.stringify(recipe));
  } catch {}
}

export function loadCurrent() {
  try {
    const raw = localStorage.getItem(KEY_CURRENT);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function loadFavorites() {
  try {
    return JSON.parse(localStorage.getItem(KEY_FAVS) || "[]");
  } catch {
    return [];
  }
}

export function saveFavorites(list) {
  try {
    localStorage.setItem(KEY_FAVS, JSON.stringify(list.slice(0, 60)));
    return true;
  } catch {
    return false;
  }
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("seedreal-shader", 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("files")) {
        req.result.createObjectStore("files");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function storeAudio(name, buffer) {
  try {
    const d = await openDb();
    await new Promise((res, rej) => {
      const tx = d.transaction("files", "readwrite");
      tx.objectStore("files").put({ name, buffer }, "audio");
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadAudio() {
  try {
    const d = await openDb();
    return await new Promise((res) => {
      const tx = d.transaction("files", "readonly");
      const r = tx.objectStore("files").get("audio");
      r.onsuccess = () => res(r.result || null);
      r.onerror = () => res(null);
    });
  } catch {
    return null;
  }
}
