---
description: Insert target keywords and fix on-page/technical SEO on the site pages
argument-hint: [optional page, e.g. index.html]
---
Use the seo-agent subagent to run phase 4 (on-page optimization). Page(s): $ARGUMENTS (all pages in seo/seo.config.json if empty).

Run `python3 seo/tools/seo.py audit` first, make the edits, re-run it, and report the before/after scores and keyword placement table. If no primary keyword is assigned yet, run phase 3 first.
