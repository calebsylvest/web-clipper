# Web Clipper

A Chrome extension that saves the readable content and properties of a web page, or just the text you highlight, as a Markdown file, straight into one of the folders you set up.

- **Content:** the page is simplified with [Readability](https://github.com/mozilla/readability), the library behind Firefox Reader View and similar to Chrome's Reading Mode, then converted to Markdown with [Turndown](https://github.com/mixmark-io/turndown) (GitHub-flavored: tables, strikethrough). Pages that aren't article-like (landing pages, docs indexes) fall back to the whole page body, minus scripts, forms and embeds.
- **Properties:** title, canonical URL, author, published date, site and description, from Readability, JSON-LD, Open Graph and meta tags.
- **Images** stay linked to their original URLs.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick this folder.
3. Pin **Web Clipper** to the toolbar.
4. In the extension's **Settings**, under **Save to**, give the **Inbox** destination a folder (e.g. `~/Code/library/inbox`) and add any others with **Add destination…** (e.g. **Jobs** → `~/Code/job-hunt/inbox`).

Requires Chrome 122 or later (127 or later for the right-click menu to open the toolbar popup; older versions open it in a small window).

## Use

Click the toolbar icon or press **Alt+Shift+C**. The popup shows the detected title (editable), author, date, site and word count. Add an optional **Why**, then click the destination to save to. Each destination is one button, in the order set in Settings. Keyboard: **Tab** to a button and **Enter**; **1**–**9** save to that destination when you're not typing in a field; ⌘/Ctrl+Enter saves to the first.

Files are named after the title with characters like `? $ , @ /` removed. An existing file is never overwritten; a new one gets ` 2`, ` 3`… appended.

### Destinations

Settings → **Save to** lists the destinations: each has a **Button name** (left side of its button), a **Shown as** label (right side) and a folder. Edit either text in place, **Change…** the folder, reorder with ↑ ↓, or **Delete** it (the folder and its files are untouched). There's always at least one. Upgrading from 0.1.0 turns the old single save folder into the first destination, named **Inbox**; destinations made in 0.2.0 carry over as they are.

**Shown as** is for telling apart folders with the same name, e.g. several projects' `inbox` folders as `library/inbox/`, `job-hunt/inbox/`. Left empty, it shows the folder's name. When you pick a folder inside another destination's folder, it's suggested as `parent/folder/`; Chrome doesn't reveal parents otherwise. A label you typed is kept when you change the folder.

### Clip only a selection

Highlight text on the page, then open the clipper (or right-click the highlight and pick **Clip selection**). The popup shows **Selection · N words** and a **Selection only / Whole page** toggle, set to the selection. A selection clip keeps the page's title, URL and other properties, converts the highlighted HTML with the same converter (links, lists, quotes, code and headings keep their shape), and adds `clip: selection` to the frontmatter. With nothing highlighted, the clipper works as before.

### Saving outside Downloads

Chrome only lets extensions write outside `~/Downloads` through a folder you grant access to, so folders are chosen in Settings rather than typed as paths. Chrome shows a folder's name, not its full path, so a button shows `inbox/` unless you set its **Shown as** label. After a browser restart it may ask you to confirm access once: the clip opens in a tab with an **Allow and save** button. Picking **Allow on every visit** in Chrome's prompt stops that.

A destination with no folder, or one whose access is declined, saves to `~/Downloads/web-clipper/` (the subfolder is configurable).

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
clip: selection          # only on selection clips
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
options.html         settings (destinations, fallback subfolder)
save.html            finishes a save when folder access needs re-confirming
src/background.js    right-click "Clip selection" menu
src/extract.js       injected into the page: Readability + metadata + selection
src/markdown.js      HTML → Markdown, frontmatter, filename
src/storage.js       destinations and folder handles (IndexedDB), writing, Downloads fallback
vendor/              Readability 0.6.0, Turndown 7.2.5, turndown-plugin-gfm 1.0.2 (licenses in vendor/licenses/)
tests/               jsdom harness, browser test and fixture pages
```

Tests run the same extraction and Markdown code in jsdom, and the whole extension in Chrome for Testing:

```sh
npm install
npm test                                        # fixtures + assertions (jsdom)
npm run test:browser -- /tmp/shots              # extension loaded unpacked in Playwright's Chromium; screenshots to /tmp/shots
node tests/run.mjs saved-page.html https://url  # print the Markdown for any saved page
```

The browser test needs Playwright's Chromium (`npx playwright install chromium`). It uses Origin Private File System folders in place of the native folder picker, and opens the popup as a tab.
