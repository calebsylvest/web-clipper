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

// Saves are queued so quick edits (Tab from one field to the next) can't overwrite each other.
let queue = Promise.resolve();
function update(fn, focus, { rerender = true } = {}) {
  queue = queue.then(async () => {
    const list = await W.getDestinations();
    const next = await fn(list.slice());
    if (!next) return;
    await W.setDestinations(next);
    if (rerender) await render(focus);
  });
  return queue;
}

// Text fields save in place: re-rendering would rebuild the row and drop whatever field
// you've moved on to.
const saveField = (id, patch) => update((l) => l.map((d) => (d.id === id ? { ...d, ...patch } : d)), null, { rerender: false });

// Enter commits a text field (its change event saves it). This must not return false for other
// keys: an on* handler that returns false cancels the event, which blocked all typing in 0.2.0.
function blurOnEnter(input) {
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") input.blur();
  });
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

    const field = (cls, text, input) => {
      const wrap = document.createElement("label");
      wrap.className = `field ${cls}`;
      const span = document.createElement("span");
      span.className = "caption";
      span.textContent = text;
      wrap.append(span, input);
      return wrap;
    };

    const name = document.createElement("input");
    name.type = "text";
    name.className = "name";
    name.value = dest.name;
    name.placeholder = "e.g. Inbox";
    name.onchange = () => {
      const v = name.value.trim();
      if (!v) {
        name.value = dest.name;
        return say("A destination needs a name.", "error");
      }
      dest.name = v;
      saveField(dest.id, { name: v }).then(() => say(`Renamed to "${v}".`));
    };
    blurOnEnter(name);

    // "Shown as": the text on the right of the button. Empty means the folder's own name.
    const label = document.createElement("input");
    label.type = "text";
    label.className = "label";
    label.value = dest.label || "";
    label.placeholder = await W.folderLabel({ ...dest, label: "" });
    label.onchange = () => {
      const v = label.value.trim();
      label.value = v;
      saveField(dest.id, { label: v, labelEdited: Boolean(v) }).then(() =>
        say(v ? `"${dest.name}" button shows "${v}".` : `"${dest.name}" button shows the folder name.`)
      );
    };
    blurOnEnter(label);

    const folder = document.createElement("div");
    folder.className = "folder";
    const caption = document.createElement("span");
    caption.className = "caption";
    caption.textContent = "Folder";
    const code = document.createElement("code");
    code.className = "path";
    code.textContent = dest.dir ? `${dest.dir.name}/` : await W.folderLabel({ dir: null });
    code.title = dest.dir ? "Chrome shows the folder's name only" : "No folder chosen: saves to Downloads";
    folder.append(
      caption,
      code,
      button(dest.dir ? "Change…" : "Choose folder…", `Choose the folder for ${dest.name}`, async () => {
        try {
          const dir = await pickFolder();
          await update(async (l) => {
            const others = l.filter((d) => d.id !== dest.id);
            const cur = l.find((d) => d.id === dest.id);
            const suggested = await W.suggestLabel(dir, others);
            const keep = cur.labelEdited && cur.label;
            const next = keep ? cur.label : suggested === `${dir.name}/` ? "" : suggested;
            return l.map((d) => (d.id === dest.id ? { ...d, dir, label: next, labelEdited: Boolean(keep) } : d));
          });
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

    li.append(num, field("f-name", "Button name", name), field("f-label", "Shown as", label), tools, folder);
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
    await update(
      async (l) => {
        const suggested = await W.suggestLabel(dir, l);
        return [...l, { id, name, dir, label: suggested === `${dir.name}/` ? "" : suggested }];
      },
      { id, sel: "input.name" }
    );
    say(`Added "${name}". Set its button name and what it's shown as if you like.`);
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
