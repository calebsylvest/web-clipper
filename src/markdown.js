// Turns extracted page data into a Markdown file. Depends on the TurndownService and
// turndownPluginGfm globals from vendor/. Loaded by the popup and by tests/run.mjs.
(function (root) {
  function htmlToMarkdown(html) {
    const td = new TurndownService({
      headingStyle: "atx",
      codeBlockStyle: "fenced",
      bulletListMarker: "-",
      emDelimiter: "*",
      hr: "---",
    });
    td.use(turndownPluginGfm.gfm);
    td.remove(["script", "style", "noscript"]);
    // Turndown pads bullets to "-   item"; use the common "- item" / "1. item" spacing.
    td.addRule("listItem", {
      filter: "li",
      replacement: (content, node) => {
        const parent = node.parentNode;
        let prefix = "- ";
        if (parent.nodeName === "OL") {
          const start = parseInt(parent.getAttribute("start") || "1", 10);
          prefix = `${start + Array.prototype.indexOf.call(parent.children, node)}. `;
        }
        const indent = " ".repeat(prefix.length);
        content = content.replace(/^\n+/, "").replace(/\n+$/, "\n").replace(/\n/gm, "\n" + indent);
        return prefix + content + (node.nextSibling && !/\n$/.test(content) ? "\n" : "");
      },
    });
    // Images without a source would become ![]() noise.
    td.addRule("skipEmptyImages", {
      filter: (node) => node.nodeName === "IMG" && !node.getAttribute("src"),
      replacement: () => "",
    });
    return td
      .turndown(html || "")
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  // YAML double-quoted strings share JSON's escaping, so JSON.stringify is a safe encoder.
  const q = (v) => JSON.stringify(String(v));

  function localDate(d = new Date()) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // Library naming: keep the title, drop characters that break filenames or wiki-links
  // (? $ , @ plus path and shell characters), collapse spaces.
  function filenameFor(title) {
    const base = String(title || "Untitled")
      .replace(/[\\/:*?"<>|$,@#%{}\[\]^`~]/g, " ")
      .replace(/[\u0000-\u001f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\.+/, "")
      .slice(0, 120)
      .trim();
    return (base || "Untitled") + ".md";
  }

  const wordCount = (md) => md.split(/\s+/).filter(Boolean).length;

  // Field names follow the Library's raw-capture schema (library/CLAUDE.md §Frontmatter).
  // opts.selection: clip only the highlighted text (data.selectionHtml), marked `clip: selection`.
  function buildClip(data, opts = {}) {
    const title = (opts.title || data.title || "Untitled").trim();
    const why = (opts.why || "").trim();
    const selection = Boolean(opts.selection && data.selectionHtml);
    const fields = [
      ["title", title],
      ["url", data.url],
      ["author", data.author],
      ["published", data.published],
      ["captured", opts.captured || localDate()],
      ["channel", "clip"],
      ["clip", selection ? "selection" : ""],
      ["tier", why ? "annotated" : "saved"],
      ["why", why],
      ["site", data.site],
      ["description", data.description],
    ];
    const yaml = fields
      .filter(([, v]) => v)
      .map(([k, v]) => (k === "channel" || k === "clip" || k === "tier" || /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${k}: ${v}` : `${k}: ${q(v)}`))
      .join("\n");
    const body = htmlToMarkdown(selection ? data.selectionHtml : data.html);
    const content = `---\n${yaml}\n---\n\n# ${title}\n\n${body}\n`;
    return { filename: filenameFor(title), content, words: wordCount(body), selection };
  }

  root.WebClipper = Object.assign(root.WebClipper || {}, { htmlToMarkdown, buildClip, filenameFor, localDate, wordCount });
})(typeof globalThis !== "undefined" ? globalThis : this);
