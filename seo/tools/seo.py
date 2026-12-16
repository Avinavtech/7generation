#!/usr/bin/env python3
"""On-page SEO toolkit for the SEO agent. Standard library only.

Subcommands
  audit     Score every HTML page against technical and on-page SEO checks,
            including where each target keyword appears. Writes a Markdown
            and a JSON report to seo/reports/.
  keywords  Show where a list of keywords appears on one page (density and
            placement), to check a keyword insertion before and after.
  sitemap   Generate sitemap.xml (and robots.txt if missing) from the HTML
            pages, using site.domain from seo/seo.config.json.

Examples
  python3 seo/tools/seo.py audit
  python3 seo/tools/seo.py keywords index.html "rental income" "passive income"
  python3 seo/tools/seo.py sitemap
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CONFIG_PATH = REPO / "seo" / "seo.config.json"
REPORTS = REPO / "seo" / "reports"
SKIP_DIRS = {".git", "node_modules", ".claude", "seo"}


# --------------------------------------------------------------------------- parsing
class PageParser(HTMLParser):
    """Collects the SEO-relevant parts of one HTML document."""

    VOID_SKIP = {"script", "style", "noscript", "template", "svg"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.lang = None
        self.title = ""
        self.meta: dict[str, str] = {}
        self.links_rel: dict[str, str] = {}
        self.headings: list[tuple[int, str]] = []
        self.images: list[dict] = []
        self.anchors: list[dict] = []
        self.jsonld: list[str] = []
        self.text_parts: list[str] = []
        self._stack: list[str] = []
        self._skip_depth = 0
        self._in_title = False
        self._heading: list | None = None
        self._anchor: dict | None = None
        self._jsonld_buf: list[str] | None = None

    def handle_starttag(self, tag, attrs):
        a = {k: (v or "") for k, v in attrs}
        if tag == "html":
            self.lang = a.get("lang")
        elif tag == "title":
            self._in_title = True
        elif tag == "meta":
            key = (a.get("name") or a.get("property") or "").lower()
            if key:
                self.meta[key] = a.get("content", "")
            if a.get("charset"):
                self.meta["charset"] = a["charset"]
        elif tag == "link" and a.get("rel"):
            for rel in a["rel"].lower().split():
                self.links_rel.setdefault(rel, a.get("href", ""))
        elif re.fullmatch(r"h[1-6]", tag):
            self._heading = [int(tag[1]), []]
        elif tag == "img":
            self.images.append({"src": a.get("src", ""), "alt": a.get("alt"),
                                "width": a.get("width"), "height": a.get("height"),
                                "loading": a.get("loading")})
        elif tag == "a":
            self._anchor = {"href": a.get("href", ""), "rel": a.get("rel", ""), "text": []}
        elif tag == "script" and a.get("type", "").lower() == "application/ld+json":
            self._jsonld_buf = []

        if tag in self.VOID_SKIP:
            self._skip_depth += 1

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False
        elif re.fullmatch(r"h[1-6]", tag) and self._heading:
            self.headings.append((self._heading[0], " ".join("".join(self._heading[1]).split())))
            self._heading = None
        elif tag == "a" and self._anchor is not None:
            self._anchor["text"] = " ".join("".join(self._anchor["text"]).split())
            self.anchors.append(self._anchor)
            self._anchor = None
        elif tag == "script" and self._jsonld_buf is not None:
            self.jsonld.append("".join(self._jsonld_buf))
            self._jsonld_buf = None
        if tag in self.VOID_SKIP and self._skip_depth:
            self._skip_depth -= 1

    def handle_data(self, data):
        if self._jsonld_buf is not None:
            self._jsonld_buf.append(data)
            return
        if self._in_title:
            self.title += data
            return
        if self._skip_depth:
            return
        self.text_parts.append(data)
        if self._heading is not None:
            self._heading[1].append(data)
        if self._anchor is not None:
            self._anchor["text"].append(data)

    @property
    def text(self) -> str:
        return " ".join(" ".join(self.text_parts).split())


def parse(path: Path) -> PageParser:
    p = PageParser()
    p.feed(path.read_text(encoding="utf-8", errors="replace"))
    p.title = " ".join(p.title.split())
    return p


# --------------------------------------------------------------------------- helpers
def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def contains(haystack: str, kw: str) -> bool:
    h, k = f" {norm(haystack)} ", f" {norm(kw)} "
    return k.strip() != "" and k in h


def count(haystack: str, kw: str) -> int:
    k = norm(kw)
    if not k:
        return 0
    return len(re.findall(rf"(?<![a-z0-9]){re.escape(k)}(?![a-z0-9])", norm(haystack)))


def words(s: str) -> list[str]:
    return norm(s).split()


def load_config() -> dict:
    if not CONFIG_PATH.exists():
        sys.exit(f"Missing {CONFIG_PATH.relative_to(REPO)}")
    return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))


def html_pages(root: Path) -> list[Path]:
    out = []
    for p in sorted(root.rglob("*.html")):
        if not any(part in SKIP_DIRS for part in p.relative_to(root).parts):
            out.append(p)
    return out


def page_url(domain: str, rel: str) -> str:
    rel = rel.replace("\\", "/")
    if rel == "index.html":
        rel = ""
    elif rel.endswith("/index.html"):
        rel = rel[: -len("index.html")]
    return domain.rstrip("/") + "/" + rel


# --------------------------------------------------------------------------- keyword placement
def keyword_report(p: PageParser, rel: str, kw: str) -> dict:
    body = p.text
    total = max(len(words(body)), 1)
    n = count(body, kw)
    first100 = " ".join(words(body)[:100])
    h1s = [t for lvl, t in p.headings if lvl == 1]
    h2s = [t for lvl, t in p.headings if lvl in (2, 3)]
    alts = " ".join(i["alt"] or "" for i in p.images)
    return {
        "keyword": kw,
        "count": n,
        "density_pct": round(100 * n * len(words(kw)) / total, 2),
        "in_title": contains(p.title, kw),
        "in_meta_description": contains(p.meta.get("description", ""), kw),
        "in_h1": any(contains(h, kw) for h in h1s),
        "in_h2_h3": any(contains(h, kw) for h in h2s),
        "in_first_100_words": contains(first100, kw),
        "in_url": contains(rel.replace("-", " ").replace("/", " "), kw),
        "in_img_alt": contains(alts, kw),
    }


# --------------------------------------------------------------------------- audit
def audit_page(path: Path, root: Path, cfg: dict) -> dict:
    rel = str(path.relative_to(root)).replace("\\", "/")
    p = parse(path)
    page_cfg = cfg.get("pages", {}).get(rel, {})
    checks: list[dict] = []

    def check(name, ok, weight, fix, detail=""):
        checks.append({"check": name, "pass": bool(ok), "weight": weight, "fix": fix, "detail": detail})

    title = p.title
    desc = p.meta.get("description", "")
    h1s = [t for lvl, t in p.headings if lvl == 1]
    word_count = len(words(p.text))

    check("Title present", title, 8, "Add a unique <title>.")
    check("Title length 30–60 chars", 30 <= len(title) <= 60, 4,
          "Keep the title between 30 and 60 characters so Google does not truncate it.",
          f"{len(title)} chars")
    check("Meta description present", desc, 6, "Add <meta name=\"description\">.")
    check("Meta description 70–160 chars", 70 <= len(desc) <= 160, 3,
          "Write a 70–160 character description that sells the click.", f"{len(desc)} chars")
    check("Exactly one H1", len(h1s) == 1, 6, "Use one H1 per page.", f"{len(h1s)} H1")
    levels = [lvl for lvl, _ in p.headings]
    skips = [f"H{a}→H{b}" for a, b in zip(levels, levels[1:]) if b > a + 1]
    check("No skipped heading levels", not skips, 2, "Don't jump heading levels (e.g. H2 straight to H4).",
          ", ".join(skips[:5]))
    check("html lang set", p.lang, 2, "Add lang=\"en\" (or the right language) to <html>.")
    check("Viewport meta", "viewport" in p.meta, 3, "Add a responsive viewport meta tag.")
    check("Canonical URL", p.links_rel.get("canonical"), 5, "Add <link rel=\"canonical\" href=\"https://your-domain/page\">.")
    robots = p.meta.get("robots", "")
    check("Indexable (no noindex)", "noindex" not in robots.lower(), 10, "Remove noindex from meta robots.", robots)
    check("Open Graph tags", all(k in p.meta for k in ("og:title", "og:description", "og:image")), 3,
          "Add og:title, og:description, og:image (and og:url) for rich social shares.")
    check("Twitter card", "twitter:card" in p.meta, 1, "Add <meta name=\"twitter:card\" content=\"summary_large_image\">.")
    check("Favicon", "icon" in p.links_rel, 1, "Add a favicon link.")

    jsonld_types, jsonld_errors = [], []
    for block in p.jsonld:
        try:
            data = json.loads(block)
            items = data if isinstance(data, list) else data.get("@graph", [data])
            for it in items:
                t = it.get("@type") if isinstance(it, dict) else None
                jsonld_types += t if isinstance(t, list) else [t] if t else []
        except json.JSONDecodeError as e:
            jsonld_errors.append(str(e))
    check("Structured data (JSON-LD)", jsonld_types and not jsonld_errors, 5,
          "Add valid JSON-LD (Organization, WebSite, FAQPage, LocalBusiness, Article... as fits).",
          ", ".join(jsonld_types) or "; ".join(jsonld_errors))

    missing_alt = [i["src"] or "(inline)" for i in p.images if i["alt"] is None]
    check("All images have alt", not missing_alt, 3, "Add descriptive alt text to every <img>.",
          ", ".join(missing_alt[:5]))
    check("Content depth ≥ 600 words", word_count >= 600, 5,
          "Thin content rarely ranks; expand with genuinely useful sections.", f"{word_count} words")

    internal = [a for a in p.anchors if a["href"] and not re.match(r"^(https?:|mailto:|tel:)", a["href"])]
    page_links = [a for a in internal if not a["href"].startswith("#")]
    check("Links to other pages on the site", page_links, 3,
          "A single page can only rank for a few terms. Add dedicated pages per topic and link between them.",
          f"{len(page_links)} page links, {len(internal) - len(page_links)} in-page anchors")
    generic = [a["text"] for a in p.anchors if norm(a["text"]) in {"click here", "here", "read more", "learn more", "more"}]
    check("Descriptive anchor text", not generic, 1, "Replace 'click here'-style anchors with descriptive text.",
          ", ".join(generic[:5]))

    kw_results = []
    primary = page_cfg.get("primary_keyword")
    if primary:
        kr = keyword_report(p, rel, primary)
        kw_results.append(kr)
        check(f"Primary keyword in title ('{primary}')", kr["in_title"], 6, "Put the primary keyword near the start of the title.")
        check("Primary keyword in H1", kr["in_h1"], 5, "Work the primary keyword naturally into the H1.")
        check("Primary keyword in meta description", kr["in_meta_description"], 3, "Use the primary keyword in the meta description.")
        check("Primary keyword in first 100 words", kr["in_first_100_words"], 4, "Mention the primary keyword early in the body copy.")
        check("Primary keyword in an H2/H3", kr["in_h2_h3"], 2, "Use the keyword or a close variant in a subheading.")
        check("Primary keyword density 0.5–2.5%", 0.5 <= kr["density_pct"] <= 2.5, 3,
              "Aim for natural use: below 0.5% is weak, above 2.5% reads as stuffing.", f"{kr['density_pct']}%")
    else:
        check("Primary keyword assigned", False, 6,
              f"Set pages.\"{rel}\".primary_keyword in seo/seo.config.json (run keyword research first).")
    for kw in page_cfg.get("secondary_keywords", []):
        kw_results.append(keyword_report(p, rel, kw))
    missing_secondary = [k["keyword"] for k in kw_results[1 if primary else 0:] if k["count"] == 0]
    if page_cfg.get("secondary_keywords"):
        check("All secondary keywords used", not missing_secondary, 3,
              "Work each secondary keyword in at least once where it reads naturally.",
              ", ".join(missing_secondary))

    total = sum(c["weight"] for c in checks)
    got = sum(c["weight"] for c in checks if c["pass"])
    return {
        "page": rel, "score": round(100 * got / total), "title": title, "meta_description": desc,
        "h1": h1s, "word_count": word_count, "headings": p.headings, "checks": checks, "keywords": kw_results,
    }


def site_checks(root: Path, cfg: dict) -> list[dict]:
    domain = cfg.get("site", {}).get("domain", "")
    out = [
        {"check": "robots.txt exists", "pass": (root / "robots.txt").exists(),
         "fix": "Run `python3 seo/tools/seo.py sitemap` to create robots.txt."},
        {"check": "sitemap.xml exists", "pass": (root / "sitemap.xml").exists(),
         "fix": "Run `python3 seo/tools/seo.py sitemap`, then submit it in Google Search Console."},
        {"check": "Real domain configured", "pass": bool(domain) and ".example" not in domain,
         "fix": "Set site.domain in seo/seo.config.json to the live https:// domain."},
        {"check": "More than one indexable page", "pass": len(html_pages(root)) > 1,
         "fix": "Create a page per keyword cluster (see keyword plan); one page cannot rank for everything."},
    ]
    return out


def cmd_audit(args) -> None:
    cfg = load_config()
    root = (REPO / cfg.get("site", {}).get("root", ".")).resolve()
    pages = [audit_page(p, root, cfg) for p in html_pages(root)]
    site = site_checks(root, cfg)
    stamp = dt.date.today().isoformat()

    lines = [f"# SEO audit — {stamp}", ""]
    lines.append(f"Site: {cfg.get('site', {}).get('domain', '(not set)')}  ")
    lines.append(f"Pages audited: {len(pages)}  ")
    if pages:
        lines.append(f"Average on-page score: **{round(sum(p['score'] for p in pages) / len(pages))}/100**")
    lines += ["", "## Site-wide", ""]
    for c in site:
        lines.append(f"- {'✅' if c['pass'] else '❌'} {c['check']}" + ("" if c["pass"] else f" — {c['fix']}"))
    for pg in pages:
        lines += ["", f"## `{pg['page']}` — {pg['score']}/100", "",
                  f"- Title: {pg['title'] or '(none)'}",
                  f"- Meta description: {pg['meta_description'] or '(none)'}",
                  f"- Words: {pg['word_count']}", "", "### Fixes, highest impact first", ""]
        fails = sorted((c for c in pg["checks"] if not c["pass"]), key=lambda c: -c["weight"])
        if not fails:
            lines.append("- None. All checks pass.")
        for c in fails:
            d = f" ({c['detail']})" if c["detail"] else ""
            lines.append(f"- **{c['check']}**{d}: {c['fix']}")
        passes = [c["check"] for c in pg["checks"] if c["pass"]]
        if passes:
            lines += ["", "Passing: " + "; ".join(passes)]
        if pg["keywords"]:
            lines += ["", "### Keyword placement", "",
                      "| Keyword | Count | Density | Title | Meta | H1 | H2/H3 | First 100 | Alt |",
                      "|---|---|---|---|---|---|---|---|---|"]
            yn = lambda b: "✅" if b else "—"
            for k in pg["keywords"]:
                lines.append(f"| {k['keyword']} | {k['count']} | {k['density_pct']}% | {yn(k['in_title'])} | "
                             f"{yn(k['in_meta_description'])} | {yn(k['in_h1'])} | {yn(k['in_h2_h3'])} | "
                             f"{yn(k['in_first_100_words'])} | {yn(k['in_img_alt'])} |")

    REPORTS.mkdir(parents=True, exist_ok=True)
    md = REPORTS / f"{stamp}-audit.md"
    md.write_text("\n".join(lines) + "\n", encoding="utf-8")
    (REPORTS / f"{stamp}-audit.json").write_text(
        json.dumps({"date": stamp, "site": site, "pages": pages}, indent=2), encoding="utf-8")
    print("\n".join(lines))
    print(f"\nSaved {md.relative_to(REPO)} and {stamp}-audit.json")


def cmd_keywords(args) -> None:
    path = (REPO / args.page).resolve()
    p = parse(path)
    rel = args.page
    print(f"{rel}: {len(words(p.text))} words\n")
    print(f"{'keyword':32} {'n':>3} {'dens%':>6}  title meta h1 h2/3 first100 alt")
    for kw in args.keywords:
        k = keyword_report(p, rel, kw)
        f = lambda b: " ✓  " if b else " ·  "
        print(f"{kw[:32]:32} {k['count']:>3} {k['density_pct']:>6}  {f(k['in_title'])} {f(k['in_meta_description'])}"
              f"{f(k['in_h1'])} {f(k['in_h2_h3'])}  {f(k['in_first_100_words'])}   {f(k['in_img_alt'])}")


def cmd_sitemap(args) -> None:
    cfg = load_config()
    root = (REPO / cfg.get("site", {}).get("root", ".")).resolve()
    domain = cfg.get("site", {}).get("domain", "").rstrip("/")
    if not domain.startswith("http"):
        sys.exit("Set site.domain (https://...) in seo/seo.config.json first.")
    if ".example" in domain:
        print("WARNING: site.domain is still a placeholder; regenerate after setting the real domain.")
    today = dt.date.today().isoformat()
    urls = []
    for pth in html_pages(root):
        if "noindex" in parse(pth).meta.get("robots", "").lower():
            continue
        rel = str(pth.relative_to(root)).replace("\\", "/")
        prio = "1.0" if rel == "index.html" else "0.8"
        urls.append(f"  <url>\n    <loc>{page_url(domain, rel)}</loc>\n    <lastmod>{today}</lastmod>\n"
                    f"    <priority>{prio}</priority>\n  </url>")
    xml = ('<?xml version="1.0" encoding="UTF-8"?>\n'
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "\n".join(urls) + "\n</urlset>\n")
    (root / "sitemap.xml").write_text(xml, encoding="utf-8")
    print(f"Wrote sitemap.xml with {len(urls)} URL(s).")
    robots = root / "robots.txt"
    if not robots.exists():
        robots.write_text(f"User-agent: *\nAllow: /\n\nSitemap: {domain}/sitemap.xml\n", encoding="utf-8")
        print("Wrote robots.txt.")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("audit").set_defaults(fn=cmd_audit)
    k = sub.add_parser("keywords")
    k.add_argument("page")
    k.add_argument("keywords", nargs="+")
    k.set_defaults(fn=cmd_keywords)
    sub.add_parser("sitemap").set_defaults(fn=cmd_sitemap)
    args = ap.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
