// Folder access and saving. The chosen folder's FileSystemDirectoryHandle lives in IndexedDB
// (handles can't go in chrome.storage). Chrome only lets extensions write outside Downloads
// through this File System Access handle.
(function (root) {
  const DB = "web-clipper";
  const STORE = "handles";
  const KEY = "folder";
  const DEFAULT_SUBFOLDER = "web-clipper";

  function idb(mode, fn) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req && req.result);
        tx.onerror = () => reject(tx.error);
      };
    });
  }

  const getFolder = () => idb("readonly", (s) => s.get(KEY));
  const setFolder = (handle) => idb("readwrite", (s) => s.put(handle, KEY));
  const clearFolder = () => idb("readwrite", (s) => s.delete(KEY));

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

  // Fallback when no folder is set or access lapsed: ~/Downloads/<subfolder>/.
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

  root.WebClipper = Object.assign(root.WebClipper || {}, {
    getFolder,
    setFolder,
    clearFolder,
    folderPermission,
    writeToFolder,
    saveToDownloads,
    getSubfolder,
    DEFAULT_SUBFOLDER,
  });
})(globalThis);
