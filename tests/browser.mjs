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
  window.__dir = async (name) => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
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

  await opts.fill("#dests li:nth-child(3) input.name", "Temp");
  await opts.press("#dests li:nth-child(3) input.name", "Enter");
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
