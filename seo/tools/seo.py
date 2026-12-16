#!/usr/bin/env python3
"""SEO Agent toolkit: multi-project, standard library only.

Every website you work on is a *project* in seo/projects/<slug>/:
  project.json            settings: domain, where the site's files are, market, keywords, competitors
  reports/                dated research reports and audits
  backlinks/prospects.csv backlink outreach tracker
  output/                 generated files to upload (sitemap.xml, robots.txt, paste-ready changes)

Commands
  new <slug> [options]          create a project
  list                          list projects with their latest audit score
  audit <slug>                  score every page (local files, or crawl the live site)
  keywords <slug> <page> KW...  keyword placement and density on one page
  sitemap <slug>                generate sitemap.xml (+ robots.txt if missing)

Examples
  python3 seo/tools/seo.py new acme-plumbing --name "Acme Plumbing" --domain https://acmeplumbing.com \\
      --market "Austin, TX" --seeds "plumber austin, emergency plumber, water heater repair"
  python3 seo/tools/seo.py new my-site --domain https://example.com --path ~/code/my-site
  python3 seo/tools/seo.py audit acme-plumbing
  python3 seo/tools/seo.py keywords acme-plumbing / "plumber austin" "emergency plumber"
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

SEO_DIR = Path(__file__).resolve().parents[1]
PROJECTS = SEO_DIR / "projects"
TEMPLATE = PROJECTS / "_template" / "project.json"
SKIP_DIRS = {".git", "node_modules", ".claude", ".next", "dist-cache", "vendor"}
UA = "Mozilla/5.0 (compatible; SEO-Agent-Audit/1.0)"
PROSPECTS_HEADER = "url,domain,type,topic_fit,contact_route,pitch_angle,status,date_added,notes\n"


# --------------------------------------------------------------------------- parsing
class PageParser(HTMLParser):
    """Collects the SEO-relevant parts of one HTML document."""

    SKIP = {"script", "style", "noscript", "template", "svg"}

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
        elif tag == "link" and a.get("rel"):
            for rel in a["rel"].lower().split():
                self.links_rel.setdefault(rel, a.get("href", ""))
        elif re.fullmatch(r"h[1-6]", tag):
            self._heading = [int(tag[1]), []]
        elif tag == "img":
            self.images.append({"src": a.get("src", ""), "alt": a.get("alt")})
        elif tag == "a":
            self._anchor = {"href": a.get("href", ""), "text": []}
        elif tag == "script" and a.get("type", "").lower() == "application/ld+json":
            self._jsonld_buf = []
        if tag in self.SKIP:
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
        if tag in self.SKIP and self._skip_depth:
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


def parse_html(html: str) -> PageParser:
    p = PageParser()
    p.feed(html)
    p.title = " ".join(p.title.split())
    return p


# --------------------------------------------------------------------------- helpers
def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def words(s: str) -> list[str]:
    return norm(s).split()


def contains(haystack: str, kw: str) -> bool:
    k = norm(kw)
    return bool(k) and f" {k} " in f" {norm(haystack)} "


def count(haystack: str, kw: str) -> int:
    k = norm(kw)
    if not k:
        return 0
    return len(re.findall(rf"(?<![a-z0-9]){re.escape(k)}(?![a-z0-9])", norm(haystack)))


def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def fetch(url: str) -> tuple[int, str, str]:
    """Return (status, content_type, body). status 0 means the request failed."""
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            ctype = r.headers.get("Content-Type", "")
            body = r.read(3_000_000).decode(r.headers.get_content_charset() or "utf-8", "replace")
            return r.status, ctype, body
    except urllib.error.HTTPError as e:
        return e.code, "", ""
    except Exception as e:  # DNS, TLS, timeout, blocked by a proxy...
        return 0, "", str(e)


# --------------------------------------------------------------------------- projects
def project_dir(slug: str) -> Path:
    d = PROJECTS / slug
    if slug.startswith("_") or not (d / "project.json").exists():
        names = ", ".join(list_slugs()) or "none yet"
        sys.exit(f"No project '{slug}'. Projects: {names}. Create one with: seo.py new {slug} --domain https://...")
    return d


def list_slugs() -> list[str]:
    if not PROJECTS.exists():
        return []
    return sorted(p.name for p in PROJECTS.iterdir() if (p / "project.json").exists() and not p.name.startswith("_"))


def load_project(slug: str) -> tuple[dict, Path]:
    d = project_dir(slug)
    return json.loads((d / "project.json").read_text(encoding="utf-8")), d


def local_root(cfg: dict, pdir: Path) -> Path | None:
    lp = (cfg.get("site") or {}).get("local_path") or ""
    if not lp:
        return None
    root = Path(lp).expanduser()
    if not root.is_absolute():
        root = (pdir / root).resolve()
    if not root.is_dir():
        sys.exit(f"site.local_path does not exist: {root}")
    return root


# --------------------------------------------------------------------------- page sources
def local_pages(root: Path) -> list[tuple[str, str]]:
    out = []
    for p in sorted(root.rglob("*.html")):
        rel = p.relative_to(root)
        if any(part in SKIP_DIRS for part in rel.parts):
            continue
        out.append((str(rel).replace("\\", "/"), p.read_text(encoding="utf-8", errors="replace")))
    return out


def crawl(start: str, limit: int) -> tuple[list[tuple[str, str]], list[str]]:
    """Crawl same-host HTML pages breadth-first. Returns ([(path, html)], errors)."""
    base = urllib.parse.urlsplit(start)
    host = base.netloc.lower().removeprefix("www.")
    queue, seen, pages, errors = [start], {start}, [], []
    while queue and len(pages) < limit:
        url = queue.pop(0)
        status, ctype, body = fetch(url)
        if status != 200 or "html" not in ctype:
            if status != 200:
                errors.append(f"{url} → {status or body[:120]}")
            continue
        path = urllib.parse.urlsplit(url).path or "/"
        pages.append((path, body))
        for a in parse_html(body).anchors:
            href = urllib.parse.urljoin(url, a["href"]).split("#")[0].split("?")[0]
            parts = urllib.parse.urlsplit(href)
            if (parts.scheme in ("http", "https") and parts.netloc.lower().removeprefix("www.") == host
                    and href not in seen
                    and not re.search(r"\.(jpe?g|png|gif|webp|svg|pdf|zip|mp4|css|js|xml|ico)$", parts.path, re.I)):
                seen.add(href)
                queue.append(href)
    return pages, errors


def get_pages(cfg: dict, pdir: Path, limit: int) -> tuple[list[tuple[str, str]], list[str], str]:
    root = local_root(cfg, pdir)
    if root:
        return local_pages(root), [], f"local files: {root}"
    domain = (cfg.get("site") or {}).get("domain", "")
    if not domain.startswith("http"):
        sys.exit("Set site.domain (https://...) or site.local_path in project.json.")
    pages, errors = crawl(domain.rstrip("/") + "/", limit)
    return pages, errors, f"live crawl of {domain} (max {limit} pages)"


# --------------------------------------------------------------------------- audit
def keyword_report(p: PageParser, key: str, kw: str) -> dict:
    body = p.text
    total = max(len(words(body)), 1)
    n = count(body, kw)
    h1s = [t for lvl, t in p.headings if lvl == 1]
    subs = [t for lvl, t in p.headings if lvl in (2, 3)]
    return {
        "keyword": kw, "count": n,
        "density_pct": round(100 * n * len(words(kw)) / total, 2),
        "in_title": contains(p.title, kw),
        "in_meta_description": contains(p.meta.get("description", ""), kw),
        "in_h1": any(contains(h, kw) for h in h1s),
        "in_h2_h3": any(contains(h, kw) for h in subs),
        "in_first_100_words": contains(" ".join(words(body)[:100]), kw),
        "in_url": contains(key.replace("-", " ").replace("/", " "), kw),
        "in_img_alt": contains(" ".join(i["alt"] or "" for i in p.images), kw),
    }


def audit_page(key: str, html: str, page_cfg: dict) -> dict:
    p = parse_html(html)
    checks: list[dict] = []

    def check(name, ok, weight, fix, detail=""):
        checks.append({"check": name, "pass": bool(ok), "weight": weight, "fix": fix, "detail": str(detail)})

    title, desc = p.title, p.meta.get("description", "")
    h1s = [t for lvl, t in p.headings if lvl == 1]
    wc = len(words(p.text))

    check("Title present", title, 8, "Add a unique <title>.")
    check("Title length 30–60 chars", 30 <= len(title) <= 60, 4, "Keep the title 30–60 characters.", f"{len(title)} chars")
    check("Meta description present", desc, 6, "Add <meta name=\"description\">.")
    check("Meta description 70–160 chars", 70 <= len(desc) <= 160, 3, "Write a 70–160 character description.", f"{len(desc)} chars")
    check("Exactly one H1", len(h1s) == 1, 6, "Use one H1 per page.", f"{len(h1s)} H1")
    levels = [lvl for lvl, _ in p.headings]
    skips = [f"H{a}→H{b}" for a, b in zip(levels, levels[1:]) if b > a + 1]
    check("No skipped heading levels", not skips, 2, "Don't jump heading levels (H2 → H4).", ", ".join(skips[:5]))
    check("html lang set", p.lang, 2, "Add lang=\"en\" (or the right language) to <html>.")
    check("Viewport meta", "viewport" in p.meta, 3, "Add a responsive viewport meta tag.")
    check("Canonical URL", p.links_rel.get("canonical"), 5, "Add <link rel=\"canonical\" href=\"https://domain/page\">.")
    robots = p.meta.get("robots", "")
    check("Indexable (no noindex)", "noindex" not in robots.lower(), 10, "Remove noindex from meta robots.", robots)
    check("Open Graph tags", all(k in p.meta for k in ("og:title", "og:description", "og:image")), 3,
          "Add og:title, og:description, og:image, og:url.")
    check("Twitter card", "twitter:card" in p.meta, 1, "Add <meta name=\"twitter:card\" content=\"summary_large_image\">.")
    check("Favicon", "icon" in p.links_rel, 1, "Add a favicon link.")

    types, errs = [], []
    for block in p.jsonld:
        try:
            data = json.loads(block)
            items = data if isinstance(data, list) else data.get("@graph", [data])
            for it in items:
                t = it.get("@type") if isinstance(it, dict) else None
                types += t if isinstance(t, list) else [t] if t else []
        except json.JSONDecodeError as e:
            errs.append(str(e))
    check("Structured data (JSON-LD)", types and not errs, 5,
          "Add valid JSON-LD (Organization, WebSite, LocalBusiness, FAQPage, Article, Product... as fits).",
          ", ".join(types) or "; ".join(errs))
    missing_alt = [i["src"] or "(inline)" for i in p.images if i["alt"] is None]
    check("All images have alt", not missing_alt, 3, "Add descriptive alt text to every <img>.", ", ".join(missing_alt[:5]))
    check("Content depth ≥ 300 words", wc >= 300, 5, "Thin pages rarely rank; add genuinely useful content.", f"{wc} words")
    internal = [a for a in p.anchors if a["href"] and not re.match(r"^(https?:|mailto:|tel:|javascript:)", a["href"])]
    page_links = [a for a in internal if not a["href"].startswith("#")]
    check("Internal links to other pages", page_links, 3, "Link to related pages on the site with descriptive anchors.",
          f"{len(page_links)} page links")
    generic = [a["text"] for a in p.anchors if norm(a["text"]) in {"click here", "here", "read more", "learn more", "more"}]
    check("Descriptive anchor text", not generic, 1, "Replace 'click here'-style anchors.", ", ".join(generic[:5]))

    kws = []
    primary = page_cfg.get("primary_keyword")
    if primary:
        kr = keyword_report(p, key, primary)
        kws.append(kr)
        check(f"Primary keyword in title ('{primary}')", kr["in_title"], 6, "Put the primary keyword near the start of the title.")
        check("Primary keyword in H1", kr["in_h1"], 5, "Work the primary keyword naturally into the H1.")
        check("Primary keyword in meta description", kr["in_meta_description"], 3, "Use it in the meta description.")
        check("Primary keyword in first 100 words", kr["in_first_100_words"], 4, "Mention it early in the body copy.")
        check("Primary keyword in an H2/H3", kr["in_h2_h3"], 2, "Use it or a close variant in a subheading.")
        check("Primary keyword density 0.5–2.5%", 0.5 <= kr["density_pct"] <= 2.5, 3,
              "Below 0.5% is weak; above 2.5% reads as stuffing.", f"{kr['density_pct']}%")
    else:
        check("Primary keyword assigned", False, 6, f"Assign one in project.json → pages[\"{key}\"] (run keyword research).")
    secondary = page_cfg.get("secondary_keywords", [])
    for kw in secondary:
        kws.append(keyword_report(p, key, kw))
    if secondary:
        missing = [k["keyword"] for k in kws[1 if primary else 0:] if k["count"] == 0]
        check("All secondary keywords used", not missing, 3, "Use each secondary keyword at least once, naturally.", ", ".join(missing))

    total = sum(c["weight"] for c in checks)
    got = sum(c["weight"] for c in checks if c["pass"])
    return {"page": key, "score": round(100 * got / total), "title": title, "meta_description": desc,
            "h1": h1s, "word_count": wc, "headings": p.headings, "checks": checks, "keywords": kws}


def site_checks(cfg: dict, pdir: Path, n_pages: int) -> list[dict]:
    root = local_root(cfg, pdir)
    domain = (cfg.get("site") or {}).get("domain", "").rstrip("/")
    if root:
        has_robots, has_sitemap = (root / "robots.txt").exists(), (root / "sitemap.xml").exists()
    else:
        has_robots = fetch(domain + "/robots.txt")[0] == 200
        has_sitemap = any(fetch(domain + p)[0] == 200 for p in ("/sitemap.xml", "/sitemap_index.xml", "/wp-sitemap.xml"))
    return [
        {"check": "Domain configured", "pass": domain.startswith("http"), "fix": "Set site.domain in project.json."},
        {"check": "robots.txt", "pass": has_robots, "fix": "Run `seo.py sitemap <project>` and upload robots.txt."},
        {"check": "XML sitemap", "pass": has_sitemap, "fix": "Run `seo.py sitemap <project>`, upload it, submit in Search Console."},
        {"check": "More than one page", "pass": n_pages > 1, "fix": "Create a page per keyword cluster."},
    ]


def cmd_audit(args) -> None:
    cfg, pdir = load_project(args.project)
    pages, errors, source = get_pages(cfg, pdir, args.max_pages)
    if not pages:
        sys.exit("No pages found. " + ("Errors: " + "; ".join(errors[:5]) if errors else ""))
    page_cfgs = cfg.get("pages", {})
    results = [audit_page(k, html, page_cfgs.get(k, {})) for k, html in pages]
    site = site_checks(cfg, pdir, len(pages))
    stamp = dt.date.today().isoformat()
    avg = round(sum(r["score"] for r in results) / len(results))
    yn = lambda b: "✅" if b else "—"

    L = [f"# SEO audit — {cfg.get('name', args.project)} — {stamp}", "",
         f"Source: {source}  ", f"Pages audited: {len(results)}  ", f"Average on-page score: **{avg}/100**", "",
         "## Site-wide", ""]
    L += [f"- {'✅' if c['pass'] else '❌'} {c['check']}" + ("" if c["pass"] else f" — {c['fix']}") for c in site]
    if errors:
        L += ["", "Pages that could not be fetched:"] + [f"- {e}" for e in errors[:20]]
    dup_titles = {}
    for r in results:
        dup_titles.setdefault(r["title"], []).append(r["page"])
    dups = {t: ps for t, ps in dup_titles.items() if t and len(ps) > 1}
    if dups:
        L += ["", "Duplicate titles:"] + [f"- \"{t}\": {', '.join(ps)}" for t, ps in dups.items()]
    for r in sorted(results, key=lambda r: r["score"]):
        L += ["", f"## `{r['page']}` — {r['score']}/100", "", f"- Title: {r['title'] or '(none)'}",
              f"- Meta description: {r['meta_description'] or '(none)'}", f"- Words: {r['word_count']}", "",
              "### Fixes, highest impact first", ""]
        fails = sorted((c for c in r["checks"] if not c["pass"]), key=lambda c: -c["weight"])
        L += [f"- **{c['check']}**" + (f" ({c['detail']})" if c["detail"] else "") + f": {c['fix']}" for c in fails] or ["- None."]
        if r["keywords"]:
            L += ["", "| Keyword | Count | Density | Title | Meta | H1 | H2/H3 | First 100 | Alt |", "|---|---|---|---|---|---|---|---|---|"]
            L += [f"| {k['keyword']} | {k['count']} | {k['density_pct']}% | {yn(k['in_title'])} | {yn(k['in_meta_description'])} | "
                  f"{yn(k['in_h1'])} | {yn(k['in_h2_h3'])} | {yn(k['in_first_100_words'])} | {yn(k['in_img_alt'])} |"
                  for k in r["keywords"]]

    rdir = pdir / "reports"
    rdir.mkdir(exist_ok=True)
    (rdir / f"{stamp}-audit.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    (rdir / f"{stamp}-audit.json").write_text(json.dumps(
        {"date": stamp, "source": source, "average": avg, "site": site, "pages": results, "errors": errors}, indent=2), encoding="utf-8")
    print("\n".join(L))
    print(f"\nSaved {(rdir / f'{stamp}-audit.md').relative_to(SEO_DIR.parent)}")


def cmd_keywords(args) -> None:
    cfg, pdir = load_project(args.project)
    root = local_root(cfg, pdir)
    if root:
        html = (root / args.page).read_text(encoding="utf-8", errors="replace")
    else:
        url = urllib.parse.urljoin(cfg["site"]["domain"].rstrip("/") + "/", args.page.lstrip("/"))
        status, _, html = fetch(url)
        if status != 200:
            sys.exit(f"Could not fetch {url}: {status or html[:200]}")
    p = parse_html(html)
    print(f"{args.page}: {len(words(p.text))} words\n")
    print(f"{'keyword':32} {'n':>3} {'dens%':>6}  title meta  h1  h2/3 first100 alt")
    f = lambda b: " ✓  " if b else " ·  "
    for kw in args.keywords:
        k = keyword_report(p, args.page, kw)
        print(f"{kw[:32]:32} {k['count']:>3} {k['density_pct']:>6}  {f(k['in_title'])} {f(k['in_meta_description'])}"
              f"{f(k['in_h1'])} {f(k['in_h2_h3'])}  {f(k['in_first_100_words'])}  {f(k['in_img_alt'])}")


def cmd_sitemap(args) -> None:
    cfg, pdir = load_project(args.project)
    domain = (cfg.get("site") or {}).get("domain", "").rstrip("/")
    if not domain.startswith("http"):
        sys.exit("Set site.domain (https://...) in project.json first.")
    pages, _, _ = get_pages(cfg, pdir, args.max_pages)
    root = local_root(cfg, pdir)
    today = dt.date.today().isoformat()
    urls = []
    for key, html in pages:
        if "noindex" in parse_html(html).meta.get("robots", "").lower():
            continue
        path = key if key.startswith("/") else "/" + re.sub(r"(^|/)index\.html$", r"\1", key)
        urls.append(f"  <url><loc>{domain}{path}</loc><lastmod>{today}</lastmod></url>")
    xml = ('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
           + "\n".join(urls) + "\n</urlset>\n")
    out = root or (pdir / "output")
    out.mkdir(exist_ok=True)
    (out / "sitemap.xml").write_text(xml, encoding="utf-8")
    print(f"Wrote {out / 'sitemap.xml'} ({len(urls)} URLs)")
    if not (out / "robots.txt").exists():
        (out / "robots.txt").write_text(f"User-agent: *\nAllow: /\n\nSitemap: {domain}/sitemap.xml\n", encoding="utf-8")
        print(f"Wrote {out / 'robots.txt'}")
    if not root:
        print("Upload both files to the site's root folder, then submit the sitemap in Google Search Console.")


def cmd_new(args) -> None:
    slug = slugify(args.slug)
    if not slug or slug.startswith("_"):
        sys.exit("Give the project a name made of letters, digits and dashes.")
    d = PROJECTS / slug
    if (d / "project.json").exists():
        sys.exit(f"Project '{slug}' already exists: {d}")
    cfg = json.loads(TEMPLATE.read_text(encoding="utf-8"))
    cfg["name"] = args.name or args.slug
    cfg["created"] = dt.date.today().isoformat()
    site = cfg["site"]
    if args.domain:
        site["domain"] = args.domain.rstrip("/")
    if args.path:
        site["local_path"] = str(Path(args.path).expanduser().resolve())
    for field in ("market", "language", "audience", "business"):
        if getattr(args, field):
            site[field] = getattr(args, field)
    if args.seeds:
        cfg["seed_keywords"] = [s.strip() for s in args.seeds.split(",") if s.strip()]
    if args.competitors:
        cfg["competitors"] = [s.strip() for s in args.competitors.split(",") if s.strip()]
    for sub in ("reports", "backlinks", "output"):
        (d / sub).mkdir(parents=True, exist_ok=True)
    (d / "project.json").write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
    (d / "backlinks" / "prospects.csv").write_text(PROSPECTS_HEADER, encoding="utf-8")
    print(f"Created project '{slug}' in {d}")
    print(f"Next: python3 seo/tools/seo.py audit {slug}   or in Claude Code: /seo {slug}")


def cmd_list(args) -> None:
    slugs = list_slugs()
    if not slugs:
        print("No projects yet. Create one: python3 seo/tools/seo.py new <name> --domain https://...")
        return
    print(f"{'project':24} {'domain':38} {'source':7} {'last audit':12} score")
    for s in slugs:
        cfg = json.loads((PROJECTS / s / "project.json").read_text(encoding="utf-8"))
        audits = sorted((PROJECTS / s / "reports").glob("*-audit.json"))
        last, score = "—", ""
        if audits:
            data = json.loads(audits[-1].read_text(encoding="utf-8"))
            last, score = data.get("date", "?"), f"{data.get('average', '?')}/100"
        src = "local" if (cfg.get("site") or {}).get("local_path") else "live"
        print(f"{s:24} {(cfg.get('site') or {}).get('domain', '')[:38]:38} {src:7} {last:12} {score}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("new", help="create a project")
    n.add_argument("slug")
    n.add_argument("--name")
    n.add_argument("--domain", help="live site, e.g. https://example.com")
    n.add_argument("--path", help="folder with the site's HTML files, if you have them locally")
    n.add_argument("--market", help="country / city / region you want to rank in")
    n.add_argument("--language")
    n.add_argument("--audience")
    n.add_argument("--business", help="what the business sells, in one line")
    n.add_argument("--seeds", help="comma-separated seed keywords")
    n.add_argument("--competitors", help="comma-separated competitor domains")
    n.set_defaults(fn=cmd_new)
    sub.add_parser("list", help="list projects").set_defaults(fn=cmd_list)
    for name, fn in (("audit", cmd_audit), ("sitemap", cmd_sitemap)):
        p = sub.add_parser(name)
        p.add_argument("project")
        p.add_argument("--max-pages", type=int, default=30)
        p.set_defaults(fn=fn)
    k = sub.add_parser("keywords")
    k.add_argument("project")
    k.add_argument("page", help="file path (local) or URL path like / or /services")
    k.add_argument("keywords", nargs="+")
    k.set_defaults(fn=cmd_keywords)
    args = ap.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
