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
  };
})();
