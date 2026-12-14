# sudhamurty.in — rebuilt site with admin panel

A modern rebuild of the existing WordPress site. It keeps the same look (watercolour artwork, green palette,
slab-serif headings, the "sudha murty" wordmark) and **every old URL**, and adds a simple admin panel for books,
media, awards, pages and the home page.

- **Stack:** Node.js 22.13+ · Express · EJS · SQLite (built into Node) · Sharp (thumbnails). No build step.
- **Content:** imported from the live WordPress site with one command (`npm run import`): 278 books
  (adult + children, all languages), media, awards, About / Journey / legal pages, home-page texts, every image.

## Set up

```bash
cd sudhamurty-site
npm install
npm run import      # copies all content and images from https://sudhamurty.in into ./data
npm start
```

Open http://localhost:3000 — admin panel at http://localhost:3000/admin
(first login **admin / changeme123**; change it under *Home page & settings → Admin login*, or set `ADMIN_PASSWORD` before the first start).

> Run the import **before the old WordPress site is switched off**. Images, theme artwork and the Cabrito font
> files are downloaded into `data/uploads/` and are not stored in git.

## What's improved compared with the old site

- Fast: SQLite + server-rendered pages, images resized to WebP thumbnails automatically (`/img/<width>/…`, cached),
  lazy loading, no jQuery/slider libraries.
- Book lists: search, filters (age, type, language, genre), sorting and paging that work without JavaScript and keep
  their state in the URL (shareable, indexable).
- Book pages: "Also available in" links between all language editions, Amazon/Flipkart and extra shop links,
  "You may also like".
- Placeholder covers for the ~20 books that have no cover image.
- Mobile menu and layouts reworked; accessible (skip link, focus styles, reduced-motion support).
- SEO: same URLs as before, 301 redirects for old nested addresses (e.g. `/about/journey/`), `sitemap.xml`,
  `robots.txt`, page descriptions and social-sharing tags.

## Admin panel

| Section | What you can do |
|---|---|
| Books | Add/edit/delete adult and children's books: cover, description (rich text), type, genre, language, age group, original/translation credit, publication date, Amazon / Flipkart / other links, edition group, position in the home-page carousels |
| Media | Articles and videos with link, source line, image |
| Awards | Award, category and group (Awards / Honourary Doctorates) |
| Pages | About, Journey, Privacy Policy, Terms of Use, Scam Reporting Policy — or new pages. Rich-text editor with headings, large green text, quotes, links, lists, photos and small illustrations, plus an HTML view |
| Home page & settings | Hero text, "Latest" release block, carousel headings and quote, About teaser, book-page quotes, social links, footer, logo, search-engine texts, admin login |

## Environment variables (optional)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port |
| `BASE_URL` | — | Public address, e.g. `https://sudhamurty.in` — used for canonical links, sitemap and sharing images |
| `DATA_DIR` | `./data` | Database, uploads and image cache |
| `UPLOAD_DIR` | `$DATA_DIR/uploads` | Uploaded / imported images |
| `ADMIN_USER`, `ADMIN_PASSWORD` | `admin` / `changeme123` | Login created on first start |
| `SESSION_SECRET` | generated | Cookie signing secret |
| `NODE_ENV` | — | `production` behind HTTPS (secure cookies) |
| `SOURCE` | `https://sudhamurty.in` | Where `npm run import` reads from |

## Importer options

```bash
npm run import                               # first import into an empty site
npm run import -- --update                   # re-import over existing content (overwrites admin edits to imported items)
npm run import -- --update --keep-settings   # …but keep home-page and page texts
npm run import -- --skip-images              # text only
```

## Deploying

Any host that runs Node 22.13+ with a **persistent disk** for `DATA_DIR` (Render, Railway, Fly.io, a VPS…).
Put it behind HTTPS, set `NODE_ENV=production`, `BASE_URL`, `ADMIN_PASSWORD`, then point the domain at it.
Back up the `data/` folder — it holds the database and every image.

## Fonts

Headings use **Cabrito** (the font licensed for the current site) when its files are present in
`data/uploads/theme-fonts/` (the importer copies them from the current site), and fall back to *Zilla Slab*.
Check that the Cabrito web licence covers the new deployment.

## Project layout

```
server.js                    public routes, admin panel, thumbnails
db.js                        database schema and default settings
lib/sanitize.js              HTML cleaning for rich text
scripts/import-wordpress.js  one-time migration from WordPress
views/                       page templates (views/admin = admin panel)
public/                      CSS, JS, favicon
data/                        database, uploads, image cache (created at runtime, not in git)
```
