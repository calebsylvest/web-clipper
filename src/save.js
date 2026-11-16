// Finishes a save when Chrome needs folder access re-confirmed (usually after a browser restart).
// Choosing "Allow on every visit" in Chrome's prompt keeps access so this page stops appearing.
const W = globalThis.WebClipper;
const $ = (id) => document.getElementById(id);

function done(text) {
  $("buttons").hidden = true;
  $("status").textContent = text;
  chrome.storage.session.remove("pendingClip");
  setTimeout(() => window.close(), 1500);
}

async function init() {
  const { pendingClip: clip } = await chrome.storage.session.get("pendingClip");
  const dir = await W.getFolder();
  if (!clip) {
    $("msg").textContent = "Nothing waiting to be saved. You can close this tab.";
    return;
  }
  $("msg").textContent = dir
    ? `Chrome needs you to confirm access to the "${dir.name}" folder before "${clip.filename}" can be saved there.`
    : `No folder is set. "${clip.filename}" can go to Downloads.`;
  $("allow").hidden = !dir;
  $("buttons").hidden = false;

  $("allow").onclick = async () => {
    try {
      if ((await W.folderPermission(dir, true)) !== "granted") {
        $("status").textContent = "Access wasn't granted. Try again, or save to Downloads.";
        return;
      }
      const name = await W.writeToFolder(dir, clip.filename, clip.content);
      done(`Saved to ${dir.name}/${name}`);
    } catch (e) {
      $("status").textContent = `Couldn't save: ${e.message}`;
    }
  };

  $("downloads").onclick = async () => {
    try {
      done(`Saved to ${await W.saveToDownloads(clip.filename, clip.content)}`);
    } catch (e) {
      $("status").textContent = `Couldn't save: ${e.message}`;
    }
  };
}

init();
