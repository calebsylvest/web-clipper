// Injected into the page after vendor/Readability.js. The value of the final expression is
// returned to the popup by chrome.scripting.executeScript, so it must stay a plain object.
(() => {
  const doc = document;
  const clean = (s) => (s == null ? "" : String(s).replace(/\s+/g, " ").trim());

  const meta = (...selectors) => {
    for (const sel of selectors) {
      const v = clean(doc.querySelector(sel)?.getAttribute("content"));
      if (v) return v;
    }
    return "";
  };

  // JSON-LD: find the first Article-like (or any) node, searching arrays and @graph.
  const ldNodes = [];
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const walk = (n) => {
        if (Array.isArray(n)) return n.forEach(walk);
        if (n && typeof n === "object") {
          ldNodes.push(n);
          if (n["@graph"]) walk(n["@graph"]);
        }
      };
      walk(JSON.parse(s.textContent));
    } catch (_) {
      /* malformed JSON-LD is common; ignore it */
    }
  }
  const types = (n) => [].concat(n["@type"] || []).map(String);
  const ld =
    ldNodes.find((n) => types(n).some((t) => /Article|BlogPosting|Report|Review/i.test(t))) ||
    ldNodes.find((n) => n.headline || n.datePublished) ||
    {};
  const ldAuthor = (() => {
    const names = [].concat(ld.author || []).map((a) => (typeof a === "string" ? a : a && a.name)).filter(Boolean);
    return clean(names.join(", "));
  })();

  const toDate = (v) => {
    v = clean(v);
    if (!v) return "";
    const m = v.match(/^(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
    const d = new Date(v);
    return isNaN(d) ? "" : d.toISOString().slice(0, 10);
  };

  const canonical = doc.querySelector('link[rel="canonical"]')?.href || "";
  const url = /^https?:/.test(canonical) ? canonical : location.href.replace(/#.*$/, "");

  // Readability mutates the document it is given, so it works on a clone.
  let article = null;
  try {
    article = new Readability(doc.cloneNode(true), { keepClasses: false }).parse();
  } catch (_) {
    article = null;
  }

  let html = "";
  let mode = "article";
  if (article && article.content && clean(article.textContent).length >= 200) {
    html = article.content;
  } else {
    // Not article-like: keep the whole body, minus things that never belong in Markdown.
    mode = "page";
    const body = doc.body.cloneNode(true);
    body.querySelectorAll("script, style, noscript, template, iframe, svg, canvas, form, button").forEach((e) => e.remove());
    body.querySelectorAll("[href]").forEach((e) => e.setAttribute("href", e.href));
    body.querySelectorAll("img[src]").forEach((e) => e.setAttribute("src", e.src));
    html = body.innerHTML;
  }

  // The highlighted text, if any, as HTML. Range.cloneContents drops the ancestors the range
  // starts inside, so a selection within a list item, quote, code block, heading or link would
  // lose its shape; re-wrap it in shallow copies of those ancestors.
  const selection = (() => {
    const sel = doc.getSelection && doc.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !clean(sel.toString())) return null;
    const KEEP = /^(A|B|STRONG|I|EM|CODE|PRE|BLOCKQUOTE|Q|UL|OL|LI|H[1-6]|TABLE|THEAD|TBODY|TR|S|DEL|SUP|SUB)$/;
    const box = doc.createElement("div");
    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i);
      let node = doc.createElement("div");
      node.appendChild(range.cloneContents());
      let anc = range.commonAncestorContainer;
      if (anc.nodeType !== 1) anc = anc.parentNode;
      for (; anc && anc !== doc.body && anc.nodeType === 1; anc = anc.parentNode) {
        if (!KEEP.test(anc.nodeName)) continue;
        const wrap = anc.cloneNode(false);
        while (node.firstChild) wrap.appendChild(node.firstChild);
        node = doc.createElement("div");
        node.appendChild(wrap);
      }
      while (node.firstChild) box.appendChild(node.firstChild);
    }
    box.querySelectorAll("script, style, noscript, template, iframe, svg, canvas, form, button").forEach((e) => e.remove());
    const abs = (e, attr) => {
      try {
        e.setAttribute(attr, new URL(e.getAttribute(attr), doc.baseURI).href);
      } catch (_) {
        /* leave unparseable URLs as they are */
      }
    };
    box.querySelectorAll("[href]").forEach((e) => abs(e, "href"));
    box.querySelectorAll("img[src]").forEach((e) => abs(e, "src"));
    return { html: box.innerHTML, text: clean(sel.toString()) };
  })();

  return {
    url,
    title: clean(article?.title) || meta('meta[property="og:title"]', 'meta[name="twitter:title"]') || clean(ld.headline) || clean(doc.title) || "Untitled",
    author: clean(article?.byline) || ldAuthor || meta('meta[name="author"]', 'meta[property="article:author"]'),
    published: toDate(
      article?.publishedTime ||
        ld.datePublished ||
        meta('meta[property="article:published_time"]', 'meta[name="date"]', 'meta[name="publish-date"]') ||
        doc.querySelector("time[datetime]")?.getAttribute("datetime")
    ),
    site: clean(article?.siteName) || meta('meta[property="og:site_name"]') || location.hostname.replace(/^www\./, ""),
    description: clean(article?.excerpt) || meta('meta[name="description"]', 'meta[property="og:description"]'),
    lang: clean(article?.lang || doc.documentElement.lang),
    mode,
    html,
    selectionHtml: selection ? selection.html : "",
  };
})();
