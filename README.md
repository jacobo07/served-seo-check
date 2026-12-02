# served-seo-check

A free check for the SEO basics of the pages your server really sends. No catch, nothing to buy.
If it gives you a wrong result, open an issue on this repository and I'll fix it for everyone.

Most SEO checks read your code, your CMS settings or one page at a time. Search engines read none
of that: they read the HTML that comes back from your server. That HTML can differ from what you
think you published (a plugin, a cache, a redirect, a build step), and nothing tells you.

So this script starts from your live sitemap, fetches every page in it the way a crawler would,
and checks what actually arrived. Spanish version: [LEEME.md](LEEME.md).

## Run it

You need [Node.js](https://nodejs.org) 18 or newer. Nothing else to install.

Download `served-seo-check.mjs` (or the whole repository as a ZIP), then in a terminal in that folder:

```
node served-seo-check.mjs https://your-site.com
```

It ends with one line: `SERVED_SEO_CHECK=PASS` or `SERVED_SEO_CHECK=FAIL`, and exit code 0 (no
failures), 1 (failures found) or 2 (it could not run). So you can also put it after a deploy.

Options: `--max 200` (sitemap pages to check), `--max-links 300` (other URLs to fetch),
`--concurrency 4` (requests at the same time), `--googlebot` (see below), `--ai-bots` (asks the first 20
pages as OAI-SearchBot, PerplexityBot and ClaudeBot too), `--old-urls old.txt` or `--old-urls https://old-site/sitemap.xml`
(after a migration: every old URL must still reach a live page, `--max-old 500`). Run it on your own sites.

**Does Google get the same page you do?** With `--googlebot` it asks for every sitemap page twice,
once as a normal browser and once as Googlebot, and compares status, noindex, canonical, title and
hreflang. CDN bot rules, geo redirects and cookie walls can serve a crawler a different page than the
one you see. One honest limit: it can't prove it is Google, and many hosts block bots that only
*claim* to be Google. So a 403 only for Googlebot is a WARN that tells you to check that URL in
Search Console's URL Inspection, not proof that the real Google is blocked. (Idea: Samuel Ting.)

**Are you linking to pages Google never shows?** (Idea and method: Max Aulne.) An internal link to a
page Google doesn't serve spends signal on a page that can't answer a query. Max's way needs no key
and no API:

1. Create a search engine at [programmablesearchengine.google.com](https://programmablesearchengine.google.com/controlpanel/create)
   and copy its ID (the `cx`). It has a public search page: `https://cse.google.com/cse?cx=your-cx`.
2. Run it with `--index-links`:

```
node served-seo-check.mjs https://your-site.com --index-links --cx your-cx
```

It writes `served-seo-index-links.html` (or the name you put after `--index-links`): one link per
working sitemap page, which opens your engine already searching `site:` that page, plus how many of
your pages link to it. The most-linked pages come first, because a page nobody links to costs you no
signal. If the exact address isn't in the results, Google probably isn't serving it from its main
index: improve that page, or move its links to one that shows up. `site:` also finds the pages below
an address (a blog index finds its posts), so look for that exact address. At the top there's also a
`site:` link for your whole site, to compare the count with your sitemap. The script asks Google
nothing: you open the searches yourself.

Tested on my own site: `site:` for the whole site gives about 63 results for 72 sitemap pages, a
single post comes back with its exact address, and a made-up address gives "no results". Honest
limits: Google doesn't publish which pages sit in a secondary index, so "not there" is a strong sign,
not proof; confirm a page in Search Console before you rewrite it. And per Max's post, Google is
retiring the "search the entire web" option on January 1, 2027; this works the same with your site as
a source.

**If your Google Cloud project already had access to the Custom Search JSON API**, `--index-check`
does the same on its own, without opening anything: it asks the API for `site:<url>` for every page,
WARNs about the ones that return nothing and the pages linking to them, and keeps the answers for 7
days in `served-seo-index-cache.json` (`--index-cache file`) so the 100 free queries a day cover a big
site over several runs (`--index-limit 100` caps each run). Key and `cx` go in environment variables,
never on the command line:

```
GOOGLE_CSE_KEY=your-key GOOGLE_CSE_CX=your-cx node served-seo-check.mjs https://your-site.com --index-check
```

(PowerShell: `$env:GOOGLE_CSE_KEY="your-key"; $env:GOOGLE_CSE_CX="your-cx"` first.) Google has closed
that API to new customers and shuts it down on January 1, 2027: a project created now gets
`403: This project does not have the access to Custom Search JSON API`, and this check says so and
stops (it happened on my own new key). A quota or key error never marks a page as out. For almost
everyone, `--index-links` is the way.

## What it checks

| Level | What |
|---|---|
| FAIL | a sitemap page that does not answer 200, or that redirects (the whole chain is shown, hop by hop) |
| FAIL | redirects that loop, end in an error, or go on for more than 10 hops |
| FAIL | with `--googlebot`: Googlebot gets a different status, noindex, canonical, title or hreflang than a browser |
| FAIL | a sitemap page marked `noindex` (meta tag or `X-Robots-Tag` header) |
| FAIL | no `<title>`, or more than one |
| FAIL | more than one meta description |
| FAIL | more than one canonical, or a canonical that points to a different page; then it follows that page and says if it redirects, sends you back to this page, loops or errors (idea: claude-seo; asked for by Erwin Verbeek) |
| FAIL | hreflang: an invalid language code, a set that does not include the page itself, the same language pointing to two pages, or a translation that does not point back |
| FAIL | a JSON-LD block that does not parse |
| FAIL | an internal link that answers 4xx or 5xx |
| FAIL | a sitemap page that robots.txt blocks for Googlebot, so Google never reads its canonical or noindex (Aaron Agius) |
| FAIL | with `--old-urls`: an old URL that no longer reaches a live page (Sanel Delic) |
| WARN | no meta description, no canonical, no `<h1>` or more than one |
| WARN | two pages with the same title or the same description |
| WARN | an internal link that redirects (with its whole chain), and 2 or more redirects in a row (idea: Erwin Verbeek) |
| WARN | with `--googlebot`: a browser gets the page, a Googlebot user agent gets 401, 403 or 429 |
| WARN | linked pages that work but are not in the sitemap |
| WARN | no `lang` on `<html>`, no meta viewport, no character set (meta or header), a meta refresh, an `og:url` that differs from the canonical (from claude-seo) |
| WARN | images with no `alt` (`alt=""`, `aria-hidden` and `role="presentation"` count as decorative), `http://` resources on an https page, a `nofollow` page, template filler text (from claude-seo) |
| WARN | robots.txt blocks an AI search crawler (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot...) from your homepage; a bot with its own group ignores the `*` rules, as crawlers do (Mark Woodcock, Horia Basca). Blocking training crawlers like GPTBot is your choice and isn't reported |
| WARN | sitemap `lastmod` in the future, or the same on every page (Erwin Verbeek) |
| WARN | almost no text before JavaScript runs (an empty app root, or a noscript asking for JavaScript): AI crawlers don't run it (Aaron Agius, Erwin Verbeek) |
| WARN | FAQ questions in the schema that the page doesn't show (Martin Andrew) |
| WARN | a `sameAs` link that answers 404 or 410 (Andy Nelson) |
| WARN | hreflang sets with no `x-default`, once for the site (Charles Floate) |
| WARN | with `--ai-bots`: a browser gets the page, an AI crawler user agent is refused or gets a challenge page, so check your CDN or firewall bot settings (Edvin Berggren) |
| WARN | with `--old-urls`: an old URL that takes 2+ redirects, or answers 410 |
| WARN | `http://` that doesn't redirect to `https://`, or does it with a temporary 302/307; the www and bare host both serving the site (from claude-seo) |
| extra | with `--index-links`: an HTML page with one `site:` search per sitemap page, for you to look at (idea: Max Aulne) |
| WARN | with `--index-check`: a sitemap page Google's search API returns nothing for, and the pages that link to it (idea: Max Aulne) |

A site in one language does not need hreflang, so pages without it are fine. Only clear errors are
FAIL; the debatable ones are WARN, so a PASS with warnings is a reasonable state.

## Why you can trust a PASS

Before it looks at your site, the script runs itself on pages that are broken on purpose: 97 planted
defects that it must catch, and 3 clean pages that must stay clean. The redirect checks run against a
small fake server (a 2-hop chain with a relative `Location`, a loop, a chain that ends in a 404), so
the hop-following itself is tested, not just the verdict. One of the clean pages is
written the way WordPress and hand-made HTML write tags (other attribute order, other case, other
quotes), because a check that only understands one CMS reports errors that are not there. If any
of those controls fails, it stops and tells you instead of giving you a result.

Tested before publishing on four live sites: two Next.js sites, a multilingual WordPress site with
15 languages, and a WordPress site whose host blocks automated tools (see below).

## What it does not do

- It does not run JavaScript. If your content only appears after scripts run, this shows you what a
  crawler gets before that, which is exactly the point, but it will not see the finished page.
- It does not measure speed, Core Web Vitals, rankings or content quality.
- It does not prove Google indexes you. Google Search Console does that.

**If your host has bot protection**, it may answer this script (and other tools) with a challenge
page instead of your sitemap. The script says so plainly instead of pretending you have no sitemap.
That is not necessarily a problem for Google, but it is worth asking your host, and checking a page
in Search Console's URL Inspection.

## Ideas from the community

Version 1.6 came out of reading every post in the AI SEO Rainmakers community on Skool and keeping only the
advice a script can check on a live site. Each row above names who it came from: Aaron Agius, Andy Nelson,
Charles Floate, Edvin Berggren, Erwin Verbeek, Horia Basca, Mark Woodcock, Martin Andrew and Sanel Delic.
Earlier ideas: Erwin Verbeek (redirect chains, canonical probe), Samuel Ting (`--googlebot`), Max Aulne (index
check). If you have one, open an issue and it goes in with your name.

## For the full audit: claude-seo

This script is the quick alarm after a deploy. For everything it doesn't do (E-E-A-T, generating schema, GEO and AI search,
backlinks, local SEO, Core Web Vitals, reports), use [claude-seo](https://github.com/AgriciDaniel/claude-seo) by Daniel
Agrici, a free Claude Code skill with 29 sub-skills. The page and host checks marked "from claude-seo" above are his ideas,
rewritten here as dependency-free JavaScript with their own planted controls. claude-seo is MIT licensed,
Copyright (c) 2026 agricidaniel.

## If something goes wrong

If it says FAIL about something that is fine, or PASS about something that is broken, open an issue
on this repository with the address and the output, or write to me. I'll fix it for everyone.

Talk soon, Jacobo López-Cortijo ([jacobolopezcortijo.com](https://jacobolopezcortijo.com))

## License

Apache-2.0, see [LICENSE](LICENSE).
