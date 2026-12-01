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
`--concurrency 4` (requests at the same time), `--googlebot` (see below). Run it on your own sites.

**Does Google get the same page you do?** With `--googlebot` it asks for every sitemap page twice,
once as a normal browser and once as Googlebot, and compares status, noindex, canonical, title and
hreflang. CDN bot rules, geo redirects and cookie walls can serve a crawler a different page than the
one you see. One honest limit: it can't prove it is Google, and many hosts block bots that only
*claim* to be Google. So a 403 only for Googlebot is a WARN that tells you to check that URL in
Search Console's URL Inspection, not proof that the real Google is blocked. (Idea: Samuel Ting.)

**Are you linking to pages Google never shows?** (Idea and method: Max Aulne.) An internal link to a
page Google doesn't serve spends signal on a page that can't answer a query. With `--index-check` it
asks Google's Programmable Search Engine for `site:<url>` for every working sitemap page. A page that
returns nothing is a WARN, and so is every page in your sitemap that links to it, so you know which
links to move or which page to improve first. Setup, once:

1. Create an engine at [programmablesearchengine.google.com](https://programmablesearchengine.google.com)
   with your site as a source, and copy its ID (the `cx`).
2. In Google Cloud, turn on the Custom Search API and create an API key.
3. Put both in environment variables, never on the command line, then run it:

```
GOOGLE_CSE_KEY=your-key GOOGLE_CSE_CX=your-cx node served-seo-check.mjs https://your-site.com --index-check
```

(PowerShell: `$env:GOOGLE_CSE_KEY="your-key"; $env:GOOGLE_CSE_CX="your-cx"` first.)

The free tier gives 100 queries a day. Answers are saved in `served-seo-index-cache.json` (change it
with `--index-cache file`) and reused for 7 days, so a big site gets checked over several days: run it
again tomorrow and it carries on where it stopped. `--index-limit 100` caps the queries per run. Honest
limits: Google doesn't publish which pages sit in a secondary index, so "returns nothing" is a strong
sign, not proof; confirm a page in Search Console before you rewrite it. A quota or key error never
marks a page as out: the run just stops and says why. And per Max's post, Google is retiring the
"search the entire web" option on January 1, 2027; adding your site as a source is what this uses.

**Who can still use it:** Google has closed the Custom Search JSON API to new customers and shuts it down on January 1, 2027. A project created now gets `403: This project does not have the access to Custom Search JSON API`, and this check says so and stops (it happened on my own new key, so it's tested). If your Google Cloud project already had access, it works until then. Google points new users to Vertex AI Search instead; this tool doesn't support it yet.

## What it checks

| Level | What |
|---|---|
| FAIL | a sitemap page that does not answer 200, or that redirects (the whole chain is shown, hop by hop) |
| FAIL | redirects that loop, end in an error, or go on for more than 10 hops |
| FAIL | with `--googlebot`: Googlebot gets a different status, noindex, canonical, title or hreflang than a browser |
| FAIL | a sitemap page marked `noindex` (meta tag or `X-Robots-Tag` header) |
| FAIL | no `<title>`, or more than one |
| FAIL | more than one meta description |
| FAIL | more than one canonical, or a canonical that points to a different page |
| FAIL | hreflang: an invalid language code, a set that does not include the page itself, the same language pointing to two pages, or a translation that does not point back |
| FAIL | a JSON-LD block that does not parse |
| FAIL | an internal link that answers 4xx or 5xx |
| WARN | no meta description, no canonical, no `<h1>` or more than one |
| WARN | two pages with the same title or the same description |
| WARN | an internal link that redirects (with its whole chain), and 2 or more redirects in a row (idea: Erwin Verbeek) |
| WARN | with `--googlebot`: a browser gets the page, a Googlebot user agent gets 401, 403 or 429 |
| WARN | linked pages that work but are not in the sitemap |
| WARN | with `--index-check`: a sitemap page Google's search API returns nothing for, and the pages that link to it (idea: Max Aulne) |

A site in one language does not need hreflang, so pages without it are fine. Only clear errors are
FAIL; the debatable ones are WARN, so a PASS with warnings is a reasonable state.

## Why you can trust a PASS

Before it looks at your site, the script runs itself on pages that are broken on purpose: 37 planted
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

## If something goes wrong

If it says FAIL about something that is fine, or PASS about something that is broken, open an issue
on this repository with the address and the output, or write to me. I'll fix it for everyone.

Talk soon, Jacobo López-Cortijo ([jacobolopezcortijo.com](https://jacobolopezcortijo.com))

## License

Apache-2.0, see [LICENSE](LICENSE).
