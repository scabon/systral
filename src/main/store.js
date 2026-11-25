// Systral - store persistant JSON (remplace chrome.storage.local de Netstral).
// Aucune dépendance Electron : le chemin du fichier est injecté, le module
// est testable en Node pur. Écriture atomique (tmp + rename), droits 600
// sur POSIX (le fichier contient la clé API et les jetons OAuth chiffrés).

const fs = require("node:fs");
const path = require("node:path");

function createStore(filePath) {
  let data = {};
  const listeners = new Set();

  function load() {
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw);
      data = parsed && typeof parsed === "object" ? parsed : {};
    } catch (err) {
      if (err.code !== "ENOENT") {
        console.error(`[systral] store: lecture impossible (${err.message}), démarrage à vide`);
      }
      data = {};
    }
  }

  function persist() {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(filePath, 0o600);
      } catch {
        // best effort
      }
    }
  }

  load();

  return {
    path: filePath,

    // API façon chrome.storage.local.get : string | string[] | null (tout)
    async get(keys) {
      if (keys == null) return { ...data };
      if (typeof keys === "string") return { [keys]: data[keys] };
      const out = {};
      for (const k of keys) out[k] = data[k];
      return out;
    },

    async set(obj) {
      const changes = {};
      for (const [k, v] of Object.entries(obj)) {
        const oldValue = data[k];
        data[k] = v;
        changes[k] = { oldValue, newValue: v };
      }
      persist();
      for (const fn of listeners) {
        try {
          fn(changes, "local");
        } catch (err) {
          console.error("[systral] store listener:", err);
        }
      }
      return changes;
    },

    onChanged(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    // pour les tests / le smoke
    _dump() {
      return { ...data };
    },
  };
}

module.exports = { createStore };
