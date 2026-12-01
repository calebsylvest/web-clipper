// Finishes a save when Chrome needs folder access re-confirmed (usually after a browser restart).
// Choosing "Allow on every visit" in Chrome's prompt keeps access so this page stops appearing.
const W = globalThis.WebClipper;
const $ = (id) => document.getElementById(id);

function done(text) {
  $("buttons").hidden = true;
  $("status").textContent = text;
  chrome.storage.session.remove(["pendingClip", "pendingDest"]);
  setTimeout(() => window.close(), 1500);
}

async function init() {
  const { pendingClip: clip, pendingDest } = await chrome.storage.session.get(["pendingClip", "pendingDest"]);
  if (!clip) {
    $("msg").textContent = "Nothing waiting to be saved. You can close this tab.";
    return;
  }
  const dest = pendingDest ? await W.getDestination(pendingDest) : null;
  const dir = dest && dest.dir;
  $("msg").textContent = dir
    ? `Chrome needs you to confirm access to the "${dir.name}" folder (${dest.name}) before "${clip.filename}" can be saved there.`
    : `That destination has no folder any more. "${clip.filename}" can go to Downloads.`;
  $("allow").hidden = !dir;
  $("buttons").hidden = false;

  $("allow").onclick = async () => {
    try {
      if ((await W.folderPermission(dir, true)) !== "granted") {
        $("status").textContent = "Access wasn't granted. Try again, or save to Downloads.";
        return;
      }
      const name = await W.writeToFolder(dir, clip.filename, clip.content);
      done(`Saved to ${dest.name}: ${dir.name}/${name}`);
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
