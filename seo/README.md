# SEO Agent

A Claude Code agent that researches, optimizes and tracks SEO for this site.

## How to use it

In Claude Code, in this repository, type one of these:

| Command | What it does |
| --- | --- |
| `/seo` | Full run: market → competitors → keywords → on-page → backlinks → 30/60/90-day plan. Asks before editing pages. |
| `/seo-market` | Audience, search intent, top questions, trends. |
| `/seo-competitors [urls]` | Finds who ranks on Google, their content gaps and link sources. |
| `/seo-keywords [seeds]` | Keyword research, clusters, and one primary keyword per page (saved to the config). |
| `/seo-optimize [page]` | Inserts keywords into title, meta, H1, headings, copy, alt text; adds canonical, Open Graph, JSON-LD, sitemap. Before/after score. |
| `/seo-backlinks` | Finds real backlink prospects, adds them to `backlinks/prospects.csv`, drafts outreach emails. |
| `/seo-audit` | Quick scored audit, no web research. |

Or just ask: "use the seo-agent to …". The agent itself is defined in `.claude/agents/seo-agent.md`.

## Files

- `seo.config.json` — brand, **live domain**, market, seed keywords, competitors, and the keyword assigned to each page. Set `site.domain` before generating the sitemap.
- `tools/seo.py` — offline auditor (no installs needed): `audit`, `keywords`, `sitemap`.
- `reports/` — dated research reports and audits; the agent reads past ones to build on them.
- `backlinks/prospects.csv` — outreach tracker.

## Limits, honestly

- Nobody can guarantee a #1 ranking; the agent does the work and measures it.
- Search volumes and difficulty are **estimates** from Google results, not from paid tools. Paste exports from Google Search Console, Keyword Planner, Ahrefs or Semrush into the chat and the agent will use the real numbers.
- Backlinks: the agent finds and pitches white-hat opportunities; **you** send the emails. It will not buy links or spam, which gets sites penalised.
- Rankings depend on a live domain, Google Search Console verification, and time (typically 3–6+ months).
