// Destinations and saving. Each destination is { id, name, dir }, where dir is a
// FileSystemDirectoryHandle or null (null saves to Downloads/<subfolder>/). The list lives in
// IndexedDB because handles can't go in chrome.storage. Chrome only lets extensions write
// outside Downloads through a File System Access handle.
(function (root) {
  const DB = "web-clipper";
  const STORE = "handles";
  const LEGACY_KEY = "folder"; // the single save folder from 0.1.0
  const DEST_KEY = "destinations";
  const DEFAULT_SUBFOLDER = "web-clipper";
  const DEFAULT_NAME = "Inbox";

  function idb(mode, fn) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => {
          open.result.close();
          resolve(req && req.result);
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }

  const newId = () => Math.random().toString(36).slice(2, 10);

  // The list, migrating the 0.1.0 single folder into a first destination named "Inbox".
  // The legacy key is left in place (unused) so going back to 0.1.0 still finds its folder.
  async function getDestinations() {
    let list = await idb("readonly", (s) => s.get(DEST_KEY));
    if (Array.isArray(list) && list.length) return list;
    const legacy = await idb("readonly", (s) => s.get(LEGACY_KEY));
    list = [{ id: newId(), name: DEFAULT_NAME, dir: legacy || null }];
    await setDestinations(list);
    return list;
  }

  async function setDestinations(list) {
    if (!Array.isArray(list) || !list.length) throw new Error("Keep at least one destination.");
    // label: the "Shown as" text on the button's right ("" = the folder's own name).
    // labelEdited: he typed it, so picking a new folder keeps it. Both are absent on 0.2.0 data.
    const clean = list.map((d) => ({
      id: d.id || newId(),
      name: String(d.name || "").trim() || "Untitled",
      dir: d.dir || null,
      label: String(d.label || "").trim(),
      labelEdited: Boolean(d.labelEdited && String(d.label || "").trim()),
    }));
    await idb("readwrite", (s) => s.put(clean, DEST_KEY));
    return clean;
  }

  async function getDestination(id) {
    const list = await getDestinations();
    return list.find((d) => d.id === id) || null;
  }

  async function folderPermission(handle, request = false) {
    const opts = { mode: "readwrite" };
    let state = await handle.queryPermission(opts);
    if (state !== "granted" && request) state = await handle.requestPermission(opts);
    return state;
  }

  async function exists(dir, name) {
    try {
      await dir.getFileHandle(name);
      return true;
    } catch (e) {
      if (e.name === "NotFoundError") return false;
      throw e;
    }
  }

  // Never overwrite: "Title.md", then "Title 2.md", "Title 3.md"...
  async function writeToFolder(dir, filename, content) {
    const stem = filename.replace(/\.md$/, "");
    let name = filename;
    for (let i = 2; await exists(dir, name); i++) name = `${stem} ${i}.md`;
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(content);
    await w.close();
    return name;
  }

  async function getSubfolder() {
    const { downloadSubfolder } = await chrome.storage.sync.get({ downloadSubfolder: DEFAULT_SUBFOLDER });
    return String(downloadSubfolder || "").replace(/^[\/\\.]+|[\/\\]+$/g, "").trim();
  }

  // What a destination's button shows on the right: its "Shown as" label, else "inbox/" or
  // "Downloads/web-clipper/".
  async function folderLabel(dest) {
    if (dest && dest.label) return dest.label;
    if (dest && dest.dir) return `${dest.dir.name}/`;
    const sub = await getSubfolder();
    return `Downloads/${sub ? sub + "/" : ""}`;
  }

  // Fallback when a destination has no folder or access lapsed: ~/Downloads/<subfolder>/.
  async function saveToDownloads(filename, content) {
    const sub = await getSubfolder();
    const url = "data:text/markdown;charset=utf-8," + encodeURIComponent(content);
    await chrome.downloads.download({
      url,
      filename: sub ? `${sub}/${filename}` : filename,
      conflictAction: "uniquify",
      saveAs: false,
    });
    return sub ? `Downloads/${sub}/${filename}` : `Downloads/${filename}`;
  }

  // A suggested "Shown as" label for a newly picked folder. Handles don't expose their parent,
  // but if another destination's folder contains this one, its name gives the start of the path
  // ("library/inbox/"). Otherwise just the folder's name.
  async function suggestLabel(dir, others = []) {
    for (const o of others) {
      if (!o || !o.dir || typeof o.dir.resolve !== "function") continue;
      try {
        const parts = await o.dir.resolve(dir);
        if (parts && parts.length) return `${o.dir.name}/${parts.join("/")}/`;
      } catch (_) {
        /* different or revoked handles: no relation */
      }
    }
    return `${dir.name}/`;
  }

  root.WebClipper = Object.assign(root.WebClipper || {}, {
    suggestLabel,
    getDestinations,
    setDestinations,
    getDestination,
    folderLabel,
    folderPermission,
    writeToFolder,
    saveToDownloads,
    getSubfolder,
    newId,
    DEFAULT_SUBFOLDER,
  });
})(globalThis);
