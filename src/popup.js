const W = globalThis.WebClipper;
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let page = null;
let saving = false;

function status(text, cls = "muted") {
  $("status").className = cls;
  $("status").textContent = text;
}

// The popup normally clips the active tab. When it's opened as a window (the "Clip selection"
// menu item on Chrome versions without action.openPopup), the tab comes in as ?tab=<id>.
async function targetTab() {
  const id = parseInt(params.get("tab"), 10);
  if (id) return chrome.tabs.get(id);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

const selectionOnly = () => Boolean(page && page.selectionHtml && $("scopeSel").checked);

async function init() {
  $("settings").onclick = () => chrome.runtime.openOptionsPage();

  try {
    const tab = await targetTab();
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

  if (page.selectionHtml) {
    const words = W.buildClip(page, { selection: true }).words;
    $("selInfo").textContent = `Selection · ${words.toLocaleString()} ${words === 1 ? "word" : "words"}`;
    $("scope").hidden = false;
  }

  await renderDestinations();
  $("form").hidden = false;
  status("");
  $("why").focus();

  document.addEventListener("keydown", (e) => {
    // ⌘/Ctrl+Enter saves to the first destination, as before.
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      document.querySelector("button.dest")?.click();
      return;
    }
    // 1-9 save to that destination, unless you're typing in a field.
    const typing = /^(INPUT|TEXTAREA)$/.test(e.target.nodeName) && e.target.type !== "radio";
    if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && /^[1-9]$/.test(e.key)) {
      const btn = document.querySelectorAll("button.dest")[Number(e.key) - 1];
      if (btn) {
        e.preventDefault();
        btn.click();
      }
    }
  });
}

async function renderDestinations() {
  const list = await W.getDestinations();
  const box = $("dests");
  box.textContent = "";
  for (const [i, dest] of list.entries()) {
    const btn = document.createElement("button");
    btn.className = "primary dest";
    btn.dataset.id = dest.id;
    const folder = await W.folderLabel(dest);
    const key = i < 9 ? ` (${i + 1})` : "";
    btn.title = `Save to ${dest.name}: ${folder}${key}`;
    btn.setAttribute("aria-label", `Save to ${dest.name}, ${folder}`);
    if (i < 9) btn.setAttribute("aria-keyshortcuts", String(i + 1));
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = dest.name;
    const where = document.createElement("span");
    where.className = "folder";
    where.textContent = folder;
    btn.append(name, where);
    btn.onclick = () => save(dest, btn);
    box.appendChild(btn);
  }
}

function setBusy(busy) {
  saving = busy;
  document.querySelectorAll("button.dest").forEach((b) => (b.disabled = busy));
}

async function save(dest, btn) {
  if (saving) return;
  setBusy(true);
  btn.focus();
  status(`Saving to ${dest.name}…`);
  try {
    const clip = W.buildClip(page, { title: $("title").value, why: $("why").value, selection: selectionOnly() });
    const dir = dest.dir;

    if (dir) {
      if ((await W.folderPermission(dir)) === "granted") {
        const name = await W.writeToFolder(dir, clip.filename, clip.content);
        status(`Saved to ${dest.name}: ${dir.name}/${name}`);
        setTimeout(() => window.close(), 1200);
        return;
      }
      // Chrome wants the folder access re-confirmed. The prompt can't run reliably inside a
      // popup (it closes on focus loss), so a tab finishes the save.
      await chrome.storage.session.set({ pendingClip: clip, pendingDest: dest.id });
      await chrome.tabs.create({ url: chrome.runtime.getURL("save.html") });
      window.close();
      return;
    }

    const where = await W.saveToDownloads(clip.filename, clip.content);
    status(`Saved to ${where}. Choose a folder for "${dest.name}" in Settings to save somewhere else.`);
  } catch (e) {
    status(`Couldn't save: ${e.message}`, "error");
    setBusy(false);
  }
}

init();
