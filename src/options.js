const W = globalThis.WebClipper;
const $ = (id) => document.getElementById(id);

function say(text, cls = "muted") {
  $("destStatus").textContent = text;
  $("destStatus").className = cls;
}

// Ask for a folder with write access. Returns null if the picker was cancelled.
async function pickFolder() {
  const dir = await window.showDirectoryPicker({ id: "web-clipper", mode: "readwrite" });
  if ((await W.folderPermission(dir, true)) !== "granted") throw new Error("Chrome didn't grant write access to that folder.");
  return dir;
}

async function update(fn, focus) {
  const list = await W.getDestinations();
  const next = fn(list.slice());
  if (!next) return;
  await W.setDestinations(next);
  await render(focus);
}

function swap(l, a, b) {
  if (a < 0 || b >= l.length) return null;
  [l[a], l[b]] = [l[b], l[a]];
  return l;
}

function button(text, title, onclick, cls = "") {
  const b = document.createElement("button");
  b.textContent = text;
  b.title = title;
  b.setAttribute("aria-label", title);
  if (cls) b.className = cls;
  b.onclick = onclick;
  return b;
}

async function render(focus) {
  const list = await W.getDestinations();
  const ol = $("dests");
  ol.textContent = "";
  for (const [i, dest] of list.entries()) {
    const li = document.createElement("li");
    li.dataset.id = dest.id;

    const num = document.createElement("span");
    num.className = "num";
    num.textContent = i + 1;

    const name = document.createElement("input");
    name.type = "text";
    name.className = "name";
    name.value = dest.name;
    name.setAttribute("aria-label", `Name of destination ${i + 1}`);
    name.onchange = () => {
      const v = name.value.trim();
      if (!v) {
        name.value = dest.name;
        return say("A destination needs a name.", "error");
      }
      update((l) => l.map((d) => (d.id === dest.id ? { ...d, name: v } : d))).then(() => say(`Renamed to "${v}".`));
    };
    name.onkeydown = (e) => e.key === "Enter" && name.blur();

    const folder = document.createElement("div");
    folder.className = "folder";
    const code = document.createElement("code");
    code.className = "path";
    code.textContent = await W.folderLabel(dest);
    code.title = dest.dir ? "Chrome shows the folder's name only" : "No folder chosen: saves to Downloads";
    folder.append(
      code,
      button(dest.dir ? "Change…" : "Choose folder…", `Choose the folder for ${dest.name}`, async () => {
        try {
          const dir = await pickFolder();
          await update((l) => l.map((d) => (d.id === dest.id ? { ...d, dir } : d)));
          say(`"${dest.name}" saves to "${dir.name}".`);
        } catch (e) {
          if (e.name !== "AbortError") say(`Couldn't use that folder: ${e.message}`, "error");
        }
      }, "choose")
    );

    const tools = document.createElement("div");
    tools.className = "tools";
    const up = button("↑", `Move ${dest.name} up`, () => update((l) => swap(l, i - 1, i), { id: dest.id, sel: ".up" }));
    up.className = "up";
    up.disabled = i === 0;
    const down = button("↓", `Move ${dest.name} down`, () => update((l) => swap(l, i, i + 1), { id: dest.id, sel: ".down" }));
    down.className = "down";
    down.disabled = i === list.length - 1;
    const del = button("Delete", `Delete ${dest.name}`, () => {
      if (list.length < 2) return;
      update((l) => l.filter((d) => d.id !== dest.id)).then(() =>
        say(`Deleted "${dest.name}". The folder and its files are untouched.`)
      );
    });
    del.className = "delete";
    del.disabled = list.length < 2;
    if (del.disabled) del.title = "Keep at least one destination";
    tools.append(up, down, del);

    li.append(num, name, folder, tools);
    ol.appendChild(li);
  }

  if (focus) {
    const target = ol.querySelector(`li[data-id="${focus.id}"] ${focus.sel}`);
    if (target && !target.disabled) target.focus();
    else ol.querySelector(`li[data-id="${focus.id}"] input`)?.focus();
  }
  $("subfolder").value = await W.getSubfolder();
}

$("add").onclick = async () => {
  say("");
  try {
    const dir = await pickFolder();
    const name = dir.name.charAt(0).toUpperCase() + dir.name.slice(1);
    const id = W.newId();
    await update((l) => [...l, { id, name, dir }], { id, sel: "input" });
    say(`Added "${name}". Rename it if you like.`);
  } catch (e) {
    if (e.name !== "AbortError") say(`Couldn't use that folder: ${e.message}`, "error");
  }
};

$("saveSub").onclick = async () => {
  await chrome.storage.sync.set({ downloadSubfolder: $("subfolder").value.trim() });
  $("subStatus").textContent = "Saved";
  setTimeout(() => ($("subStatus").textContent = ""), 1500);
  render();
};

$("shortcuts").onclick = () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" });

render();
