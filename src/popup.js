const W = globalThis.WebClipper;
const $ = (id) => document.getElementById(id);
let page = null;

function status(text, cls = "muted") {
  $("status").className = cls;
  $("status").textContent = text;
}

async function destination() {
  const dir = await W.getFolder();
  if (dir) return { label: `→ ${dir.name}/`, dir };
  const sub = await W.getSubfolder();
  return { label: `→ Downloads/${sub ? sub + "/" : ""}`, dir: null };
}

async function init() {
  $("settings").onclick = () => chrome.runtime.openOptionsPage();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["vendor/Readability.js", "src/extract.js"],
    });
    page = res && res.result;
  } catch (e) {
    page = null;
  }
  if (!page || !page.html) {
    status("This page can't be clipped. Browser pages, the Chrome Web Store and PDFs are off-limits.", "error");
    return;
  }

  const preview = W.buildClip(page);
  $("title").value = page.title;
  $("meta").textContent = [
    page.author,
    page.published,
    page.site,
    `${preview.words.toLocaleString()} words`,
    page.mode === "article" ? "article view" : "full page",
  ]
    .filter(Boolean)
    .join(" · ");
  $("dest").textContent = (await destination()).label;
  $("form").hidden = false;
  status("");
  $("why").focus();

  $("save").onclick = save;
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
  });
}

async function save() {
  const btn = $("save");
  if (btn.disabled) return;
  btn.disabled = true;
  status("Saving…");
  try {
    const clip = W.buildClip(page, { title: $("title").value, why: $("why").value });
    const { dir } = await destination();

    if (dir) {
      if ((await W.folderPermission(dir)) === "granted") {
        const name = await W.writeToFolder(dir, clip.filename, clip.content);
        status(`Saved to ${dir.name}/${name}`);
        setTimeout(() => window.close(), 1200);
        return;
      }
      // Chrome wants the folder access re-confirmed. The prompt can't run reliably inside a
      // popup (it closes on focus loss), so a tab finishes the save.
      await chrome.storage.session.set({ pendingClip: clip });
      await chrome.tabs.create({ url: chrome.runtime.getURL("save.html") });
      window.close();
      return;
    }

    const where = await W.saveToDownloads(clip.filename, clip.content);
    status(`Saved to ${where}. Choose a folder in Settings to save somewhere else.`);
  } catch (e) {
    status(`Couldn't save: ${e.message}`, "error");
    btn.disabled = false;
  }
}

init();
