# Web Clipper

A Chrome extension that saves the readable content and properties of a web page as a Markdown file, straight into a folder you choose.

- **Content:** the page is simplified with [Readability](https://github.com/mozilla/readability), the library behind Firefox Reader View and similar to Chrome's Reading Mode, then converted to Markdown with [Turndown](https://github.com/mixmark-io/turndown) (GitHub-flavored: tables, strikethrough). Pages that aren't article-like (landing pages, docs indexes) fall back to the whole page body, minus scripts, forms and embeds.
- **Properties:** title, canonical URL, author, published date, site and description, from Readability, JSON-LD, Open Graph and meta tags.
- **Images** stay linked to their original URLs.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick this folder.
3. Pin **Web Clipper** to the toolbar.
4. In the extension's **Settings**, click **Choose folder…** and pick where clips go, e.g. `~/Code/library/inbox`.

Requires Chrome 122 or later.

## Use

Click the toolbar icon or press **Alt+Shift+C**. The popup shows the detected title (editable), author, date, site and word count. Add an optional **Why**, then **Save** (or ⌘/Ctrl+Enter).

Files are named after the title with characters like `? $ , @ /` removed. An existing file is never overwritten; a new one gets ` 2`, ` 3`… appended.

### Saving outside Downloads

Chrome only lets extensions write outside `~/Downloads` through a folder you grant access to, so the folder is chosen in Settings rather than typed as a path. Chrome shows the folder's name, not its full path. After a browser restart it may ask you to confirm access once: the clip opens in a tab with an **Allow and save** button. Picking **Allow on every visit** in Chrome's prompt stops that.

With no folder set, or if access is declined, clips go to `~/Downloads/web-clipper/` (the subfolder is configurable).

## File format

Frontmatter follows the Library's raw-capture schema (`~/Code/library/CLAUDE.md` §Frontmatter), so clips need no fixing up at intake:

```yaml
---
title: "The Quiet Art of Note-Taking"
url: "https://journal.example.com/essays/quiet-art-of-note-taking"
author: "Ada Lovelace, Grace Hopper"
published: 2026-03-14
captured: 2026-11-15
channel: clip
tier: annotated          # "saved" when Why is empty
why: "Your note, verbatim"
site: "Example Journal"
description: "Why the best notes are written for a future reader."
---

# The Quiet Art of Note-Taking

…content…
```

Empty fields are left out.

## Can't clip

Chrome blocks extensions on `chrome://` pages, the Chrome Web Store and the built-in PDF viewer. Pages behind a login clip fine, since the extension reads the tab you're looking at.

## Develop

No build step: the extension runs straight from this folder. After editing, click the reload icon on the extension's card in `chrome://extensions`.

```
manifest.json        MV3 manifest
popup.html           toolbar popup
options.html         settings (folder, fallback subfolder)
save.html            finishes a save when folder access needs re-confirming
src/extract.js       injected into the page: Readability + metadata
src/markdown.js      HTML → Markdown, frontmatter, filename
src/storage.js       folder handle (IndexedDB), writing, Downloads fallback
vendor/              Readability 0.6.0, Turndown 7.2.5, turndown-plugin-gfm 1.0.2 (licenses in vendor/licenses/)
tests/               jsdom harness and fixture pages
```

Tests run the same extraction and Markdown code in jsdom:

```sh
npm install
npm test                                        # fixtures + assertions
node tests/run.mjs saved-page.html https://url  # print the Markdown for any saved page
```
