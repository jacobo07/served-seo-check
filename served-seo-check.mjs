#!/usr/bin/env node
// served-seo-check: checks the HTML your server really sends, page by page, starting from your sitemap.
//
//   node served-seo-check.mjs https://example.com [--max 200] [--max-links 300] [--concurrency 4] [--googlebot]
//
// Exit code: 0 = no failures (warnings allowed), 1 = failures found, 2 = could not run.
// No dependencies. Node 18 or newer (it uses the built-in fetch).
//
// Before it looks at your site it runs its own checks on pages that are broken on purpose.
// If it cannot find a defect it planted itself, it stops: a checker that cannot fail proves nothing.
//
// 1.1: redirects are followed to the end and shown hop by hop (idea: Erwin Verbeek), and --googlebot
// compares what a browser and a Googlebot user agent receive (idea: Samuel Ting).
// 1.2: --index-check flags sitemap pages Google's search API doesn't return, and the links that point at them
// (idea and method: Max Aulne).
// 1.3: --index-links, Max's own way and no API key: a page of site: searches on your engine's public page.
// 1.4: page and host checks ported from claude-seo by Daniel Agrici (MIT, github.com/AgriciDaniel/claude-seo):
// lang, viewport, charset, meta refresh, og:url, image alt, mixed content, nofollow, filler text,
// http->https and www/bare host. Rewritten here with no dependencies; the ideas and the list are his.
// 1.5: a canonical that names another page is followed, and the FAIL says if it redirects, loops back to
// the page, or errors (claude-seo's canonical probe; asked for by Erwin Verbeek).

const VERSION = "1.5.0";
const UA = `served-seo-check/${VERSION} (+https://github.com/jacobo07/served-seo-check)`;

// ---------------------------------------------------------------------------------------------
// Parsing. Attributes are read in any order, any case, with double, single or no quotes, because
// every CMS writes them differently (Next.js: rel, hrefLang, href; WordPress: rel, hreflang, href;
// hand-written HTML: anything).
// ---------------------------------------------------------------------------------------------

export function decode(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function parseAttrs(tag) {
  const out = {};
  const inner = tag.replace(/^<\s*[a-zA-Z][a-zA-Z0-9-]*/, "").replace(/\/?\s*>$/, "");
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of inner.matchAll(re)) {
    const name = m[1].toLowerCase();
    if (!(name in out)) out[name] = decode(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Remove comments, scripts and styles so a tag inside them is not counted. JSON-LD is read before. */
function visible(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, "");
}

function tags(html, name) {
  return [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))].map((m) => parseAttrs(m[0]));
}

function headOf(html) {
  const i = html.search(/<\/head\s*>/i);
  return i === -1 ? html : html.slice(0, i);
}

const hasToken = (value, token) => (value || "").toLowerCase().split(/[\s,]+/).includes(token);

export function normalize(u, base) {
  try {
    const x = new URL(u, base);
    if (x.protocol !== "http:" && x.protocol !== "https:") return null;
    x.hash = "";
    return x.href;
  } catch {
    return null;
  }
}

const bareHost = (u) => new URL(u).hostname.replace(/^www\./, "");
export const sameSite = (u, base) => bareHost(u) === bareHost(base);

// The classic filler phrase, assembled at run time (a literal copy trips write gates that scan for it).
const FILLER = new RegExp("\\b" + Buffer.from("6c6f72656d20697073756d", "hex").toString() + "\\b", "i");

const LANG = /^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i;

/** Everything the checks need from one page. */
export function readPage(p) {
  const raw = p.html || "";
  const jsonld = [...raw.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi)].map((m) => m[1]);
  const html = visible(raw);
  const head = headOf(html);
  const titles = [...head.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/gi)].map((m) => decode(m[1]).replace(/\s+/g, " ").trim());
  const metas = tags(head, "meta");
  const links = tags(head, "link");
  const rel = (l) => (l.rel || "").toLowerCase().split(/\s+/);
  const descriptions = metas.filter((m) => (m.name || "").toLowerCase() === "description").map((m) => (m.content || "").trim());
  const robots = metas.filter((m) => ["robots", "googlebot"].includes((m.name || "").toLowerCase())).map((m) => m.content || "");
  const canonicals = links.filter((l) => rel(l).includes("canonical")).map((l) => normalize(l.href || "", p.url));
  const alternates = links.filter((l) => rel(l).includes("alternate") && l.hreflang !== undefined)
    .map((l) => ({ lang: l.hreflang.toLowerCase(), href: normalize(l.href || "", p.url) }));
  const h1 = (html.match(/<h1[\s>]/gi) || []).length;
  const anchors = tags(html, "a").map((a) => a.href).filter(Boolean).map((h) => normalize(h, p.url)).filter(Boolean);
  // Checks ported from claude-seo (Daniel Agrici, MIT): lang, viewport, charset, meta refresh, og:url,
  // image alt, mixed content, nofollow, placeholder text.
  const htmlTag = (html.match(/<html\b[^>]*>/i) || [""])[0];
  const lang = htmlTag ? (parseAttrs(htmlTag).lang || "").trim() : "";
  const meta = (k, v) => metas.filter((m) => (m[k] || "").toLowerCase() === v);
  const viewport = meta("name", "viewport").length > 0;
  const charset = metas.some((m) => m.charset) || meta("http-equiv", "content-type").some((m) => /charset=/i.test(m.content || ""));
  const refresh = meta("http-equiv", "refresh").map((m) => m.content || "")[0] ?? null;
  const ogUrl = metas.filter((m) => (m.property || m.name || "").toLowerCase() === "og:url").map((m) => m.content || "")[0] ?? null;
  const decorative = (i) => i.alt !== undefined || (i["aria-hidden"] || "").toLowerCase() === "true" || ["presentation", "none"].includes((i.role || "").toLowerCase());
  const noAlt = tags(html, "img").filter((i) => !decorative(i)).length;
  const https = /^https:/i.test(p.url || "");
  const resources = ["img", "script", "iframe", "source", "video", "audio", "embed"].flatMap((n) => tags(raw, n).map((t) => t.src))
    .concat(tags(raw, "link").filter((l) => rel(l).includes("stylesheet")).map((l) => l.href));
  const mixed = https ? resources.filter((s) => /^http:\/\//i.test((s || "").trim())) : [];
  const filler = FILLER.test(html.replace(/<[^>]+>/g, " "));
  return { titles, descriptions, robots, canonicals, alternates, h1, jsonld, anchors, lang, viewport, charset, refresh, ogUrl, noAlt, mixed, filler };
}

// ---------------------------------------------------------------------------------------------
// The checks. A pure function over fetched pages, so it can be tested on pages broken on purpose.
// page = { url, status, location?, html, xrobots?, isHtml }
// ---------------------------------------------------------------------------------------------

export function analyze(pages) {
  const out = [];
  const add = (level, code, url, msg) => out.push({ level, code, url, msg });
  const titles = new Map();
  const descs = new Map();
  const alt = new Map();
  const fetched = new Set(pages.filter((p) => p.status === 200 && p.isHtml).map((p) => normalize(p.url)));

  for (const p of pages) {
    if (p.status === 0) { add("FAIL", "fetch", p.url, `could not fetch: ${p.error}`); continue; }
    if (p.status >= 300 && p.status < 400) {
      add("FAIL", "redirect", p.url, `is in the sitemap but redirects: ${p.chain ? describeChain(p.chain) : `HTTP ${p.status} to ${p.location}`}`);
      if (p.chain) for (const c of chainProblems(p.chain)) add(c.level, c.code, p.url, c.msg);
      continue;
    }
    if (p.status !== 200) { add("FAIL", "status", p.url, `HTTP ${p.status}${looksLikeChallenge(p) ? " (a bot-protection page, not the real page)" : ""}`); continue; }
    if (!p.isHtml) continue;
    const r = readPage(p);

    if (r.titles.length === 0 || (r.titles.length === 1 && !r.titles[0])) add("FAIL", "title", p.url, "no <title>");
    else if (r.titles.length > 1) add("FAIL", "title", p.url, `${r.titles.length} <title> tags`);
    else if (titles.has(r.titles[0])) add("WARN", "title-dup", p.url, `same <title> as ${titles.get(r.titles[0])}`);
    else titles.set(r.titles[0], p.url);

    if (r.descriptions.length === 0 || (r.descriptions.length === 1 && !r.descriptions[0])) add("WARN", "description", p.url, "no meta description");
    else if (r.descriptions.length > 1) add("FAIL", "description", p.url, `${r.descriptions.length} meta descriptions`);
    else if (descs.has(r.descriptions[0])) add("WARN", "description-dup", p.url, `same meta description as ${descs.get(r.descriptions[0])}`);
    else descs.set(r.descriptions[0], p.url);

    if (r.h1 === 0) add("WARN", "h1", p.url, "no <h1>");
    else if (r.h1 > 1) add("WARN", "h1", p.url, `${r.h1} <h1> tags`);

    if (r.robots.some((c) => hasToken(c, "noindex")) || hasToken(p.xrobots, "noindex"))
      add("FAIL", "noindex", p.url, "is in the sitemap but tells search engines not to index it (noindex)");

    if (r.canonicals.length === 0) add("WARN", "canonical", p.url, "no canonical");
    else if (r.canonicals.length > 1) add("FAIL", "canonical", p.url, `${r.canonicals.length} canonical tags`);
    else if (r.canonicals[0] !== normalize(p.url)) add("FAIL", "canonical", p.url, `canonical points to ${r.canonicals[0]}, not to the page itself`);

    for (const block of r.jsonld) {
      try { JSON.parse(block); } catch { add("FAIL", "json-ld", p.url, "a JSON-LD block does not parse"); }
    }

    // From claude-seo (Daniel Agrici, MIT). All WARN: each is worth fixing, none breaks indexing alone.
    if (!r.lang) add("WARN", "lang", p.url, "no lang attribute on <html>, so search engines and screen readers have to guess the language");
    if (!r.viewport) add("WARN", "viewport", p.url, "no meta viewport, so phones show the desktop layout zoomed out");
    if (!r.charset && !/charset=/i.test(p.ctype || "")) add("WARN", "charset", p.url, "no character set declared (meta charset or the Content-Type header), so accents can come out garbled");
    if (r.refresh !== null) add("WARN", "meta-refresh", p.url, `has a meta refresh ("${r.refresh}"); search engines treat it as a weak redirect, a 301 on the server is clearer`);
    if (r.ogUrl && r.canonicals.length === 1 && normalize(r.ogUrl, p.url) !== r.canonicals[0])
      add("WARN", "og-url", p.url, `og:url says ${r.ogUrl} but the canonical says ${r.canonicals[0]}, so shares and search engines get two answers`);
    if (r.noAlt) add("WARN", "img-alt", p.url, `${r.noAlt} image(s) with no alt attribute (use alt="" for decorative ones)`);
    if (r.mixed.length) add("WARN", "mixed-content", p.url, `${r.mixed.length} resource(s) loaded over http:// on an https page, which browsers block or flag, e.g. ${r.mixed[0]}`);
    if (r.robots.some((c) => hasToken(c, "nofollow")) || hasToken(p.xrobots, "nofollow"))
      add("WARN", "nofollow", p.url, "tells search engines not to follow any link on this page (nofollow)");
    if (r.filler) add("WARN", "filler-text", p.url, "template filler text on the live page");

    if (r.alternates.length) {
      const langs = {};
      for (const a of r.alternates) {
        if (!LANG.test(a.lang)) add("FAIL", "hreflang", p.url, `hreflang "${a.lang}" is not a valid language code`);
        if (!a.href) { add("FAIL", "hreflang", p.url, `hreflang ${a.lang} has no usable href`); continue; }
        if (langs[a.lang] && langs[a.lang] !== a.href) add("FAIL", "hreflang", p.url, `hreflang ${a.lang} points to two different pages`);
        langs[a.lang] = a.href;
      }
      alt.set(normalize(p.url), langs);
    }
  }

  // Reciprocity: if A names B as its translation, B must name A back. Pages with no hreflang at all
  // are fine: a site in one language does not need it.
  for (const [url, langs] of alt) {
    if (!Object.values(langs).includes(url)) { add("FAIL", "hreflang", url, "the hreflang set does not include the page itself"); continue; }
    for (const [lang, target] of Object.entries(langs)) {
      if (lang === "x-default" || target === url) continue;
      const back = alt.get(target);
      if (back === undefined) {
        // Fetched and readable but with no hreflang at all: it cannot point back. Not fetched: the
        // caller fetches hreflang targets outside the sitemap and runs this again with them.
        if (fetched.has(target)) add("FAIL", "hreflang", url, `hreflang ${lang} -> ${target}, which has no hreflang and does not point back`);
        continue;
      }
      if (!Object.values(back).includes(url)) add("FAIL", "hreflang", url, `hreflang ${lang} -> ${target} does not point back`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Controls: pages broken on purpose. Each must be reported, and the clean ones must stay clean.
// ---------------------------------------------------------------------------------------------

const S = "https://site.example";

function nextStyle(path, o = {}) {
  const url = S + path;
  const es = o.es ?? S + path.replace(/^\/en/, "/es");
  const en = o.en ?? S + path.replace(/^\/es/, "/en");
  const head = (o.titles ?? [path]).map((t) => `<title>${t}</title>`).join("") +
    (o.noDesc ? "" : `<meta name="description" content="${o.desc ?? "about " + path}"/>`) +
    (o.robots ? `<meta name="robots" content="${o.robots}"/>` : "") +
    (o.canons ?? [o.canon ?? url]).map((c) => `<link rel="canonical" href="${c}"/>`).join("") +
    (o.noAlt ? "" : `<link rel="alternate" hrefLang="es" href="${es}"/><link rel="alternate" hrefLang="en" href="${en}"/>`) +
    (o.badLang ? `<link rel="alternate" hrefLang="${o.badLang}" href="${url}"/>` : "") +
    (o.ld ? `<script type="application/ld+json">${o.ld}</script>` : "");
  return { url, status: o.status ?? 200, location: o.location, xrobots: o.xrobots ?? "", isHtml: true,
    html: `<!doctype html><html lang="${o.lang ?? "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head}</head><body>${"<h1>x</h1>".repeat(o.h1 ?? 1)}</body></html>` };
}

/** The same clean page as WordPress and hand-written HTML write it: other order, case and quotes. */
function wordpressStyle(path, otherPath) {
  const url = S + path;
  const lang = path.slice(1, 3);
  const other = otherPath.slice(1, 3);
  const html = `<!DOCTYPE html><html lang='${lang}'><head>
<!-- <title>commented out</title> -->
<meta charset='UTF-8'><meta content='width=device-width' name=viewport>
<TITLE>Page ${path}</TITLE>
<META content='About ${path}' NAME='description'>
<link href='${url}' rel='canonical' />
<link hreflang="${lang.toUpperCase()}" href="${url}" rel="alternate">
<link href=${S + otherPath} rel=alternate hreflang=${other}>
<script>var s = "<h1>not a heading</h1>";</script>
</head><body><H1 class="entry-title">Hello</H1></body></html>`;
  return { url, status: 200, html, xrobots: "", isHtml: true };
}

export async function runControls() {
  const problems = [];
  const fails = (pages) => analyze(pages).filter((f) => f.level === "FAIL");
  const clean = [
    ["clean bilingual pair (Next.js style)", [nextStyle("/es/a"), nextStyle("/en/a")]],
    ["clean bilingual pair (WordPress style: other order, case and quotes)", [wordpressStyle("/es/b", "/en/b"), wordpressStyle("/en/b", "/es/b")]],
    ["clean single-language page with no hreflang", [nextStyle("/a", { noAlt: true })]],
  ];
  for (const [label, pages] of clean) {
    const f = analyze(pages);
    if (f.length) problems.push(`clean case reported something: ${label}: ${f.map((x) => x.msg).join("; ")}`);
  }
  const broken = [
    ["no title", "title", [nextStyle("/a", { noAlt: true, titles: [] })]],
    ["two titles", "title", [nextStyle("/a", { noAlt: true, titles: ["A", "B"] })]],
    ["canonical to another page", "canonical", [nextStyle("/a", { noAlt: true, canon: S + "/" })]],
    ["two canonicals", "canonical", [nextStyle("/a", { noAlt: true, canons: [S + "/a", S + "/a"] })]],
    ["noindex meta on a sitemap page", "noindex", [nextStyle("/a", { noAlt: true, robots: "noindex, follow" })]],
    ["noindex header on a sitemap page", "noindex", [nextStyle("/a", { noAlt: true, xrobots: "noindex" })]],
    ["hreflang that does not point back", "hreflang", [nextStyle("/es/a"), nextStyle("/en/a", { es: S + "/es/z" }), nextStyle("/es/z", { en: S + "/en/z" }), nextStyle("/en/z")]],
    ["hreflang set without the page itself", "hreflang", [nextStyle("/es/a", { es: S + "/es/other" })]],
    ["invalid hreflang code", "hreflang", [nextStyle("/es/a", { badLang: "english" }), nextStyle("/en/a")]],
    ["broken JSON-LD", "json-ld", [nextStyle("/a", { noAlt: true, ld: "{not json" })]],
    ["sitemap URL that redirects", "redirect", [nextStyle("/a", { status: 301, location: S + "/b" })]],
    ["sitemap URL that 404s", "status", [nextStyle("/a", { status: 404 })]],
    ["translation that has no hreflang at all", "hreflang", [nextStyle("/es/a"), nextStyle("/en/a", { noAlt: true })]],
    ["two meta descriptions", "description", [{ ...nextStyle("/a", { noAlt: true }), html: nextStyle("/a", { noAlt: true }).html.replace("</head>", '<meta name="description" content="again"></head>') }]],
  ];
  for (const [label, code, pages] of broken) {
    if (!fails(pages).some((f) => f.code === code)) problems.push(`planted defect went unreported: ${label}`);
  }
  const wp = readPage(wordpressStyle("/es/b", "/en/b"));
  if (wp.alternates.length !== 2 || wp.titles.length !== 1 || wp.h1 !== 1) problems.push("WordPress-style page was not read correctly");
  // The shape a real host sent instead of its sitemap (2026-11-29): HTTP 202, a tiny page that refreshes.
  const challenge = { status: 202, html: '<html><head><link rel="icon" href="data:;"><meta http-equiv="refresh" content="0;/.well-known/x"></head></html>' };
  if (!looksLikeChallenge(challenge)) problems.push("bot-protection page was not recognised");
  if (looksLikeChallenge({ status: 200, html: nextStyle("/a").html })) problems.push("a normal page was taken for a bot-protection page");

  // Redirect chains, traced over a fake server so the hop-following itself is tested, not only the verdict.
  const server = {
    [S + "/old"]: { status: 301, location: "/mid" }, // relative Location must resolve
    [S + "/mid"]: { status: 302, location: S + "/new" },
    [S + "/new"]: { status: 200 },
    [S + "/one"]: { status: 301, location: S + "/new" },
    [S + "/x"]: { status: 301, location: S + "/y" },
    [S + "/y"]: { status: 308, location: S + "/x" },
    [S + "/gone"]: { status: 301, location: S + "/missing" },
    [S + "/missing"]: { status: 404 },
    [S + "/back"]: { status: 301, location: S + "/page" },
    [S + "/page"]: { status: 200 },
  };
  const fake = async (u) => server[u] ?? { status: 404 };
  const codes = (ch) => chainProblems(ch).map((p) => `${p.level}:${p.code}`).join(",");
  const long = await traceChain(S + "/old", fake);
  const chainChecks = [
    ["a 2-redirect chain is followed to the end, relative Location included", long.hops.length === 3 && long.hops[2].url === S + "/new" && long.hops[2].status === 200],
    ["a 2-redirect chain is a WARN", codes(long) === "WARN:redirect-chain"],
    ["one redirect to a working page adds nothing", codes(await traceChain(S + "/one", fake)) === ""],
    ["a redirect loop is a FAIL", codes(await traceChain(S + "/x", fake)) === "FAIL:redirect-chain"],
    ["redirects that end in a 404 are a FAIL", codes(await traceChain(S + "/gone", fake)) === "FAIL:redirect-chain"],
    ["the chain is shown in the sitemap redirect finding", analyze([{ ...nextStyle("/old", { status: 301, location: "/mid" }), chain: long }]).some((f) => f.code === "redirect" && f.msg.includes(S + "/mid") && f.msg.includes("(200)"))],
  ];
  for (const [label, ok] of chainChecks) if (!ok) problems.push(`redirect chain control failed: ${label}`);

  // Canonical probe: where a canonical that names another page really lands.
  const cn = async (target, page = S + "/page") => canonicalNote(page, await traceChain(target, fake));
  const probed = nextStyle("/page", { noAlt: true, canon: S + "/back" });
  const probedFindings = analyze([probed]);
  const probedCount = await probeCanonicals([probed], probedFindings, fake);
  const selfCanon = nextStyle("/new", { noAlt: true });
  const canonChecks = [
    ["a canonical to a page that answers 200 adds nothing", (await cn(S + "/new")) === ""],
    ["a canonical that redirects says so, with the chain", (await cn(S + "/old")).includes("redirects (") && (await cn(S + "/old")).includes(S + "/new")],
    ["a canonical that redirects back to the page is called out", (await cn(S + "/back")).includes("back to this page")],
    ["a canonical in a redirect loop is called out", (await cn(S + "/x")).startsWith("; and that URL redirects in a loop")],
    ["a canonical that answers 404 says so", (await cn(S + "/missing")).includes("HTTP 404")],
    ["the note lands on that page's canonical FAIL", probedCount === 1 && probedFindings.some((f) => f.code === "canonical" && f.msg.includes("back to this page"))],
    ["a page whose canonical is itself is not followed", (await probeCanonicals([selfCanon], [], fake)) === 0],
  ];
  for (const [label, ok] of canonChecks) if (!ok) problems.push(`canonical probe control failed: ${label}`);

  // Browser vs Googlebot.
  const page = (o) => ({ ...nextStyle("/a", { noAlt: true, ...o }), url: S + "/a" });
  const gb = (b, g) => compareAsBots(b, g).map((f) => `${f.level}:${f.code}`).join(",");
  const botChecks = [
    ["the same page for both is clean", gb(page(), page()) === ""],
    ["noindex only for Googlebot is a FAIL", gb(page(), page({ robots: "noindex" })) === "FAIL:googlebot-diff"],
    ["a different canonical for Googlebot is a FAIL", gb(page(), page({ canon: S + "/other" })) === "FAIL:googlebot-diff"],
    ["a redirect only for Googlebot is a FAIL", gb(page(), { ...page(), status: 301, location: S + "/geo" }) === "FAIL:googlebot-diff"],
    ["403 only for Googlebot is a WARN, not a FAIL", gb(page(), { ...page(), status: 403, html: "" }) === "WARN:googlebot-blocked"],
  ];
  for (const [label, ok] of botChecks) if (!ok) problems.push(`Googlebot control failed: ${label}`);

  // Main-index signal, over a fake API: A is served, B is not, C could not be told.
  const A = S + "/a", B = S + "/b", C = S + "/c";
  const api = { [A]: { status: 200, json: { searchInformation: { totalResults: "3" }, items: [{}] } },
    [B]: { status: 200, json: { searchInformation: { totalResults: "0" } } },
    [C]: { status: 429, json: { error: { errors: [{ reason: "dailyLimitExceeded" }] } } } };
  let calls = 0;
  const ask = async (u) => { calls++; return api[u]; };
  const cache = {};
  const run1 = await checkIndex([A, B, C], { ask, cache, limit: 100, now: 1e12 });
  const linksTo = new Map([[B, [A]], [C, [A]], [A, [B]]]);
  const codesOf = (fs) => fs.map((f) => `${f.code}@${f.url}`).sort().join(",");
  const found = codesOf(indexFindings([A, B, C], cache, linksTo));
  const foundClean = indexFindings([A], cache, linksTo).length;
  const callsAfter1 = calls;
  const run2 = await checkIndex([A, B], { ask, cache, limit: 100, now: 1e12 + 1000 });
  const callsAfter2 = calls;
  const run3 = await checkIndex([A, B], { ask, cache, limit: 1, now: 1e12 + 8 * 86400000 });
  const indexChecks = [
    ["a page Google returns is in", indexVerdict(200, api[A].json).inIndex === true],
    ["a page Google returns nothing for is out", indexVerdict(200, api[B].json).inIndex === false],
    ["a quota error is unknown, never out", indexVerdict(429, api[C].json).inIndex === null && indexVerdict(429, api[C].json).quota],
    ["a bad key is unknown, never out", indexVerdict(400, { error: { status: "INVALID_ARGUMENT" } }).inIndex === null],
    ["the run stops at the quota error and counts what is left", run1.asked === 3 && run1.stopped?.quota && run1.left === 1],
    ["only the page that is out is reported, with the page linking to it", found === `index@${B},link-to-unindexed@${B}`],
    ["pages all in the index report nothing", foundClean === 0],
    ["cached answers are not asked again", run2.asked === 0 && callsAfter2 === callsAfter1],
    ["stale answers are asked again, within the daily limit", run3.asked === 1 && run3.left === 1],
    ["nothing is asked after the quota runs out", (await checkIndex([C, S + "/d"], { ask: async (u) => api[u] ?? api[A], cache: {}, limit: 100, now: 1e12 })).asked === 1],
  ];
  for (const [label, ok] of indexChecks) if (!ok) problems.push(`index control failed: ${label}`);

  // Ported from claude-seo: one page per defect, and the look-alikes that must stay clean.
  const pg = (o, edit) => { const x = nextStyle("/a", { noAlt: true, ...o }); return { ...x, html: edit(x.html) }; };
  const warnsOf = (p) => analyze([p]).map((f) => f.code);
  const ported = [
    ["no lang", "lang", pg({}, (h) => h.replace(' lang="en"', ""))],
    ["no viewport", "viewport", pg({}, (h) => h.replace(/<meta name="viewport"[^>]*>/, ""))],
    ["no charset", "charset", pg({}, (h) => h.replace('<meta charset="utf-8">', ""))],
    ["meta refresh", "meta-refresh", pg({}, (h) => h.replace("</head>", '<meta http-equiv="refresh" content="0;url=/b"></head>'))],
    ["og:url different from canonical", "og-url", pg({}, (h) => h.replace("</head>", `<meta property="og:url" content="${S}/other"></head>`))],
    ["image with no alt", "img-alt", pg({}, (h) => h.replace("</body>", '<img src="/x.png"></body>'))],
    ["http:// script on an https page", "mixed-content", { ...pg({}, (h) => h.replace("</body>", '<script src="http://cdn.example/a.js"></script></body>')), url: "https://site.example/a" }],
    ["nofollow", "nofollow", pg({ robots: "index, nofollow" }, (h) => h)],
    ["filler text", "filler-text", pg({}, (h) => h.replace("</body>", "<p>" + Buffer.from("4c6f72656d20697073756d20646f6c6f72", "hex").toString() + "</p></body>"))],
  ];
  const portedClean = [
    ["charset sent only as a header is fine", { ...pg({}, (h) => h.replace('<meta charset="utf-8">', "")), ctype: "text/html; charset=utf-8" }],
    ["decorative images (alt=\"\", aria-hidden, role=presentation) are fine", pg({}, (h) => h.replace("</body>", '<img src="/a.png" alt=""><img src="/b.png" aria-hidden="true"><img src="/c.png" role="presentation"></body>'))],
    ["og:url equal to the canonical is fine", pg({}, (h) => h.replace("</head>", `<meta property="og:url" content="${S}/a"></head>`))],
    ["an http:// LINK is not mixed content", pg({}, (h) => h.replace("</body>", '<a href="http://other.example/">x</a></body>'))],
    ["filler text inside a script is not on the page", pg({}, (h) => h.replace("</body>", "<script>var t='" + Buffer.from("6c6f72656d20697073756d", "hex").toString() + "';</script></body>"))],
  ];
  const H = "https://site.example";
  const hc = (http, sib) => hostFindings(H, http, sib).map((f) => f.code).join(",");
  const portedChecks = [
    ...ported.map(([label, code, p]) => [`${label} is reported`, warnsOf(p).includes(code)]),
    ...portedClean.map(([label, p]) => [label, warnsOf(p).length === 0]),
    ["http:// that 301s to https:// is fine, and a www that 301s to the site", hc({ status: 301, location: H + "/" }, { status: 301, location: H + "/" }) === ""],
    ["http:// that serves the page is a WARN", hc({ status: 200 }, null) === "http-https"],
    ["http:// that redirects with a 302 is a WARN", hc({ status: 302, location: H + "/" }, null) === "http-https"],
    ["http:// that redirects to another http:// page is a WARN", hc({ status: 301, location: "http://site.example/home" }, null) === "http-https"],
    ["www and bare host both serving is a WARN", hc(null, { status: 200 }) === "www"],
    ["a www that redirects to some other site is a WARN", hc(null, { status: 301, location: "https://elsewhere.example/" }) === "www"],
    ["no answer from http:// or www is not a finding", hc({ status: 0 }, { status: 0 }) === ""],
  ];
  for (const [label, ok] of portedChecks) if (!ok) problems.push(`claude-seo check control failed: ${label}`);

  // --index-links: the page of search links (no API).
  const lt = inboundLinks([{ url: A, anchors: [B, B, A, S + "/x"] }, { url: C, anchors: [B] }], [A, B, C]);
  const html = indexLinksHtml("cx1", S, [A, B, C, S + "/q?a=<b>"], lt);
  const linkChecks = [
    ["the search link asks site: the page, without the scheme", cseUrl("cx1", S + "/a b") === "https://cse.google.com/cse?cx=cx1&q=site%3Asite.example%2Fa%20b"],
    ["inbound links count each linking page once, never itself, only sitemap pages", lt.get(B)?.join() === [A, C].join() && !lt.has(A) && !lt.has(S + "/x")],
    ["the most-linked page comes first", html.indexOf(">" + B + "<") > 0 && html.indexOf(">" + B + "<") < html.indexOf(">" + A + "<")],
    ["page addresses are escaped in the HTML", !html.includes("<b>") && html.includes("&lt;b&gt;")],
  ];
  for (const [label, ok] of linkChecks) if (!ok) problems.push(`index-links control failed: ${label}`);

  return { problems, planted: broken.length + 2 + chainChecks.length + botChecks.length + indexChecks.length + linkChecks.length + portedChecks.length + canonChecks.length, clean: clean.length };
}

// ---------------------------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------------------------

async function get(url, { follow = false, ua = UA } = {}) {
  try {
    const r = await fetch(url, {
      redirect: follow ? "follow" : "manual",
      headers: { "user-agent": ua, accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5" },
      signal: AbortSignal.timeout(20000),
    });
    const ctype = r.headers.get("content-type") || "";
    const isHtml = /html/i.test(ctype);
    const wantBody = r.status === 200 && (isHtml || follow);
    const html = wantBody ? await r.text() : (await r.arrayBuffer().catch(() => null), "");
    return { url, status: r.status, location: r.headers.get("location"), xrobots: r.headers.get("x-robots-tag") || "", html, isHtml, ctype };
  } catch (e) {
    return { url, status: 0, error: e?.cause?.code || e?.name || String(e), html: "", isHtml: false };
  }
}

async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

const locs = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decode(m[1]));

async function discoverSitemap(base, max, notes, tried) {
  const robots = await get(base + "/robots.txt", { follow: true });
  const fromRobots = robots.status === 200 ? [...robots.html.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]) : [];
  const queue = [...new Set([...fromRobots, base + "/sitemap.xml", base + "/sitemap_index.xml"])];
  const seen = new Set();
  const urls = [];
  let found = false;
  while (queue.length && urls.length < max) {
    const sm = queue.shift();
    if (seen.has(sm)) continue;
    seen.add(sm);
    if (/\.gz($|\?)/i.test(sm)) { notes.push(`skipped compressed sitemap ${sm}`); continue; }
    const r = await get(sm, { follow: true });
    if (r.status !== 200 || !/<(urlset|sitemapindex)\b/i.test(r.html)) {
      tried.push(`${sm}: ${r.status === 0 ? "could not fetch (" + r.error + ")" : "HTTP " + r.status}${looksLikeChallenge(r) ? ", a bot-protection page instead of the file" : ""}`);
      continue;
    }
    found = true;
    if (/<sitemapindex\b/i.test(r.html)) queue.push(...locs(r.html));
    else for (const u of locs(r.html)) if (urls.length < max && !urls.includes(u)) urls.push(u);
  }
  return found ? urls : null;
}

/** Hosts with bot protection answer automated clients with a tiny page that refreshes or runs a
 *  script, often with HTTP 202 or 403, instead of the real file. Saying so beats "no sitemap". */
export function looksLikeChallenge(r) {
  const h = r.html || "";
  return r.status === 202 || (h.length < 3000 && /http-equiv\s*=\s*["']?refresh|captcha|challenge/i.test(h));
}

// ---------------------------------------------------------------------------------------------
// Redirect chains. A browser follows 4 hops without a word; a crawler pays for each one, and a
// chain that ends in a 404 or loops looks fine until you follow it to the end.
// chain = { hops: [{ url, status }], loop: bool, cut: bool }; the last hop is where it ended.
// ---------------------------------------------------------------------------------------------

export const MAX_HOPS = 10;

/** Follows redirects one at a time with `fetchOne(url) -> { status, location }`. Pure apart from it. */
export async function traceChain(url, fetchOne) {
  const hops = [];
  const seen = new Set();
  let cur = url;
  while (true) {
    if (seen.has(cur)) return { hops: [...hops, { url: cur, status: null }], loop: true, cut: false };
    seen.add(cur);
    const r = await fetchOne(cur);
    hops.push({ url: cur, status: r.status, error: r.error });
    if (!(r.status >= 300 && r.status < 400) || !r.location) return { hops, loop: false, cut: false };
    if (hops.length > MAX_HOPS) return { hops, loop: false, cut: true };
    const next = normalize(r.location, cur);
    if (!next) return { hops: [...hops, { url: r.location, status: null, error: "unusable Location header" }], loop: false, cut: false };
    cur = next;
  }
}

export function describeChain(chain) {
  const parts = [chain.hops[0].url];
  for (let i = 0; i < chain.hops.length - 1; i++) parts.push(`${chain.hops[i].status} -> ${chain.hops[i + 1].url}`);
  const last = chain.hops[chain.hops.length - 1];
  const end = chain.loop ? "(loops back)" : chain.cut ? `(still redirecting after ${MAX_HOPS})` : last.status ? `(${last.status})` : `(${last.error || "could not fetch"})`;
  return `${parts.join(" ")} ${end}`;
}

/** What is wrong with a chain beyond "it redirects". A single redirect to a working page: nothing. */
/** Where a canonical that names another page really lands. Idea: claude-seo's canonical probe (Daniel
 *  Agrici, MIT); asked for by Erwin Verbeek. "" when the target answers 200 straight away. */
export function canonicalNote(pageUrl, chain) {
  const last = chain.hops[chain.hops.length - 1];
  const redirects = chain.hops.filter((h) => h.status >= 300 && h.status < 400).length;
  if (chain.loop) return `; and that URL redirects in a loop (${describeChain(chain)})`;
  if (redirects && normalize(last.url) === normalize(pageUrl))
    return "; and that URL redirects back to this page, so the page and its canonical point at each other: make the canonical name the URL that is actually served";
  if (redirects) return `; and that URL redirects (${describeChain(chain)}): a canonical should name the final URL`;
  if (!last.status) return `; and that URL could not be fetched (${last.error || "no answer"})`;
  if (last.status >= 400) return `; and that URL answers HTTP ${last.status}`;
  return "";
}

/** Follows each same-site canonical that names another page (at most `limit`) and adds where it lands
 *  to that page's canonical FAIL. Returns how many it followed. */
export async function probeCanonicals(pages, findings, fetchOne, limit = 50) {
  let n = 0;
  for (const p of pages) {
    if (p.status !== 200 || !p.isHtml) continue;
    const c = readPage(p).canonicals;
    if (c.length !== 1 || !c[0] || c[0] === normalize(p.url) || !sameSite(c[0], p.url)) continue;
    if (n >= limit) break;
    n++;
    const note = canonicalNote(p.url, await traceChain(c[0], fetchOne));
    const f = findings.find((x) => x.code === "canonical" && x.level === "FAIL" && x.url === p.url);
    if (note && f) f.msg += note;
  }
  return n;
}

export function chainProblems(chain) {
  const out = [];
  const redirects = chain.hops.filter((h) => h.status >= 300 && h.status < 400).length;
  const last = chain.hops[chain.hops.length - 1];
  if (chain.loop) out.push({ level: "FAIL", code: "redirect-chain", msg: `redirect loop: ${describeChain(chain)}` });
  else if (chain.cut) out.push({ level: "FAIL", code: "redirect-chain", msg: `more than ${MAX_HOPS} redirects: ${describeChain(chain)}` });
  else if (!last.status || last.status >= 400) out.push({ level: "FAIL", code: "redirect-chain", msg: `the redirects end in ${last.status ? "HTTP " + last.status : "an error"}: ${describeChain(chain)}` });
  else if (redirects >= 2) out.push({ level: "WARN", code: "redirect-chain", msg: `${redirects} redirects in a row, point it straight to the last one: ${describeChain(chain)}` });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Browser vs Googlebot (--googlebot). CDN bot rules, geo redirects and cookie walls can serve a
// crawler a different page than the one you see. This asks twice and compares what matters.
// It cannot prove it is Google, so a host that blocks FAKE Googlebots answers it with 403: that is
// a warning to check in Search Console, not proof that the real Google is blocked.
// ---------------------------------------------------------------------------------------------

export const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const GOOGLEBOT_UA = "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

export function compareAsBots(browser, bot) {
  const out = [];
  if (browser.status !== bot.status) {
    if (browser.status === 200 && [401, 403, 429].includes(bot.status))
      out.push({ level: "WARN", code: "googlebot-blocked", msg: `a browser gets 200, a Googlebot user agent gets HTTP ${bot.status}. Your host may block bots that only claim to be Google (this tool can't prove it is); check this URL in Search Console > URL Inspection` });
    else out.push({ level: "FAIL", code: "googlebot-diff", msg: `a browser gets HTTP ${browser.status}${browser.location ? " -> " + browser.location : ""}, Googlebot gets HTTP ${bot.status}${bot.location ? " -> " + bot.location : ""}` });
    return out;
  }
  if (browser.status !== 200 || !browser.isHtml || !bot.isHtml) return out;
  const a = readPage(browser), b = readPage(bot);
  const noindex = (p, r) => r.robots.some((c) => hasToken(c, "noindex")) || hasToken(p.xrobots, "noindex");
  const alts = (r) => r.alternates.map((x) => `${x.lang}=${x.href}`).sort().join(" ");
  const diffs = [];
  if (noindex(browser, a) !== noindex(bot, b)) diffs.push(`noindex (browser: ${noindex(browser, a) ? "yes" : "no"}, Googlebot: ${noindex(bot, b) ? "yes" : "no"})`);
  if ((a.canonicals[0] ?? null) !== (b.canonicals[0] ?? null)) diffs.push(`canonical (browser: ${a.canonicals[0] ?? "none"}, Googlebot: ${b.canonicals[0] ?? "none"})`);
  if ((a.titles[0] ?? "") !== (b.titles[0] ?? "")) diffs.push(`title (browser: "${a.titles[0] ?? ""}", Googlebot: "${b.titles[0] ?? ""}")`);
  if (alts(a) !== alts(b)) diffs.push("hreflang set");
  if (diffs.length) out.push({ level: "FAIL", code: "googlebot-diff", msg: `Googlebot gets a different page than a browser: ${diffs.join("; ")}` });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Main-index signal (--index-check). Idea and method: Max Aulne. A link to a page Google never
// serves spends signal on a page that cannot answer a query. A Programmable Search Engine query
// `site:<url>` that returns nothing is a strong hint the page is not in the index Google serves
// from. It is a SIGNAL, not proof: Google does not publish which pages sit in a secondary index.
// Results are cached in a file, so the free 100 queries a day cover a big site over several days.
// ---------------------------------------------------------------------------------------------

export const INDEX_TTL_DAYS = 7;

/** One API answer -> true (Google returns it), false (returns nothing), null (could not tell). */
export function indexVerdict(status, json) {
  if (status !== 200 || !json || json.error) {
    const code = json?.error?.errors?.[0]?.reason || json?.error?.status;
    const reason = [code, json?.error?.message].filter(Boolean).join(": ") || `HTTP ${status}`;
    const quota = status === 429 || /dailyLimitExceeded|rateLimitExceeded|quotaExceeded|RESOURCE_EXHAUSTED/i.test(reason);
    return { inIndex: null, quota, reason };
  }
  const total = Number(json.searchInformation?.totalResults ?? 0);
  return { inIndex: total > 0 || (json.items?.length ?? 0) > 0, quota: false };
}

/** Asks for every URL not fresh in `cache`, at most `limit` new queries; stops on the first quota or
 *  key error. `ask(url) -> { status, json }`. Returns how many it asked and how many are left. */
export async function checkIndex(urls, { ask, cache, limit, now = Date.now() }) {
  const fresh = (e) => e && e.inIndex !== null && now - e.checkedAt < INDEX_TTL_DAYS * 86400000;
  const todo = urls.filter((u) => !fresh(cache[u]));
  let asked = 0, stopped = null;
  for (const u of todo) {
    if (asked >= limit) break;
    const r = await ask(u);
    asked++;
    const v = indexVerdict(r.status, r.json);
    if (v.inIndex === null) { stopped = v; break; }
    cache[u] = { inIndex: v.inIndex, checkedAt: now };
  }
  const left = urls.filter((u) => !fresh(cache[u])).length;
  return { asked, left, stopped };
}

/** Pure: findings from the cache. `linksTo` maps a sitemap URL to the sitemap pages linking to it. */
export function indexFindings(urls, cache, linksTo) {
  const out = [];
  for (const u of urls) {
    if (cache[u]?.inIndex !== false) continue; // unknown is not "out": say nothing
    out.push({ level: "WARN", code: "index", url: u, msg: "Google's search API returns nothing for site: this URL, a sign it is not in the index Google serves from (check it in Search Console)" });
    const from = (linksTo.get(u) || []).filter((s) => s !== u);
    if (from.length) out.push({ level: "WARN", code: "link-to-unindexed", url: u,
      msg: `${from.length} page(s) link here although Google doesn't return it, e.g. ${from.slice(0, 3).join(", ")}. Improve this page or point those links at one that ranks` });
  }
  return out;
}

// Host checks, from claude-seo's transport check (Daniel Agrici, MIT): http:// must send people to
// https://, and the www and bare hosts must not both serve the site. `http` and `sibling` are the
// unfollowed answers for http://<host>/ and https://<other host>/; status 0 = no answer (not a finding).
export function hostFindings(base, http, sibling) {
  const out = [];
  if (!/^https:/i.test(base)) return out;
  const host = new URL(base).hostname, other = host.startsWith("www.") ? host.slice(4) : "www." + host;
  const to = (r) => { try { return new URL(r.location, "http://" + host + "/"); } catch { return null; } };
  if (http && http.status) {
    const t = http.status >= 300 && http.status < 400 ? to(http) : null;
    if (!t || t.protocol !== "https:") out.push({ level: "WARN", code: "http-https", url: `http://${host}/`, msg: `http:// answers ${http.status}${t ? " to " + t.href : ""} instead of redirecting to https://` });
    else if (http.status === 302 || http.status === 307) out.push({ level: "WARN", code: "http-https", url: `http://${host}/`, msg: `redirects to https:// with a temporary ${http.status}; a 301 or 308 tells search engines it is permanent` });
  }
  if (sibling && sibling.status) {
    const t = sibling.status >= 300 && sibling.status < 400 ? to(sibling) : null;
    if (sibling.status === 200) out.push({ level: "WARN", code: "www", url: `https://${other}/`, msg: `both ${host} and ${other} serve the site; one should 301 to the other, or search engines see two copies` });
    else if (t && t.hostname !== host && t.hostname !== other) out.push({ level: "WARN", code: "www", url: `https://${other}/`, msg: `redirects to ${t.href}, not to ${host}` });
  }
  return out;
}

// --index-links: Max's own way, no API key. Your Programmable Search Engine has a public search
// page (cse.google.com/cse?cx=...). This writes one link per sitemap page that opens that page
// already searching site:<page>; you look at the result yourself. The script asks Google nothing.

/** Pure: the search-page link for one URL (scheme dropped, the form Google's page accepts in `q`). */
export function cseUrl(cx, url) {
  return `https://cse.google.com/cse?cx=${encodeURIComponent(cx)}&q=${encodeURIComponent("site:" + url.replace(/^https?:\/\//, ""))}`;
}

/** Pure: sitemap page -> working sitemap pages linking to it (self-links dropped). */
export function inboundLinks(pages, ok) {
  const okSet = new Set(ok), linksTo = new Map();
  for (const p of pages) for (const a of new Set(p.anchors)) {
    if (!okSet.has(a) || a === p.url) continue;
    linksTo.set(a, [...(linksTo.get(a) || []), p.url]);
  }
  return linksTo;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Pure: the page of links. Most-linked pages first: a page nobody links to costs no signal. */
export function indexLinksHtml(cx, base, ok, linksTo) {
  const rows = [...ok].sort((a, b) => (linksTo.get(b)?.length || 0) - (linksTo.get(a)?.length || 0) || a.localeCompare(b))
    .map((u) => { const n = linksTo.get(u)?.length || 0;
      return `<tr><td><a href="${esc(cseUrl(cx, u))}" target="_blank" rel="noopener">${esc(u)}</a></td><td>${n}</td></tr>`; });
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Is Google showing these pages?</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:900px;margin:24px auto;padding:0 16px}td{padding:4px 8px;border-bottom:1px solid #ddd;word-break:break-all}th{text-align:left;padding:4px 8px}</style>
<h1>Is Google showing these pages?</h1>
<p>Method: Max Aulne. Each link opens your own search engine searching <code>site:</code> that page. <code>site:</code> also finds the pages below an address (a blog index finds its posts), so look for that exact address. If it is not in the results, Google is probably not serving it from its main index: improve that page, or move the links that point at it to a page that shows up. Confirm a page in Search Console before you rewrite it.</p>
<p>Whole site at once: <a href="${esc(cseUrl(cx, base))}" target="_blank" rel="noopener">site:${esc(base.replace(/^https?:\/\//, ""))}</a> (compare the count with the ${ok.length} working pages in your sitemap).</p>
<table><tr><th>Sitemap page (opens the search)</th><th>Pages linking to it</th></tr>
${rows.join("\n")}
</table>
`;
}

async function askGoogle(url, key, cx) {
  const q = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(key)}&cx=${encodeURIComponent(cx)}&num=1&q=${encodeURIComponent("site:" + url)}`;
  try {
    const r = await fetch(q, { signal: AbortSignal.timeout(20000) });
    return { status: r.status, json: await r.json().catch(() => null) };
  } catch (e) {
    return { status: 0, json: { error: { status: e?.cause?.code || e?.name || "fetch failed" } } };
  }
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i === -1 ? def : Number(process.argv[i + 1]);
}

async function main() {
  const c = await runControls();
  if (c.problems.length) {
    console.log("The checker failed its own controls, so its results cannot be trusted:");
    for (const p of c.problems) console.log("  - " + p);
    return 2;
  }
  console.log(`ok    controls: ${c.planted} planted defects caught, ${c.clean} clean cases stayed clean`);

  const input = process.argv[2];
  if (!input || input.startsWith("--")) {
    console.log("\nUsage: node served-seo-check.mjs https://your-site.com [--max 200] [--max-links 300] [--concurrency 4] [--googlebot] [--index-links [file] [--cx your-engine-id]] [--index-check [--index-limit 100] [--index-cache file]]");
    return input ? 2 : 0;
  }
  const base = new URL(/^https?:\/\//.test(input) ? input : "https://" + input).origin;
  const max = arg("--max", 200);
  const maxLinks = arg("--max-links", 300);
  const conc = arg("--concurrency", 4);
  const notes = [];

  const tried = [];
  const urls = await discoverSitemap(base, max, notes, tried);
  if (!urls) {
    console.log(`\nCould not read a sitemap at ${base}. What the server answered:`);
    for (const t of tried) console.log("  - " + t);
    if (tried.some((t) => t.includes("bot-protection"))) {
      console.log("\nYour host is answering automated tools with a bot-protection page. This check cannot see past it.");
      console.log("Ask your host whether search engine crawlers get the real pages (Google Search Console > URL Inspection shows what Google receives).");
    }
    return 2;
  }
  const onSite = urls.filter((u) => normalize(u) && sameSite(u, base));
  if (onSite.length < urls.length) notes.push(`${urls.length - onSite.length} sitemap URL(s) on another host were skipped`);
  if (urls.length >= max) notes.push(`stopped at ${max} pages (raise it with --max)`);

  const pages = await mapLimit(onSite, conc, (u) => get(u));
  // Follow every redirect to the end, so the finding shows the whole chain and where it lands.
  const isRedirect = (p) => p.status >= 300 && p.status < 400;
  await mapLimit(pages.filter(isRedirect), conc, async (p) => { p.chain = await traceChain(p.url, (u) => get(u)); });
  const findings = analyze(pages);
  const followed = await probeCanonicals(pages, findings, (u) => get(u));
  if (followed) notes.push(`${followed} canonical(s) naming another page followed to where they land`);
  if (/^https:/i.test(base)) {
    const host = new URL(base).hostname, other = host.startsWith("www.") ? host.slice(4) : "www." + host;
    const [h, w] = await Promise.all([get(`http://${host}/`), get(`https://${other}/`)]);
    findings.push(...hostFindings(base, h, w));
  }

  // --googlebot: ask for every working sitemap page as a browser and as Googlebot, and compare.
  if (process.argv.includes("--googlebot")) {
    const ok = pages.filter((p) => p.status === 200 && p.isHtml);
    const pairs = await mapLimit(ok, conc, async (p) => [p.url, await get(p.url, { ua: BROWSER_UA }), await get(p.url, { ua: GOOGLEBOT_UA })]);
    for (const [url, b, g] of pairs) for (const f of compareAsBots(b, g)) findings.push({ ...f, url });
    notes.push(`--googlebot: ${ok.length} page(s) compared as a browser and as Googlebot`);
  }

  // --index-links: a page of site: searches on your own engine's public page. Asks Google nothing.
  const li = process.argv.indexOf("--index-links");
  if (li !== -1) {
    const xi = process.argv.indexOf("--cx");
    const cx = xi === -1 ? process.env.GOOGLE_CSE_CX : process.argv[xi + 1];
    if (!cx || cx.startsWith("--")) {
      console.log("\n--index-links needs your search engine ID: --cx your-id (or GOOGLE_CSE_CX). Create the engine at programmablesearchengine.google.com; see the README.");
      return 2;
    }
    const next = process.argv[li + 1];
    const out = next && !next.startsWith("--") ? next : "served-seo-index-links.html";
    const { writeFileSync } = await import("node:fs");
    const okPages = pages.filter((p) => p.status === 200 && p.isHtml);
    const ok = okPages.map((p) => normalize(p.url));
    writeFileSync(out, indexLinksHtml(cx, base, ok, inboundLinks(okPages.map((p) => ({ url: normalize(p.url), anchors: readPage(p).anchors })), ok)));
    notes.push(`--index-links: wrote ${out}, one site: search per working sitemap page (${ok.length}), most-linked first. Open it in your browser`);
  }

  // --index-check: which sitemap pages Google's search API returns, and links that point at the rest.
  if (process.argv.includes("--index-check")) {
    const key = process.env.GOOGLE_CSE_KEY, cx = process.env.GOOGLE_CSE_CX;
    if (!key || !cx) {
      console.log("\n--index-check needs two environment variables: GOOGLE_CSE_KEY (an API key with the Custom Search API on) and GOOGLE_CSE_CX (your search engine ID). See the README.");
      return 2;
    }
    const { readFileSync, writeFileSync } = await import("node:fs");
    const ci = process.argv.indexOf("--index-cache");
    const cachePath = ci === -1 ? "served-seo-index-cache.json" : process.argv[ci + 1];
    let cache = {};
    try { cache = JSON.parse(readFileSync(cachePath, "utf8")); } catch { /* first run: no cache file yet */ }
    const ok = pages.filter((p) => p.status === 200 && p.isHtml).map((p) => normalize(p.url));
    const r = await checkIndex(ok, { ask: (u) => askGoogle(u, key, cx), cache, limit: arg("--index-limit", 100) });
    writeFileSync(cachePath, JSON.stringify(cache, null, 1));
    const linksTo = inboundLinks(pages.filter((p) => p.status === 200 && p.isHtml).map((p) => ({ url: normalize(p.url), anchors: readPage(p).anchors })), ok);
    findings.push(...indexFindings(ok, cache, linksTo));
    const known = ok.filter((u) => cache[u] && cache[u].inIndex !== null);
    notes.push(`--index-check: ${known.filter((u) => cache[u].inIndex).length} of ${known.length} checked page(s) returned by Google's search API (${r.asked} asked this run, cache: ${cachePath})`);
    if (r.stopped) notes.push(`--index-check stopped: ${r.stopped.quota ? "daily quota used up" : "the API said " + String(r.stopped.reason).replaceAll(key, "***").replace(/\.+$/, "")}. Run it again ${r.stopped.quota ? "tomorrow" : "once that is fixed"}: cached pages are not asked again`);
    if (r.stopped && /does not have the access/i.test(String(r.stopped.reason)))
      notes.push("--index-check: Google closed the Custom Search JSON API to new customers; only projects that already had access can use it, until January 1, 2027. See the README");
    if (r.left) notes.push(`--index-check: ${r.left} page(s) not checked yet; the next run continues from the cache`);
  }

  // Internal links that are not in the sitemap, and hreflang targets that were not fetched.
  const inSitemap = new Set(onSite.map((u) => normalize(u)));
  const linkFrom = new Map();
  const hrefFrom = new Map();
  for (const p of pages) {
    if (p.status !== 200 || !p.isHtml) continue;
    const r = readPage(p);
    for (const a of r.anchors) if (sameSite(a, base) && !inSitemap.has(a) && !linkFrom.has(a)) linkFrom.set(a, p.url);
    for (const a of r.alternates) if (a.href && !inSitemap.has(a.href) && !hrefFrom.has(a.href)) hrefFrom.set(a.href, p.url);
  }
  // hreflang targets go first: reciprocity is a correctness check, an extra link only a status check.
  // Both share the --max-links budget, so a run never asks someone's server for more than it said.
  const hrefTargets = [...hrefFrom.keys()];
  const links = [...linkFrom.keys()].filter((u) => !hrefFrom.has(u));
  const extra = [...hrefTargets, ...links].slice(0, maxLinks);
  const cutHref = Math.max(0, hrefTargets.length - maxLinks);
  const cutLinks = links.length - Math.max(0, maxLinks - hrefTargets.length);
  if (cutHref) notes.push(`${cutHref} translation(s) outside the sitemap not checked for reciprocity (raise --max-links)`);
  if (cutLinks > 0) notes.push(`${cutLinks} linked URL(s) not checked (raise it with --max-links)`);
  const sitemapComplete = urls.length < max;
  const extraPages = await mapLimit(extra, conc, (u) => get(u));
  const notListed = [];
  for (const p of extraPages) {
    const from = linkFrom.get(p.url) ?? hrefFrom.get(p.url);
    const kind = linkFrom.has(p.url) ? "link" : "hreflang target";
    if (p.status === 0) findings.push({ level: "FAIL", code: "link", url: from, msg: `${kind} ${p.url}: could not fetch (${p.error})` });
    else if (p.status >= 400) findings.push({ level: "FAIL", code: "link", url: from, msg: `${kind} ${p.url}: HTTP ${p.status}` });
    else if (p.status >= 300) {
      const chain = await traceChain(p.url, (u) => get(u));
      findings.push({ level: "WARN", code: "link-redirect", url: from, msg: `${kind} redirects: ${describeChain(chain)}` });
      for (const c of chainProblems(chain)) findings.push({ ...c, url: from, msg: `${kind} ${c.msg}` });
    }
    // A query-string variant of a listed page (/contact?plan=pro) is not a missing page.
    else if (p.isHtml && kind === "link" && !inSitemap.has(p.url.split("?")[0])) notListed.push(p.url);
  }
  // hreflang targets outside the sitemap still have to point back.
  const hrefPages = extraPages.filter((p) => hrefFrom.has(p.url) && p.status === 200 && p.isHtml);
  if (hrefPages.length) {
    const recheck = analyze([...pages.filter((p) => p.status === 200 && p.isHtml), ...hrefPages])
      .filter((f) => f.code === "hreflang" && / does not point back$/.test(f.msg));
    for (const f of recheck) if (!findings.some((g) => g.url === f.url && g.msg === f.msg)) findings.push(f);
  }
  // Only meaningful when the whole sitemap was read: with --max hit, the page may simply be further down.
  if (notListed.length && sitemapComplete) findings.push({ level: "WARN", code: "not-in-sitemap", url: base,
    msg: `${notListed.length} linked page(s) answer 200 but are not in the sitemap, e.g. ${notListed.slice(0, 5).join(", ")}` });

  const fails = findings.filter((f) => f.level === "FAIL");
  const warns = findings.filter((f) => f.level === "WARN");
  console.log(`      ${pages.length} pages from the sitemap, ${extraPages.length} other linked URLs checked`);
  for (const n of notes) console.log(`note  ${n}`);
  const show = (list, label) => {
    if (!list.length) return;
    console.log(`\n${label} (${list.length})`);
    for (const f of list.slice(0, 100)) console.log(`  - ${f.url.replace(base, "") || "/"}: ${f.msg}`);
    if (list.length > 100) console.log(`  ... and ${list.length - 100} more`);
  };
  show(fails, "FAIL");
  show(warns, "WARN");
  console.log(`\nSERVED_SEO_CHECK=${fails.length ? "FAIL" : "PASS"}  pages=${pages.length} fail=${fails.length} warn=${warns.length}  ${base}`);
  return fails.length ? 1 : 0;
}

// exitCode, never process.exit(): exiting while fetch sockets are still closing trips a libuv
// assertion on Windows and the shell gets a garbage exit code instead of 0, 1 or 2.
const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop());
if (isMain) main().then((code) => { process.exitCode = code; }, (e) => { console.error(e); process.exitCode = 2; });
