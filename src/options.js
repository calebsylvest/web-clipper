const W = globalThis.WebClipper;
const $ = (id) => document.getElementById(id);

async function render() {
  const dir = await W.getFolder();
  $("folder").textContent = dir ? dir.name : "none (saving to Downloads)";
  $("forget").disabled = !dir;
  $("subfolder").value = await W.getSubfolder();
}

$("choose").onclick = async () => {
  $("folderStatus").textContent = "";
  try {
    const dir = await window.showDirectoryPicker({ id: "web-clipper", mode: "readwrite" });
    if ((await W.folderPermission(dir, true)) !== "granted") {
      $("folderStatus").textContent = "Chrome didn't grant write access to that folder.";
      $("folderStatus").className = "error";
      return;
    }
    await W.setFolder(dir);
    $("folderStatus").textContent = `Clips will be saved to "${dir.name}".`;
    $("folderStatus").className = "muted";
    render();
  } catch (e) {
    if (e.name === "AbortError") return; // picker cancelled
    $("folderStatus").textContent = `Couldn't use that folder: ${e.message}`;
    $("folderStatus").className = "error";
  }
};

$("forget").onclick = async () => {
  await W.clearFolder();
  $("folderStatus").textContent = "Folder forgotten. Clips will go to Downloads.";
  render();
};

$("saveSub").onclick = async () => {
  await chrome.storage.sync.set({ downloadSubfolder: $("subfolder").value.trim() });
  $("subStatus").textContent = "Saved";
  setTimeout(() => ($("subStatus").textContent = ""), 1500);
  render();
};

$("shortcuts").onclick = () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" });

render();
