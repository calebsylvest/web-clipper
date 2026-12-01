// End-to-end check in Chrome for Testing (Playwright's Chromium) with the extension loaded unpacked.
// Usage: npm run test:browser [-- <screenshot dir>]
//
// The folder picker is a native dialog, so the test stands in Origin Private File System folders
// for real ones: they are the same FileSystemDirectoryHandle type, stored and written the same way.
// The popup is opened as a tab (popup.html?tab=<id>, the same path the "Clip selection" menu falls
// back to); a test-only copy of the manifest grants the local test server's host, since no toolbar
// click grants activeTab here.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shots = resolve(process.argv[2] || join(tmpdir(), "web-clipper-shots"));
mkdirSync(shots, { recursive: true });

// Test copy of the extension.
const ext = mkdtempSync(join(tmpdir(), "web-clipper-ext-"));
for (const p of ["manifest.json", "popup.html", "options.html", "save.html", "src", "vendor"]) cpSync(join(root, p), join(ext, p), { recursive: true });
const manifest = JSON.parse(readFileSync(join(ext, "manifest.json"), "utf8"));
manifest.host_permissions = ["http://127.0.0.1/*"];
writeFileSync(join(ext, "manifest.json"), JSON.stringify(manifest, null, 2));

const server = createServer((req, res) => {
  const name = req.url.split("?")[0].replace(/^\/+/, "") || "article.html";
  try {
    const body = readFileSync(join(root, "tests/fixtures", name.replace(/[^\w.-]/g, "")));
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(body);
  } catch {
    res.writeHead(204).end(); // the fixture's image and favicon: not part of the test
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const profile = mkdtempSync(join(tmpdir(), "web-clipper-profile-"));
const ctx = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  headless: true,
  viewport: { width: 900, height: 700 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});

const errors = [];
const watch = (page, label) => {
  page.on("console", (m) => m.type() === "error" && errors.push(`${label}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
  return page;
};
ctx.on("page", (p) => watch(p, "page"));

let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker");
const id = new URL(sw.url()).host;
const extUrl = (p) => `chrome-extension://${id}/${p}`;

let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(e.message).split("\n").join("\n     ")}`);
  }
}

// Helpers that run inside an extension page.
const opfsHelpers = `
  window.__dir = async (path) => {
    let d = await navigator.storage.getDirectory();
    for (const part of path.split("/")) d = await d.getDirectoryHandle(part, { create: true });
    return d;
  };
  window.__files = async (name) => {
    const d = await window.__dir(name);
    const out = {};
    for await (const [n, h] of d.entries()) out[n] = await (await h.getFile()).text();
    return out;
  };
`;
async function extPage(path) {
  const p = await ctx.newPage();
  await p.goto(extUrl(path));
  await p.evaluate(opfsHelpers);
  return p;
}
// Type like a person: click, select all, real keystrokes, Enter. (page.fill skips key events,
// which hid the 0.2.0 bug where a keydown handler swallowed every key in Settings.)
async function typeInto(p, sel, text) {
  await p.click(sel);
  await p.keyboard.press("ControlOrMeta+A");
  await p.keyboard.type(text);
  assert.equal(await p.inputValue(sel), text, `typed text landed in ${sel}`);
  await p.keyboard.press("Enter");
}

// Wait until destination i has field === value in storage; on timeout, say what's stored.
async function savedAs(i, field, value) {
  try {
    await opts.waitForFunction(([i, f, v]) => WebClipper.getDestinations().then((l) => l[i] && l[i][f] === v), [i, field, value], { timeout: 5000 });
  } catch {
    const now = await opts.evaluate(() => WebClipper.getDestinations().then((l) => l.map((d) => [d.name, d.label])));
    throw new Error(`destination ${i + 1} ${field} never became ${JSON.stringify(value)}; stored: ${JSON.stringify(now)}`);
  }
}

async function files(p, dir) {
  await p.evaluate(opfsHelpers);
  return p.evaluate((d) => window.__files(d), dir);
}
const stored = (p) => p.evaluate(() => WebClipper.getDestinations().then((l) => l.map((d) => ({ name: d.name, dir: d.dir && d.dir.name }))));

// 1. Migration: a 0.1.0 profile with a single folder saved under "folder".
const bench = await extPage("save.html"); // loads storage.js; with nothing pending it touches no data
await bench.evaluate(async () => {
  const dir = await window.__dir("library-inbox");
  await new Promise((res, rej) => {
    const open = indexedDB.open("web-clipper", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("handles");
    open.onsuccess = () => {
      const tx = open.result.transaction("handles", "readwrite");
      tx.objectStore("handles").put(dir, "folder");
      tx.oncomplete = () => (open.result.close(), res());
      tx.onerror = () => rej(tx.error);
    };
  });
});

const opts = await extPage("options.html");
await opts.evaluate(() => {
  // Stand-in for the native folder picker: returns the OPFS folder named in window.__next.
  window.showDirectoryPicker = async () => window.__dir(window.__next);
});
await opts.reload();
await opts.evaluate(opfsHelpers);
await opts.evaluate(() => (window.showDirectoryPicker = async () => window.__dir(window.__next)));

await test("migration: old folder becomes the first destination, Inbox", async () => {
  await opts.waitForSelector("#dests li");
  assert.deepEqual(await stored(opts), [{ name: "Inbox", dir: "library-inbox" }]);
  assert.equal(await opts.locator("#dests li .path").first().textContent(), "library-inbox/");
  assert.ok(await opts.locator("#dests li .delete").first().isDisabled(), "can't delete the last destination");
});

await test("settings: add, rename, reorder, delete", async () => {
  await opts.evaluate(() => (window.__next = "jobs"));
  await opts.click("#add");
  await opts.waitForFunction(() => document.querySelectorAll("#dests li").length === 2);
  await opts.evaluate(() => (window.__next = "scratch"));
  await opts.click("#add");
  await opts.waitForFunction(() => document.querySelectorAll("#dests li").length === 3);
  assert.deepEqual((await stored(opts)).map((d) => d.name), ["Inbox", "Jobs", "Scratch"]);

  await typeInto(opts, "#dests li:nth-child(3) input.name", "Temp");
  await opts.waitForFunction(async () => (await WebClipper.getDestinations())[2].name === "Temp");

  await opts.click("#dests li:nth-child(3) .up");
  await opts.waitForFunction(async () => (await WebClipper.getDestinations())[1].name === "Temp");
  assert.deepEqual((await stored(opts)).map((d) => d.name), ["Inbox", "Temp", "Jobs"]);

  // Change a folder in place.
  await opts.evaluate(() => (window.__next = "scratch-2"));
  await opts.click("#dests li:nth-child(2) .choose");
  await opts.waitForFunction(async () => (await WebClipper.getDestinations())[1].dir.name === "scratch-2");

  await opts.click("#dests li:nth-child(2) .delete");
  await opts.waitForFunction(() => document.querySelectorAll("#dests li").length === 2);
  assert.deepEqual(await stored(opts), [
    { name: "Inbox", dir: "library-inbox" },
    { name: "Jobs", dir: "jobs" },
  ]);
  // Survives a reload.
  await opts.reload();
  await opts.waitForSelector("#dests li");
  assert.deepEqual(await opts.locator("#dests li input.name").evaluateAll((els) => els.map((e) => e.value)), ["Inbox", "Jobs"]);
  await opts.locator("body").screenshot({ path: join(shots, "settings.png") });
});

await test("settings: typing works in every name and Shown as field, right after Add too, and survives a reload", async () => {
  await opts.evaluate(opfsHelpers); // the last test reloaded the page
  await opts.evaluate(() => (window.showDirectoryPicker = async () => window.__dir(window.__next)));
  await opts.evaluate(() => (window.__next = "typing-check"));
  await opts.click("#add");
  await opts.waitForFunction(() => document.querySelectorAll("#dests li").length === 3);
  // Add focuses the new name field: type straight away, no click.
  assert.equal(await opts.evaluate(() => document.activeElement.matches("#dests li:nth-child(3) input.name")), true);
  await opts.keyboard.press("ControlOrMeta+A");
  await opts.keyboard.type("Typed right away");
  assert.equal(await opts.inputValue("#dests li:nth-child(3) input.name"), "Typed right away");
  await opts.keyboard.press("Enter");
  await opts.waitForFunction(async () => (await WebClipper.getDestinations())[2].name === "Typed right away");
  const want = [
    ["Inbox one", "first/label/"],
    ["Jobs two", "second/label/"],
    ["Third", "third/label/"],
  ];
  for (const [i, [name, label]] of want.entries()) {
    await typeInto(opts, `#dests li:nth-child(${i + 1}) input.name`, name);
    await savedAs(i, "name", name);
    await typeInto(opts, `#dests li:nth-child(${i + 1}) input.label`, label);
    await savedAs(i, "label", label);
  }
  await opts.reload();
  await opts.evaluate(opfsHelpers);
  await opts.evaluate(() => (window.showDirectoryPicker = async () => window.__dir(window.__next)));
  await opts.waitForSelector("#dests li");
  assert.deepEqual(
    await opts.locator("#dests li").evaluateAll((lis) => lis.map((li) => [li.querySelector("input.name").value, li.querySelector("input.label").value])),
    want
  );
  // Put things back for the popup tests.
  await opts.click("#dests li:nth-child(3) .delete");
  await opts.waitForFunction(() => document.querySelectorAll("#dests li").length === 2);
  for (const [i, name] of ["Inbox", "Jobs"].entries()) {
    await typeInto(opts, `#dests li:nth-child(${i + 1}) input.name`, name);
    await savedAs(i, "name", name);
    await opts.click(`#dests li:nth-child(${i + 1}) input.label`);
    await opts.keyboard.press("ControlOrMeta+A");
    await opts.keyboard.press("Backspace");
    await opts.keyboard.press("Enter");
    await savedAs(i, "label", "");
  }
});

// 2. Popup against the sample article.
const article = await ctx.newPage();
await article.goto(`${base}/article.html`);
const tabId = await opts.evaluate(async (url) => (await chrome.tabs.query({ url: url + "*" }))[0].id, `${base}/article.html`);

async function openPopup() {
  const p = await ctx.newPage();
  await p.setViewportSize({ width: 380, height: 520 });
  await p.goto(extUrl(`popup.html?tab=${tabId}`));
  await p.waitForSelector("#dests button.dest");
  return p;
}

await test("popup, no selection: one button per destination, in order; whole page as before", async () => {
  const p = await openPopup();
  assert.deepEqual(await p.locator("button.dest .name").allTextContents(), ["Inbox", "Jobs"]);
  assert.deepEqual(await p.locator("button.dest .folder").allTextContents(), ["library-inbox/", "jobs/"]);
  assert.ok(await p.locator("#scope").isHidden(), "no selection toggle");
  assert.match(await p.textContent("#meta"), /Ada Lovelace, Grace Hopper · 2026-03-14 · Example Journal · \d+ words · article view/);
  await p.locator("body").screenshot({ path: join(shots, "popup-no-selection.png") });
  await p.click("button.dest >> nth=1"); // Jobs
  await p.waitForFunction(() => /Saved to Jobs/.test(document.querySelector("#status").textContent));
  const jobs = await files(opts, "jobs");
  assert.deepEqual(Object.keys(jobs), ["The Quiet Art of Note-Taking.md"]);
  const md = jobs["The Quiet Art of Note-Taking.md"];
  assert.match(md, /\nchannel: clip\ntier: saved\n/);
  assert.doesNotMatch(md, /\nclip:/);
  assert.match(md, /Most notes are written in a hurry/);
  assert.match(md, /Review them \*\*weekly\*\*/);
  assert.deepEqual(await files(opts, "library-inbox"), {}, "nothing in Inbox");
});

await test("popup, with a selection: defaults to Selection only, saves just that to Inbox via key 1", async () => {
  await article.evaluate(() => {
    const r = document.createRange();
    r.setStartBefore(document.querySelector("article h2"));
    r.setEndAfter(document.querySelector("blockquote"));
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  const p = await openPopup();
  assert.ok(await p.locator("#scope").isVisible());
  assert.match(await p.textContent("#selInfo"), /^Selection · \d+ words$/);
  assert.ok(await p.isChecked("#scopeSel"));
  await p.fill("#why", "Good line on writing for a stranger.");
  await p.locator("body").screenshot({ path: join(shots, "popup-selection.png") });
  await p.locator("#title").blur();
  await p.evaluate(() => document.activeElement.blur());
  await p.keyboard.press("1");
  await p.waitForFunction(() => /Saved to Inbox/.test(document.querySelector("#status").textContent));
  const md = (await files(opts, "library-inbox"))["The Quiet Art of Note-Taking.md"];
  assert.ok(md, "file written to Inbox");
  assert.match(md, /^---\ntitle: "The Quiet Art of Note-Taking"\nurl: "https:\/\/journal\.example\.com\/essays\/quiet-art-of-note-taking"\n/);
  assert.match(md, /\nchannel: clip\nclip: selection\ntier: annotated\nwhy: "Good line on writing for a stranger\."\n/);
  assert.match(md, /\n## Write for the stranger\n/);
  // Links resolve against the page's real address (the test server here).
  assert.match(md, /\[see our piece on linking notes\]\(http:\/\/127\.0\.0\.1:\d+\/essays\/linking-notes\)/);
  assert.match(md, /\n> The palest ink is better than the best memory\.\n$/);
  assert.doesNotMatch(md, /Most notes are written|Keep notes short/);
});

await test("popup, with a selection: Whole page toggle clips everything, never overwrites", async () => {
  const p = await openPopup();
  await p.click("label[for=scopePage]");
  await p.click("button.dest >> nth=0");
  await p.waitForFunction(() => /Saved to Inbox/.test(document.querySelector("#status").textContent));
  const inbox = await files(opts, "library-inbox");
  assert.deepEqual(Object.keys(inbox).sort(), ["The Quiet Art of Note-Taking 2.md", "The Quiet Art of Note-Taking.md"]);
  const md = inbox["The Quiet Art of Note-Taking 2.md"];
  assert.doesNotMatch(md, /\nclip:/);
  assert.match(md, /Most notes are written in a hurry/);
});

await test("popup: buttons are reachable by Tab and work with Enter", async () => {
  await article.evaluate(() => getSelection().removeAllRanges());
  const p = await openPopup();
  await p.focus("#why");
  await p.keyboard.press("Tab");
  assert.equal(await p.evaluate(() => document.activeElement.querySelector(".name")?.textContent), "Inbox");
  await p.keyboard.press("Tab");
  assert.equal(await p.evaluate(() => document.activeElement.querySelector(".name")?.textContent), "Jobs");
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => /Saved to Jobs/.test(document.querySelector("#status").textContent));
  assert.ok((await files(opts, "jobs"))["The Quiet Art of Note-Taking 2.md"]);
});

// 3. "Shown as" labels: three destinations whose folders are all named "inbox".
await test("labels: 0.2.0 destinations load unchanged, labels default to the folder name", async () => {
  await opts.evaluate(opfsHelpers);
  await opts.evaluate(async () => {
    // Exactly what 0.2.0 stored: { id, name, dir }, no label fields.
    const list = [
      { id: "a1", name: "Inbox", dir: await window.__dir("library/inbox") },
      { id: "b2", name: "Jobs", dir: await window.__dir("job-hunt/inbox") },
      { id: "c3", name: "Garden root", dir: await window.__dir("garden") },
    ];
    await new Promise((res, rej) => {
      const open = indexedDB.open("web-clipper", 1);
      open.onsuccess = () => {
        const tx = open.result.transaction("handles", "readwrite");
        tx.objectStore("handles").put(list, "destinations");
        tx.oncomplete = () => (open.result.close(), res());
        tx.onerror = () => rej(tx.error);
      };
    });
  });
  await opts.reload();
  await opts.evaluate(opfsHelpers);
  await opts.evaluate(() => (window.showDirectoryPicker = async () => window.__dir(window.__next)));
  await opts.waitForSelector("#dests li");
  assert.deepEqual(await stored(opts), [
    { name: "Inbox", dir: "inbox" },
    { name: "Jobs", dir: "inbox" },
    { name: "Garden root", dir: "garden" },
  ]);
  assert.deepEqual(await opts.locator("#dests input.label").evaluateAll((els) => els.map((e) => [e.value, e.placeholder])), [
    ["", "inbox/"],
    ["", "inbox/"],
    ["", "garden/"],
  ]);
  assert.deepEqual(await opts.evaluate(() => WebClipper.getDestinations().then((l) => Promise.all(l.map(WebClipper.folderLabel)))), [
    "inbox/",
    "inbox/",
    "garden/",
  ]);
});

const labels = () => opts.evaluate(() => WebClipper.getDestinations().then((l) => l.map((d) => [d.name, d.dir.name, d.label, d.labelEdited])));

await test("labels: typed label shows; picking a new folder keeps a typed label", async () => {
  await typeInto(opts, "#dests li:nth-child(1) input.label", "library/inbox/");
  await opts.waitForFunction(async () => (await WebClipper.getDestinations())[0].label === "library/inbox/");
  await typeInto(opts, "#dests li:nth-child(2) input.label", "job-hunt/inbox/");
  await opts.waitForFunction(async () => (await WebClipper.getDestinations())[1].label === "job-hunt/inbox/");
  await opts.evaluate(() => (window.__next = "job-hunt/archive/inbox"));
  await opts.click("#dests li:nth-child(2) .choose");
  await opts.waitForFunction(async () => (await WebClipper.getDestinations())[1].dir.name === "inbox" && document.querySelector("#destStatus").textContent.includes("saves to"));
  assert.deepEqual((await labels())[1], ["Jobs", "inbox", "job-hunt/inbox/", true]);
  assert.equal(await opts.inputValue("#dests li:nth-child(2) input.label"), "job-hunt/inbox/");
});

await test("labels: a new folder inside another destination's folder suggests parent/folder/", async () => {
  await opts.evaluate(() => (window.__next = "garden/inbox"));
  await opts.click("#add");
  await opts.waitForFunction(() => document.querySelectorAll("#dests li").length === 4);
  assert.deepEqual((await labels())[3], ["Inbox", "inbox", "garden/inbox/", false]);
  // Untyped suggestion follows the folder when it changes; with no known parent it falls back to the name.
  await opts.evaluate(() => (window.__next = "elsewhere/inbox"));
  await opts.click("#dests li:nth-child(4) .choose");
  await opts.waitForFunction(async () => (await WebClipper.getDestinations())[3].label === "");
  await opts.evaluate(() => (window.__next = "garden/inbox"));
  await opts.click("#dests li:nth-child(4) .choose");
  await opts.waitForFunction(async () => (await WebClipper.getDestinations())[3].label === "garden/inbox/");
  // Drop the "Garden root" helper destination and name the new one.
  await opts.click("#dests li:nth-child(3) .delete");
  await opts.waitForFunction(() => document.querySelectorAll("#dests li").length === 3);
  await typeInto(opts, "#dests li:nth-child(3) input.name", "Garden");
  await opts.waitForFunction(async () => (await WebClipper.getDestinations())[2].name === "Garden");
  assert.deepEqual(await labels(), [
    ["Inbox", "inbox", "library/inbox/", true],
    ["Jobs", "inbox", "job-hunt/inbox/", true],
    ["Garden", "inbox", "garden/inbox/", false],
  ]);
  await opts.locator("body").screenshot({ path: join(shots, "settings-labels.png") });
});

await test("labels: popup shows each label, and each button saves to its own inbox", async () => {
  const p = await openPopup();
  assert.deepEqual(await p.locator("button.dest .name").allTextContents(), ["Inbox", "Jobs", "Garden"]);
  assert.deepEqual(await p.locator("button.dest .folder").allTextContents(), ["library/inbox/", "job-hunt/inbox/", "garden/inbox/"]);
  await p.locator("body").screenshot({ path: join(shots, "popup-labels.png") });
  await p.click("button.dest >> nth=2");
  await p.waitForFunction(() => /Saved to Garden/.test(document.querySelector("#status").textContent));
  assert.deepEqual(Object.keys(await files(opts, "garden/inbox")), ["The Quiet Art of Note-Taking.md"]);
  assert.deepEqual(await files(opts, "library/inbox"), {});
});

await test("background: service worker running with the context menu API", async () => {
  assert.equal(await sw.evaluate(() => typeof chrome.contextMenus.onClicked.addListener), "function");
});

await new Promise((r) => setTimeout(r, 300));
await test("no console errors", async () => assert.deepEqual(errors, []));

await ctx.close();
server.close();
rmSync(ext, { recursive: true, force: true });
rmSync(profile, { recursive: true, force: true });
console.log(`\nscreenshots: ${shots}`);
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
