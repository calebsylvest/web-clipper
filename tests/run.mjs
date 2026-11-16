// Runs the extension's extraction and Markdown code against fixture pages in jsdom.
// Usage: npm test            (fixtures + assertions)
//        node tests/run.mjs path/to/page.html https://original.url/   (print the Markdown for any saved page)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(join(root, p), "utf8");

// Page context: what chrome.scripting.executeScript injects.
function extract(html, url) {
  const dom = new JSDOM(html, { url, runScripts: "outside-only" });
  dom.window.eval(src("vendor/Readability.js"));
  return dom.window.eval(src("src/extract.js"));
}

// Popup context: Turndown and markdown.js.
const popup = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" });
for (const f of ["vendor/turndown.js", "vendor/turndown-plugin-gfm.js", "src/markdown.js"]) popup.window.eval(src(f));
const W = popup.window.WebClipper;

if (process.argv[2]) {
  const data = extract(readFileSync(process.argv[2], "utf8"), process.argv[3] || "https://example.com/");
  const clip = W.buildClip(data);
  console.log(`# file: ${clip.filename}  (${data.mode}, ${clip.words} words)\n`);
  console.log(clip.content);
  process.exit(0);
}

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message.split("\n").join("\n     ")}`);
  }
}

const article = extract(src("tests/fixtures/article.html"), "https://journal.example.com/essays/quiet-art-of-note-taking?utm=x#top");
const clip = W.buildClip(article, { captured: "2026-11-15" });
const annotated = W.buildClip(article, { captured: "2026-11-15", why: 'For the "notes" topic: why matters.' });

test("article: uses Readability (article mode)", () => assert.equal(article.mode, "article"));
test("article: title without site suffix", () => assert.equal(article.title, "The Quiet Art of Note-Taking"));
test("article: canonical URL", () => assert.equal(article.url, "https://journal.example.com/essays/quiet-art-of-note-taking"));
test("article: author", () => assert.match(article.author, /Ada Lovelace/));
test("article: published date normalized", () => assert.equal(article.published, "2026-03-14"));
test("article: site name", () => assert.equal(article.site, "Example Journal"));
test("frontmatter: Library schema, saved tier", () => {
  assert.match(clip.content, /^---\ntitle: "The Quiet Art of Note-Taking"\nurl: "https:\/\/journal\.example\.com\/essays\/quiet-art-of-note-taking"\n/);
  assert.match(clip.content, /\npublished: 2026-03-14\ncaptured: 2026-11-15\nchannel: clip\ntier: saved\n/);
  assert.doesNotMatch(clip.content, /\nwhy:/);
});
test("frontmatter: why sets annotated tier and is escaped", () => {
  assert.match(annotated.content, /\ntier: annotated\nwhy: "For the \\"notes\\" topic: why matters\."\n/);
});
test("markdown: H1 title, headings, quote, lists, emphasis", () => {
  assert.match(clip.content, /\n---\n\n# The Quiet Art of Note-Taking\n/);
  assert.match(clip.content, /\n## Write for the stranger\n/);
  assert.match(clip.content, /\n> The palest ink is better than the best memory\./);
  assert.match(clip.content, /\n- Link them \*generously\*\./);
  assert.match(clip.content, /\*\*weekly\*\*/);
});
test("markdown: table becomes GFM table", () => assert.match(clip.content, /\| Habit \| Cost \| Payoff \|\n\| --- \| --- \| --- \|/));
test("markdown: fenced code block", () => assert.match(clip.content, /```(markdown)?\n## Idea\n## Source\n## Why it matters\n```/));
test("markdown: links and images absolute", () => {
  assert.match(clip.content, /\]\(https:\/\/journal\.example\.com\/essays\/linking-notes\)/);
  assert.match(clip.content, /!\[An open notebook\]\(https:\/\/journal\.example\.com\/img\/notebook\.jpg\)/);
});
test("markdown: page chrome removed", () => {
  assert.doesNotMatch(clip.content, /Trending|Celebrity|Subscribe|Privacy|tracking/);
});
test("markdown: no triple blank lines or trailing spaces", () => {
  assert.doesNotMatch(clip.content, /\n{3,}/);
  assert.doesNotMatch(clip.content, /[ \t]+\n/);
});

const landing = extract(src("tests/fixtures/landing.html"), "https://acme.example/");
const landingClip = W.buildClip(landing, { captured: "2026-11-15" });
test("non-article: falls back to full page", () => assert.equal(landing.mode, "page"));
test("non-article: keeps content, drops script and form", () => {
  assert.match(landingClip.content, /Acme Sync keeps your files in step\./);
  assert.match(landingClip.content, /\[Start free\]\(https:\/\/acme\.example\/signup\)/);
  assert.doesNotMatch(landingClip.content, /window\.x|Join/);
});
test("non-article: description and site from meta", () => {
  assert.equal(landing.description, "Sync files across every device.");
  assert.equal(landing.site, "acme.example");
});

test("filename: Library-safe", () => {
  assert.equal(W.filenameFor("274  Your AI Is Updating Itself. Are You Supervising It?"), "274 Your AI Is Updating Itself. Are You Supervising It.md");
  assert.equal(W.filenameFor("4 AI Side Hustles Paying $2,000-$12,000/Month"), "4 AI Side Hustles Paying 2 000- 12 000 Month.md");
  assert.equal(W.filenameFor("Thread by @lennysan"), "Thread by lennysan.md");
  assert.equal(W.filenameFor("   "), "Untitled.md");
  assert.ok(W.filenameFor("x".repeat(300)).length <= 123);
});

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
