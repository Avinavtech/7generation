#!/usr/bin/env node
// Imports all content from the existing WordPress site (sudhamurty.in) into this site's database:
// books (adult + children), media posts, awards, pages, home-page settings, and every image.
// Safe to run more than once: existing records are updated, images already downloaded are skipped.
//
//   npm run import                      # import from https://sudhamurty.in
//   SOURCE=https://example.org npm run import
//   npm run import -- --skip-images     # text only
//   npm run import -- --keep-settings   # don't overwrite home-page / page texts you've edited
//   npm run import -- --update          # required when the database already has content: re-imported
//                                       # books/media overwrite edits made in the admin panel

const fs = require('fs');
const path = require('path');
const { db, setSetting, getSettings, UPLOAD_DIR } = require('../db');
const { clean, text } = require('../lib/sanitize');
const sanitizeHtml = require('sanitize-html');

const SOURCE = (process.env.SOURCE || 'https://sudhamurty.in').replace(/\/$/, '');
const SOURCE_HOST = new URL(SOURCE).host;
const SKIP_IMAGES = process.argv.includes('--skip-images');
const KEEP_SETTINGS = process.argv.includes('--keep-settings');
const WP_DIR = path.join(UPLOAD_DIR, 'wp');

// Decorative artwork and fonts used by the theme (backgrounds, illustrations).
const THEME_ASSETS = [
  '2023/10/sudha-murty.svg', '2023/10/lines.svg', '2023/10/dogieee.svg', '2023/10/camera-bg.jpg',
  '2023/11/homecover-scaled.webp', '2023/11/herocover.webp', '2023/11/dogchair.svg', '2023/11/bird.svg',
  '2023/11/cloudleft.svg', '2023/11/cloudright.svg', '2023/11/flowerdesk.png', '2023/11/menu-item.svg',
  '2023/11/footerbg.png', '2023/11/aboutbanner-scaled.webp', '2023/11/about.svg', '2023/11/leran-more-desk.svg',
  '2023/11/hand-painteddesk-scaled.webp', '2023/11/hand-painted-watercolor-scaled.webp', '2023/11/hand-paint-desk.jpg',
  '2023/11/hand-painteddesk.jpg', '2023/11/single.png', '2023/11/childers-scaled.webp', '2023/12/bookdesk-scaled.webp',
  '2023/11/media-scaled.webp', '2023/11/mike-desk.png', '2023/11/awarsdesk-scaled.webp', '2023/11/award.png',
  '2023/11/privicy-scaled.webp', '2023/12/terms-scaled.webp', '2023/11/scamdesk-scaled.webp',
  '2024/02/desk-background-not-found.webp', '2023/11/petals.svg', '2023/11/plant-flower.png', '2023/11/plant-leef.png',
  '2023/11/popo.png', '2023/11/desk-ballon.png', '2023/11/lovely.svg', '2023/12/choco.webp', '2023/12/glasses.webp',
  '2023/12/orange-mango.webp', '2023/12/Squirrel.webp', '2023/12/bird.svg', '2024/02/bird.png', '2024/02/monkey.png',
  '2023/11/camera.png', '2024/02/flower.webp',
];
const THEME_FONTS = ['CabritoNormBook-webfont.woff2', 'CabritoNormMedium.woff2'];

// ---------------- helpers ----------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, as = 'text', tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'site-migration/1.0' } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return as === 'json' ? res.json() : as === 'buffer' ? Buffer.from(await res.arrayBuffer()) : res.text();
    } catch (e) {
      if (i >= tries) throw new Error(`${url}: ${e.message}`);
      await sleep(800 * i);
    }
  }
}
async function wpAll(type, extra = '') {
  const out = [];
  for (let page = 1; ; page++) {
    const rows = await get(`${SOURCE}/wp-json/wp/v2/${type}?per_page=100&page=${page}${extra}`, 'json');
    if (!Array.isArray(rows) || !rows.length) break;
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return out;
}
async function pool(items, n, fn) {
  let i = 0, done = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx], idx);
      if (++done % 25 === 0) process.stdout.write(`  ${done}/${items.length}\n`);
    }
  }));
}
const decode = (s) => text(String(s || '').replace(/<[^>]+>/g, ' '));

// Download an uploads URL to data/uploads/wp/... (same folder structure). Returns the local URL.
const downloaded = new Map();
async function localImage(url) {
  if (!url) return '';
  const m = String(url).match(/\/wp-content\/uploads\/(.+?)(?:[?#].*)?$/);
  if (!m) return url;
  const rel = decodeURIComponent(m[1]);
  const localUrl = '/uploads/wp/' + rel.split('/').map(encodeURIComponent).join('/');
  if (SKIP_IMAGES || downloaded.has(rel)) return localUrl;
  downloaded.set(rel, true);
  const file = path.join(WP_DIR, rel);
  if (!fs.existsSync(file)) {
    try {
      const buf = await get(`${SOURCE}/wp-content/uploads/${rel}`, 'buffer');
      if (buf) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, buf); }
    } catch (e) { console.warn('  ! image failed:', rel, e.message); }
  }
  return localUrl;
}
// Rewrites links/images in HTML: internal links become relative, images are downloaded.
async function localiseHtml(html) {
  html = html.replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
  // WP Rocket lazy-load: real image is in data-lazy-src
  html = html.replace(/<img([^>]*?)\sdata-lazy-src="([^"]+)"([^>]*)>/g, (all, a, src, b) =>
    `<img${(a + b).replace(/\ssrc="[^"]*"/, '')} src="${src}">`);
  const srcs = [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
  for (const s of new Set(srcs)) html = html.split(`src="${s}"`).join(`src="${await localImage(s)}"`);
  html = html.replace(new RegExp(`https?://(www\\.)?${SOURCE_HOST.replace(/^www\./, '').replace(/\./g, '\\.')}(?=/)`, 'g'), '');
  return html;
}
const termMap = async (tax) => Object.fromEntries((await wpAll(tax)).map((t) => [t.id, decode(t.name)]));
const terms = (ids, map) => (ids || []).map((id) => map[id]).filter(Boolean);
function ageLabel(list) {
  if (!list.length) return '';
  const n = Math.min(...list.map((a) => parseInt(a, 10)).filter((x) => !isNaN(x)));
  return isFinite(n) ? `${n}+` : list[0];
}

// ---------------- books ----------------
async function importBooks() {
  const sets = [
    { type: 'adult-books', audience: 'adult', taxes: ['genre', 'language', 'type'] },
    { type: 'children-books', audience: 'children', taxes: ['genre', 'language', 'type', 'age'] },
  ];
  const editionLinks = []; // [slug, [slugs...]]
  for (const set of sets) {
    const maps = {};
    for (const t of set.taxes) maps[t] = await termMap(`${set.type}-${t}`);
    const rows = await wpAll(set.type, '&_embed=wp:featuredmedia');
    console.log(`Books (${set.audience}): ${rows.length}`);
    await pool(rows, 6, async (r) => {
      const html = await get(r.link) || '';
      const pick = (re) => (html.match(re) || [])[1] || '';
      const amazon = pick(/<a href="([^"]+)" class="single-books-amazon"/);
      const flipkart = pick(/<a href="([^"]+)" class="single-books-flipkart"/);
      const credit = decode(pick(/<div class="single-books-contributions">([\s\S]*?)<\/div>/));
      const also = pick(/<div class="available-language">([\s\S]*?)<\/div>/);
      const alsoSlugs = [...also.matchAll(/href="[^"]*\/(?:adult|children)-books\/([^/"]+)\/?"/g)].map((m) => m[1]);
      editionLinks.push([r.slug, alsoSlugs]);

      const media = r._embedded?.['wp:featuredmedia']?.[0];
      // Some old entries have a PDF attached as the "cover"; those get the placeholder cover instead.
      const isImage = media?.media_type === 'image' || /\.(jpe?g|png|webp|gif|avif)$/i.test(media?.source_url || '');
      const cover = isImage ? await localImage(media?.source_url) : '';
      let description = clean(await localiseHtml(r.content.rendered))
        .replace(/<p><em>Also Available in\s*<\/em>[^<]*<\/p>/i, '');
      const lang = terms(r[`${set.type}-language`], maps.language);
      const book = {
        wp_id: r.id, slug: r.slug, audience: set.audience, title: decode(r.title.rendered),
        cover, description, excerpt: decode(r.excerpt.rendered).replace(/\s*…$|\s*\.\.\.$/, '…'),
        type: terms(r[`${set.type}-type`], maps.type).join(', '),
        genre: terms(r[`${set.type}-genre`], maps.genre).join(', '),
        language: lang.join(', '),
        age: set.audience === 'children' ? ageLabel(terms(r[`${set.type}-age`], maps.age)) : '',
        credit, amazon_url: amazon, flipkart_url: flipkart,
        published_at: (r.date || '').slice(0, 10),
      };
      const cols = Object.keys(book);
      db.prepare(`INSERT INTO books (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
        ON CONFLICT(wp_id) DO UPDATE SET ${cols.filter((c) => c !== 'wp_id').map((c) => `${c}=excluded.${c}`).join(',')}`)
        .run(...cols.map((c) => book[c]));
    });
  }
  // Group translations/editions together using the "Also available in" links (union-find).
  const parent = {};
  const find = (x) => (parent[x] = parent[x] && parent[x] !== x ? find(parent[x]) : x);
  for (const [slug, others] of editionLinks) for (const o of others) {
    const a = find(slug), b = find(o);
    if (a !== b) parent[b] = a;
  }
  const involved = new Set();
  for (const [slug, others] of editionLinks) if (others.length) { involved.add(slug); others.forEach((o) => involved.add(o)); }
  db.exec('UPDATE books SET edition_group = NULL');
  const update = db.prepare('UPDATE books SET edition_group = ? WHERE slug = ?');
  for (const slug of involved) update.run(find(slug), slug);
  const solo = db.prepare('SELECT edition_group g, COUNT(*) c FROM books WHERE edition_group IS NOT NULL GROUP BY g HAVING c = 1').all();
  for (const s of solo) db.prepare('UPDATE books SET edition_group = NULL WHERE edition_group = ?').run(s.g);
}

// ---------------- media ----------------
async function importMedia() {
  const typeMap = await termMap('media-posts-type');
  const rows = await wpAll('media-posts', '&_embed=wp:featuredmedia');
  const listing = await get(`${SOURCE}/media/`) || '';
  console.log(`Media posts: ${rows.length}`);
  for (const r of rows) {
    const title = decode(r.title.rendered);
    // The listing page holds the external link and "Published on ..." text for each item.
    const blocks = listing.split('class="media-arc-in-col"');
    const block = blocks.find((b) => decode((b.match(/<h2[^>]*>([\s\S]*?)<\/h2>/) || [])[1]) === title) || '';
    const url = (block.match(/^\s*href="([^"]+)"/) || [])[1] || '';
    const source = decode((block.match(/media-arc-external-link">([\s\S]*?)<\/div>/) || [])[1]);
    const image = await localImage(r._embedded?.['wp:featuredmedia']?.[0]?.source_url);
    const position = blocks.indexOf(block); // keep the old site's order
    const row = { wp_id: r.id, slug: r.slug, title, type: terms(r['media-posts-type'], typeMap).join(', '),
      excerpt: decode(r.content.rendered), source, url, image, published_at: r.date.slice(0, 10), sort_order: position > 0 ? position : 99 };
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO media (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
      ON CONFLICT(wp_id) DO UPDATE SET ${cols.filter((c) => c !== 'wp_id').map((c) => `${c}=excluded.${c}`).join(',')}`)
      .run(...cols.map((c) => row[c]));
  }
}

// ---------------- pages ----------------
// Turns WordPress block markup into clean HTML with a few semantic classes the new theme styles.
function convertBlocks(html) {
  // Drop sections the old theme hid (class "sm-hide…") and WordPress button blocks (the new theme renders its own buttons).
  html = sanitizeHtml(html, {
    allowedTags: false, allowedAttributes: false,
    exclusiveFilter: (f) => /\b(sm-hide[\w-]*|wp-block-buttons)\b/.test(f.attribs?.class || ''),
  });
  return html
    // big statement paragraphs
    .replace(/<p class="[^"]*\b(sm-author-text|sm-with-col-two|sm-sudha-text-col)\b[^"]*"/g, '<p class="lead"')
    .replace(/<p class="[^"]*\bsm-jrd-col-two\b[^"]*"/g, '<p class="quote"')
    // portrait photos vs. small decorative illustrations
    .replace(/<figure class="[^"]*\b(sm-ledran-more-col-img|sm-sudha-col-one-img|sm-about-col-two)\b[^"]*"/g, '<figure class="photo"')
    .replace(/<figure class="(?![^"]*\bphoto\b)[^"]*"/g, '<figure class="deco"');
}
async function importPages(pages) {
  const bySlug = Object.fromEntries(pages.map((p) => [p.slug, p]));
  const upsert = db.prepare(`INSERT INTO pages (slug, title, heading, template, hero_image, intro, body, meta_description, in_footer, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET title=excluded.title, heading=excluded.heading, template=excluded.template, hero_image=excluded.hero_image,
      intro=excluded.intro, body=excluded.body, meta_description=excluded.meta_description, in_footer=excluded.in_footer, updated_at=CURRENT_TIMESTAMP`);

  // About & Journey: first photo becomes the hero, first big paragraph the intro.
  for (const [slug, heading, sort] of [['about', 'About Sudha Murty', 1], ['journey', 'With Affection, Sudha', 2]]) {
    const p = bySlug[slug]; if (!p) continue;
    let html = convertBlocks(await localiseHtml(p.content.rendered));
    html = clean(html.replace(/<h1[\s\S]*?<\/h1>/, ''));
    let hero = '';
    html = html.replace(/<figure class="photo">\s*<img[^>]*src="([^"]+)"[^>]*\/?>\s*<\/figure>/, (m, src) => { hero = src; return ''; });
    let intro = '';
    html = html.replace(/<p class="lead">[\s\S]*?<\/p>/, (m) => { intro = m.replace(/^<p class="lead">|<\/p>$/g, ''); return ''; });
    // Journey's "Learn more" button on About becomes a real link
    const title = slug === 'journey' ? 'Journey' : 'About';
    if (KEEP_SETTINGS && db.prepare('SELECT 1 FROM pages WHERE slug = ?').get(slug)) continue;
    upsert.run(slug, title, heading, 'story', hero, intro, html.trim(), text(intro).slice(0, 155), 0, sort);
  }
  // Legal pages
  for (const [slug, sort] of [['privacy-policy', 10], ['terms-of-use', 11], ['scam-reporting-policy', 12]]) {
    const p = bySlug[slug]; if (!p) continue;
    if (KEEP_SETTINGS && db.prepare('SELECT 1 FROM pages WHERE slug = ?').get(slug)) continue;
    const title = decode(p.title.rendered);
    let html = clean(await localiseHtml(p.content.rendered.replace(/<h1[\s\S]*?<\/h1>/, '')));
    upsert.run(slug, title, title, 'legal', '', '', html, `${title} — Sudha Murty`, 1, sort);
  }
}

// ---------------- awards ----------------
function importAwards(page) {
  if (!page) return;
  const html = page.content.rendered;
  db.exec('DELETE FROM awards');
  const ins = db.prepare('INSERT INTO awards (category, kind, title, sort_order) VALUES (?, ?, ?, ?)');
  let category = '', kind = 'Awards', n = 0;
  for (const m of html.matchAll(/<(h2|p)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const t = decode(m[3]);
    if (!t) continue;
    if (m[1] === 'h2') { category = t.replace(/\/\s*/g, '/ '); kind = 'Awards'; continue; }
    if (/sm-common-awards-text/.test(m[2])) { kind = t; continue; }
    if (category) ins.run(category, kind, t, n++);
  }
  console.log(`Awards: ${n}`);
}

// ---------------- home page & global settings ----------------
async function importSettings(pages) {
  const home = await get(`${SOURCE}/`) || '';
  const set = (k, v) => { if (v != null && v !== '') setSetting(k, v); };
  const bySlug = Object.fromEntries(pages.map((p) => [p.slug, p]));
  const firstQuote = (html) => (decode(html).match(/“[^”]{10,400}”/) || [''])[0];

  // Logo + theme artwork + fonts
  set('logo', await localImage(`${SOURCE}/wp-content/uploads/2023/10/sudha-murty.svg`));
  if (!SKIP_IMAGES) {
    for (const a of THEME_ASSETS) await localImage(`${SOURCE}/wp-content/uploads/${a}`);
    const fontDir = path.join(UPLOAD_DIR, 'theme-fonts');
    fs.mkdirSync(fontDir, { recursive: true });
    for (const f of THEME_FONTS) {
      const file = path.join(fontDir, f);
      if (fs.existsSync(file)) continue;
      try { const buf = await get(`${SOURCE}/wp-content/themes/sudha-murty/fonts/${f}`, 'buffer'); if (buf) fs.writeFileSync(file, buf); }
      catch (e) { console.warn('  ! font failed:', f, e.message); }
    }
  }
  if (KEEP_SETTINGS) return;

  // Hero
  const h1 = home.match(/<h1[^>]*sm-home-heading[^>]*>([\s\S]*?)<\/h1>/);
  set('hero_title', h1 && decode(h1[1]).replace(/\s/g, ''));
  set('hero_subtitle', decode((home.match(/sm-open-door-text">([\s\S]*?)<\/p>/) || [])[1]));
  // Latest
  set('latest_label', decode((home.match(/class="sm-latest-test">([\s\S]*?)<\/p>/) || [])[1]));
  set('latest_title', decode((home.match(/sm-latest-gopi[^>]*>([\s\S]*?)<\/h2>/) || [])[1]));
  const latestLinks = [...((home.match(/class="sm-latest-coming">([\s\S]*?)<\/p>/) || [])[1] || '').matchAll(/<a href="([^"]+)">([\s\S]*?)<\/a>/g)]
    .map((m) => `${decode(m[2])} | ${m[1].replace(SOURCE, '')}`).join('\n');
  set('latest_links', latestLinks);
  const latestImg = (home.match(/sm-latest-col-one"><img[^>]*src="([^"]+)"/) || [])[1];
  set('latest_image', await localImage(latestImg && latestImg.replace(/-\d+x\d+(\.\w+)$/, '$1')));
  // Quotes
  const homeText = decode(home.replace(/<br\s*\/?>/g, ' '));
  set('children_quote', (homeText.match(/“It’s lovely[^”]+”/) || [])[0]);
  set('books_quote', bySlug.books && firstQuote(bySlug.books.content.rendered));
  set('children_books_quote', bySlug['childrens-books'] && firstQuote(bySlug['childrens-books'].content.rendered));
  // About teaser on home page
  const aboutP = home.match(/<p[^>]*>(Author, philanthropist[\s\S]*?)<\/p>/);
  if (aboutP) set('about_teaser', clean(aboutP[1].replace(new RegExp(`https?://${SOURCE_HOST.replace(/\./g, '\\.')}`, 'g'), '')));
  const teaserImg = (home.match(/<img[^>]*src="([^"]*Sudha-Murty-home[^"]*)"/) || home.match(/data-lazy-src="([^"]*Sudha-Murty-home[^"]*)"/) || [])[1];
  set('about_teaser_image', await localImage(teaserImg));
  // Social links (footer "Follow" block)
  for (const [key, re] of [['instagram', /instagram\.com/], ['x', /(twitter|x)\.com/], ['linkedin', /linkedin\.com/], ['youtube', /youtube\.com/]]) {
    const link = [...home.matchAll(/<a[^>]+href="([^"]+)"[^>]*>/g)].map((m) => m[1]).find((h) => re.test(h) && !/hashtag|watch\?/.test(h));
    set(key, link);
  }
  const credit = home.match(/Created by[\s\S]*?<\/p>/);
  if (credit) set('footer_credit', clean(credit[0].replace(/<\/p>$/, '')));

  // Home carousels: which books, in which order
  db.exec('UPDATE books SET home_slider = 0, bestseller = 0');
  for (const [id, col] of [['children-books-slider', 'home_slider'], ['adult-books-slider', 'bestseller']]) {
    const seg = (home.split(`id="${id}"`)[1] || '').split('</section>')[0];
    [...seg.matchAll(/href="[^"]*\/(?:adult|children)-books\/([^/"]+)\/?" class="splide__slide/g)]
      .forEach((m, i) => db.prepare(`UPDATE books SET ${col} = ? WHERE slug = ?`).run(i + 1, m[1])); // value = position in carousel
  }
}

(async () => {
  const t0 = Date.now();
  if (db.prepare('SELECT COUNT(*) c FROM books').get().c && !process.argv.includes('--update')) {
    console.log('This site already has content. Re-importing overwrites books, media, awards and pages with the old site\'s versions,\n' +
      'undoing edits made in the admin panel. To do it anyway run:  npm run import -- --update  (add --keep-settings to keep page and home-page texts)');
    process.exit(1);
  }
  console.log(`Importing from ${SOURCE}${SKIP_IMAGES ? ' (no images)' : ''} …`);
  const pages = await wpAll('pages');
  await importBooks();
  await importMedia();
  await importPages(pages);
  importAwards(pages.find((p) => p.slug === 'awards-recognition'));
  await importSettings(pages);
  const c = (t) => db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
  console.log(`\nDone in ${Math.round((Date.now() - t0) / 1000)}s — books: ${c('books')}, media: ${c('media')}, awards: ${c('awards')}, pages: ${c('pages')}, images checked: ${downloaded.size}`);
})().catch((e) => { console.error('\nImport failed:', e.message); process.exit(1); });
