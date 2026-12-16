# SEO Agent

A Claude Code agent that does SEO for **any website you add as a project**: market research,
competitor research, keyword research, on-page keyword insertion and technical fixes, backlink
prospecting with outreach drafts, and a tracking plan.

## Quick start (inside Claude Code, in this folder)

```
/seo-new https://clientsite.com          add a website as a project
/seo-projects                            list projects + latest scores
/seo clientsite                          full run: market → competitors → keywords → on-page → backlinks → plan
```

## All commands

| Command | What it does |
| --- | --- |
| `/seo-new <domain> [local folder]` | Adds a project, fills in business/market/seed keywords from the live site, runs a first audit. |
| `/seo-projects` | Lists projects with their last audit date and score. |
| `/seo <project>` | Full run, phases 1–6. Asks before changing any page. |
| `/seo-market <project>` | Audience, search intent, top questions, trends. |
| `/seo-competitors <project>` | Who really ranks on Google, their content gaps and link sources. |
| `/seo-keywords <project>` | Keyword research and clusters; one primary keyword per page, saved to the project. |
| `/seo-optimize <project> [page]` | Inserts keywords into title, meta, H1, headings, copy, alt text; adds canonical, Open Graph, JSON-LD, sitemap. Before/after score. |
| `/seo-backlinks <project>` | Real backlink prospects in `backlinks/prospects.csv` + drafted outreach emails. |
| `/seo-audit <project>` | Quick scored audit, no web research. |

You can also just say: "use the seo-agent on <project> to …".

## Projects

Each project lives in `seo/projects/<project>/`:

```
project.json             domain, local site folder (optional), CMS, business, market, audience,
                         seed keywords, competitors, and the keywords assigned to each page
reports/                 dated research reports and audits (the agent builds on earlier ones)
backlinks/prospects.csv  outreach tracker
output/                  sitemap.xml, robots.txt and paste-ready page changes for live sites
```

Two kinds of project:

- **Local** — you have the site's files (give `--path`). The agent edits the HTML directly.
- **Live-only** — just a domain (WordPress, Shopify, Wix, anything). The agent crawls the live
  site and writes exact copy-paste changes to `output/`, or applies them through a connected
  CMS/host when you allow it.

## The command-line tool (works without Claude)

```bash
python3 seo/tools/seo.py new acme --name "Acme Plumbing" --domain https://acme.com --market "Austin, TX" --seeds "plumber austin, water heater repair"
python3 seo/tools/seo.py list
python3 seo/tools/seo.py audit acme            # crawls up to 30 pages (--max-pages N)
python3 seo/tools/seo.py keywords acme / "plumber austin"
python3 seo/tools/seo.py sitemap acme
```

Python 3.9+ only, no packages to install.

## Limits, honestly

- No one can guarantee a #1 ranking. The agent does the work and measures it; results usually take 3–6+ months.
- Search volume and difficulty are **estimates** from Google results. Paste Search Console, Keyword Planner, Ahrefs or Semrush exports and the agent will use the real numbers.
- Backlinks: it finds white-hat opportunities and drafts pitches; **you** send them. It won't buy links or spam.
- Run it in Claude Code on your own computer for full web access; cloud sessions may only reach allow-listed websites.
