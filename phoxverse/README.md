# Phoxverse — author website + admin panel

A complete author website (Home, About, Books, Posts, Gallery, Awards, Contact) with a
password-protected admin panel for adding books, writing posts, uploading photos and editing
every text on the site.

- **Stack:** Node.js (22.13+) · Express · EJS templates · SQLite (built into Node) · no build step
- **Fonts:** Cormorant Garamond (headings) + Mulish (body), from Google Fonts
- **Colours:** cream `#FBF6EE`, maroon `#7A2E2E`, saffron `#D98E04`, teal `#2F5D62`, ink `#2B2522`

## Run it

```bash
cd phoxverse
npm install
npm start
```

Open http://localhost:3000. The admin panel is at http://localhost:3000/admin.

On first start the database is created with sample books, posts, photos and awards.
Default login: **admin / changeme123**. Change it straight away in **Admin → Settings → Admin login**,
or set `ADMIN_PASSWORD` before the first start.

## What you can manage in the admin panel

| Section   | What you can do |
|-----------|-----------------|
| Books     | Title, subtitle, cover, description (Markdown), genre, year, publisher, language, buy links, "show on home page", order |
| Posts     | Title, cover, category, date, summary, full content (Markdown), publish / draft |
| Gallery   | Upload photos with captions, set order |
| Awards    | Year, title, description |
| Messages  | Read messages sent from the Contact page, mark read, delete |
| Settings  | Site name, tagline, home-page hero text and image, quote, portrait, About page text, email, phone, address, social links, admin login |

Images are uploaded as JPG, PNG, WebP, GIF or AVIF, up to 8 MB.

## Environment variables (all optional)

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | `3000` | Port to listen on |
| `DATA_DIR` | `./data` | Where the database lives |
| `UPLOAD_DIR` | `$DATA_DIR/uploads` | Where uploaded images are stored |
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / `changeme123` | Login used when the database is first created |
| `SESSION_SECRET` | generated | Cookie signing secret |
| `NODE_ENV` | — | Set to `production` behind HTTPS so login cookies are secure-only |

## Deploying

Any host that runs Node 22.13+ works: Render, Railway, Fly.io, or a VPS. The site needs a
**persistent disk** for `DATA_DIR`, because that folder holds the database and every uploaded image.
On Render or Railway, attach a volume and point `DATA_DIR` at it.

Back up the `data/` folder to keep all your content.

## Project layout

```
server.js        routes for the public site and the admin panel
db.js            database schema and first-run sample content
views/           page templates (views/admin = admin panel)
public/          CSS, JS, favicon, sample images
data/            database + uploads (created at runtime, not in git)
```
