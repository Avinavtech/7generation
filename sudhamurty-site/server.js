const express = require('express');
const session = require('express-session');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { db, getSettings, setSetting, DATA_DIR, UPLOAD_DIR } = require('./db');
const { clean, text } = require('./lib/sanitize');
const sharp = require('sharp');

const app = express();
const PORT = process.env.PORT || 3000;
const BASE_URL = (process.env.BASE_URL || '').replace(/\/$/, ''); // e.g. https://sudhamurty.in (for sitemap / canonical)

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.urlencoded({ extended: false, limit: '4mb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '7d' }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d', fallthrough: true }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// ---------- resized images: /img/<width>/<path inside uploads> → cached WebP ----------
const CACHE_DIR = path.join(DATA_DIR, 'cache');
const WIDTHS = [240, 400, 800, 1200];
const resizing = new Map();
app.get(/^\/img\/(\d+)\/(.+)$/, async (req, res, next) => {
  const w = Number(req.params[0]);
  const rel = decodeURIComponent(req.params[1]);
  const src = path.join(UPLOAD_DIR, rel);
  if (!WIDTHS.includes(w) || !src.startsWith(UPLOAD_DIR + path.sep) || /\.svg$/i.test(rel)) return next();
  const out = path.join(CACHE_DIR, String(w), rel + '.webp');
  try {
    if (!fs.existsSync(out)) {
      if (!fs.existsSync(src)) return next();
      if (!resizing.has(out)) resizing.set(out, (async () => {
        fs.mkdirSync(path.dirname(out), { recursive: true });
        await sharp(src).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 80 }).toFile(out + '.tmp');
        fs.renameSync(out + '.tmp', out);
      })().finally(() => resizing.delete(out)));
      await resizing.get(out);
    }
    res.set('Cache-Control', 'public, max-age=2592000');
    res.type('image/webp').sendFile(out);
  } catch (e) { console.error('resize failed', rel, e.message); res.redirect('/uploads/' + rel); }
});
// thumb('/uploads/wp/x.jpg', 400) → '/img/400/wp/x.jpg' (SVGs and outside images are returned unchanged)
const thumb = (url, w) => (url && url.startsWith('/uploads/') && !/\.svg$/i.test(url) ? `/img/${w}/${url.slice(9)}` : url);

const secretFile = path.join(DATA_DIR, '.session-secret');
const SESSION_SECRET = process.env.SESSION_SECRET ||
  (fs.existsSync(secretFile) ? fs.readFileSync(secretFile, 'utf8')
    : (() => { const s = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(secretFile, s); return s; })());
app.use(session({
  secret: SESSION_SECRET, resave: false, saveUninitialized: false, name: 'sm.sid',
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 1000 * 60 * 60 * 8 },
}));

// ---------- uploads ----------
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const d = new Date(), dir = path.join(UPLOAD_DIR, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'));
      fs.mkdirSync(dir, { recursive: true }); cb(null, dir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '');
      const base = path.basename(file.originalname, path.extname(file.originalname)).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
      cb(null, `${base || 'image'}-${crypto.randomBytes(3).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|gif|avif)$/.test(file.mimetype)),
});
const fileUrl = (f) => '/uploads/' + path.relative(UPLOAD_DIR, f.path).split(path.sep).join('/');

// ---------- helpers ----------
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'item';
function uniqueSlug(table, base, id) {
  let slug = slugify(base), n = 1;
  while (db.prepare(`SELECT id FROM ${table} WHERE slug = ? AND id != ?`).get(slug, id || 0)) slug = `${slugify(base)}-${++n}`;
  return slug;
}
const bookUrl = (b) => `/${b.audience === 'children' ? 'children-books' : 'adult-books'}/${b.slug}/`;
const parseLinks = (s) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
  const i = l.indexOf('|');
  return i > -1 ? { label: l.slice(0, i).trim(), url: l.slice(i + 1).trim() } : { label: l, url: l };
});
const splitList = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const year = (d) => (d || '').slice(0, 4);
const footerPages = () => db.prepare('SELECT slug, title FROM pages WHERE in_footer = 1 ORDER BY sort_order, title').all();

app.use((req, res, next) => {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(16).toString('hex');
  Object.assign(res.locals, {
    csrf: req.session.csrf, site: getSettings(), path: req.path, isAdmin: !!req.session.admin,
    bookUrl, year, splitList, thumb, baseUrl: BASE_URL, footerPages, title: null, description: null, ogImage: null, bodyClass: '',
  });
  next();
});
function checkCsrf(req, res, next) {
  if (req.body && req.body._csrf === req.session.csrf) return next();
  res.status(403).send('This form expired. Go back, refresh the page and try again.');
}

// ================= PUBLIC SITE =================
app.get('/', (req, res) => {
  const s = res.locals.site;
  res.render('home', {
    bodyClass: 'page-home',
    childrenBooks: db.prepare('SELECT * FROM books WHERE home_slider > 0 ORDER BY home_slider').all(),
    bestsellers: db.prepare('SELECT * FROM books WHERE bestseller > 0 ORDER BY bestseller').all(),
    latestLinks: parseLinks(s.latest_links),
  });
});

// Book listings — same URLs as the old site
const LIST = {
  adult: { url: '/books/', headingKey: 'books_heading', quoteKey: 'books_quote', banner: 'books', facets: ['type', 'language', 'genre'] },
  children: { url: '/childrens-books/', headingKey: 'children_books_heading', quoteKey: 'children_books_quote', banner: 'children', facets: ['age', 'type', 'language', 'genre'] },
};
function facetValues(audience, col) {
  const set = new Set();
  for (const r of db.prepare(`SELECT ${col} v FROM books WHERE audience = ? AND ${col} != ''`).all(audience)) splitList(r.v).forEach((v) => set.add(v));
  return [...set].sort((a, b) => (col === 'age' ? parseInt(a, 10) - parseInt(b, 10) : a.localeCompare(b)));
}
function listBooks(audience) {
  return (req, res) => {
    const cfg = LIST[audience], per = 24;
    const f = { q: String(req.query.q || '').trim().slice(0, 80), sort: ['old', 'az'].includes(req.query.sort) ? req.query.sort : 'new' };
    const where = ['audience = ?'], args = [audience];
    for (const col of cfg.facets) {
      const v = String(req.query[col] || '').trim();
      if (!v) continue;
      f[col] = v;
      where.push(`(', ' || ${col} || ', ') LIKE ?`); args.push(`%, ${v}, %`);
    }
    if (f.q) { where.push('(title LIKE ? OR description LIKE ?)'); args.push(`%${f.q}%`, `%${f.q}%`); }
    const order = { new: 'published_at DESC, id DESC', old: 'published_at ASC, id ASC', az: 'title COLLATE NOCASE ASC' }[f.sort];
    const total = db.prepare(`SELECT COUNT(*) c FROM books WHERE ${where.join(' AND ')}`).get(...args).c;
    const pages = Math.max(1, Math.ceil(total / per));
    const page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
    const books = db.prepare(`SELECT * FROM books WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, per, (page - 1) * per);
    const facets = Object.fromEntries(cfg.facets.map((c) => [c, facetValues(audience, c)]));
    const s = res.locals.site;
    res.render('books', {
      title: audience === 'children' ? "Children's Books" : 'Books', bodyClass: `page-books banner-${cfg.banner}`,
      heading: s[cfg.headingKey], quote: s[cfg.quoteKey], audience, cfg, books, total, page, pages, facets, f,
      description: audience === 'children' ? 'Books for children and young adults by Sudha Murty.' : 'Novels, short stories, travelogues and non-fiction by Sudha Murty.',
    });
  };
}
app.get('/books', listBooks('adult'));
app.get('/childrens-books', listBooks('children'));

function showBook(audience) {
  return (req, res, next) => {
    const book = db.prepare('SELECT * FROM books WHERE slug = ? AND audience = ?').get(req.params.slug, audience);
    if (!book) {
      // Old links sometimes point at the other audience's path
      const other = db.prepare('SELECT * FROM books WHERE slug = ?').get(req.params.slug);
      return other ? res.redirect(301, bookUrl(other)) : next();
    }
    const editions = book.edition_group
      ? db.prepare('SELECT * FROM books WHERE edition_group = ? AND id != ? ORDER BY language').all(book.edition_group, book.id) : [];
    const more = db.prepare(`SELECT * FROM books WHERE audience = ? AND id != ? AND (edition_group IS NULL OR edition_group != ?) AND cover != ''
      ORDER BY (home_slider > 0 OR bestseller > 0) DESC, published_at DESC LIMIT 6`).all(audience, book.id, book.edition_group || '');
    const links = [];
    if (book.amazon_url) links.push({ label: 'Amazon India', url: book.amazon_url });
    if (book.flipkart_url) links.push({ label: 'Flipkart', url: book.flipkart_url });
    links.push(...parseLinks(book.other_links));
    res.render('book', {
      title: book.title, bodyClass: 'page-book', book, editions, more, links,
      description: text(book.description).slice(0, 160), ogImage: book.cover,
      backUrl: LIST[audience].url, backLabel: audience === 'children' ? "Children's Books" : 'Books',
    });
  };
}
app.get('/adult-books', (req, res) => res.redirect(301, '/books/'));
app.get('/children-books', (req, res) => res.redirect(301, '/childrens-books/'));
app.get('/adult-books/:slug', showBook('adult'));
app.get('/children-books/:slug', showBook('children'));

app.get('/media', (req, res) => {
  const type = String(req.query.type || '');
  const types = db.prepare("SELECT DISTINCT type FROM media WHERE type != '' ORDER BY type").all().map((r) => r.type);
  const items = type
    ? db.prepare('SELECT * FROM media WHERE type = ? ORDER BY sort_order, published_at DESC, id DESC').all(type)
    : db.prepare('SELECT * FROM media ORDER BY sort_order, published_at DESC, id DESC').all();
  res.render('media', { title: 'Media', bodyClass: 'page-media banner-media', items, types, type, description: 'Sudha Murty in the media: articles, videos and interviews.' });
});

app.get('/awards-recognition', (req, res) => {
  const groups = [];
  for (const a of db.prepare('SELECT * FROM awards ORDER BY sort_order, id').all()) {
    let g = groups.find((x) => x.category === a.category);
    if (!g) groups.push(g = { category: a.category, kinds: [] });
    let k = g.kinds.find((x) => x.kind === a.kind);
    if (!k) g.kinds.push(k = { kind: a.kind, items: [] });
    k.items.push(a);
  }
  res.render('awards', { title: 'Awards & Recognition', bodyClass: 'page-awards banner-awards', groups, description: 'Awards, honours and honorary doctorates received by Sudha Murty.' });
});

app.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nDisallow: /admin\n${BASE_URL ? `Sitemap: ${BASE_URL}/sitemap.xml\n` : ''}`));
app.get('/sitemap.xml', (req, res) => {
  const base = BASE_URL || `${req.protocol}://${req.get('host')}`;
  const urls = ['/', '/books/', '/childrens-books/', '/media/', '/awards-recognition/',
    ...db.prepare('SELECT slug FROM pages').all().map((p) => `/${p.slug}/`),
    ...db.prepare('SELECT slug, audience FROM books').all().map(bookUrl)];
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${base}${u}</loc></url>`).join('\n')}\n</urlset>`);
});

// ================= ADMIN =================
const RESOURCES = {
  books: {
    label: 'Books', singular: 'Book', table: 'books', slugFrom: 'title', slugPrefix: (r) => (r.audience === 'children' ? '/children-books/' : '/adult-books/'),
    order: { new: 'published_at DESC, id DESC', title: 'title COLLATE NOCASE' }, search: ['title', 'language'],
    filters: [{ name: 'audience', label: 'All books', options: [['adult', 'Adult books'], ['children', "Children's books"]] }],
    columns: ['cover', 'title', 'audience', 'language', 'published_at'],
    publicUrl: bookUrl,
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'audience', label: 'Section', type: 'select', options: [['adult', 'Books (adults)'], ['children', "Children's books"]], required: true },
      { name: 'cover', label: 'Cover image', type: 'image', hint: 'Portrait book cover (about 2:3).' },
      { name: 'description', label: 'Description', type: 'html' },
      { name: 'excerpt', label: 'Short summary', type: 'textarea', rows: 3, hint: 'Shown in the book list. Leave empty to use the start of the description.' },
      { name: 'type', label: 'Type', type: 'text', list: 'type', hint: 'e.g. Novel, Short Stories, Children’s Stories, Travellogue' },
      { name: 'genre', label: 'Genre', type: 'text', list: 'genre', hint: 'Fiction or Non Fiction' },
      { name: 'language', label: 'Language', type: 'text', list: 'language', hint: 'Separate several with commas.' },
      { name: 'age', label: 'Age group (children’s books)', type: 'text', list: 'age', hint: 'e.g. 6+ or 10+' },
      { name: 'credit', label: 'Original / translation credit', type: 'text', hint: 'e.g. "Original" or "Translated by …"' },
      { name: 'published_at', label: 'Publication date', type: 'date', hint: 'Used for "New to old" sorting.' },
      { name: 'amazon_url', label: 'Amazon India link', type: 'url' },
      { name: 'flipkart_url', label: 'Flipkart link', type: 'url' },
      { name: 'other_links', label: 'Other shop links', type: 'textarea', rows: 3, hint: 'One per line: "Shop name | https://…"' },
      { name: 'edition_group', label: 'Edition group', type: 'text', list: 'edition_group', hint: 'Books with the same group are listed under "Also available in". Use the slug of the original book, e.g. three-thousand-stitches.' },
      { name: 'home_slider', label: 'Position in home "Books for Children" carousel', type: 'number', hint: '0 = not shown. 1 shows first.' },
      { name: 'bestseller', label: 'Position in home "Bestsellers" carousel', type: 'number', hint: '0 = not shown. 1 shows first.' },
    ],
  },
  media: {
    label: 'Media', singular: 'Media item', table: 'media', slugFrom: 'title', order: { new: 'sort_order, published_at DESC, id DESC' },
    columns: ['image', 'title', 'type', 'published_at'], search: ['title'],
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'type', label: 'Type', type: 'text', list: 'type', hint: 'Article, Video or Podcast' },
      { name: 'excerpt', label: 'Summary', type: 'textarea', rows: 3 },
      { name: 'url', label: 'Link to the article / video', type: 'url' },
      { name: 'source', label: 'Source line', type: 'text', hint: 'e.g. "Published on Telegraph India"' },
      { name: 'image', label: 'Image', type: 'image' },
      { name: 'published_at', label: 'Date', type: 'date' },
      { name: 'sort_order', label: 'Sort order', type: 'number', hint: 'Lower shows first; then newest first.' },
    ],
  },
  awards: {
    label: 'Awards', singular: 'Award', table: 'awards', order: { new: 'sort_order, id' },
    columns: ['category', 'kind', 'title', 'sort_order'], search: ['title'],
    fields: [
      { name: 'title', label: 'Award / honour', type: 'text', required: true },
      { name: 'category', label: 'Category', type: 'text', list: 'category', hint: 'e.g. Literature/ Writing, Social Work/ Contribution, Others' },
      { name: 'kind', label: 'Group', type: 'text', list: 'kind', hint: 'e.g. Awards or Honourary Doctorates' },
      { name: 'sort_order', label: 'Sort order', type: 'number' },
    ],
  },
  pages: {
    label: 'Pages', singular: 'Page', table: 'pages', slugFrom: 'title', slugPrefix: () => '/', order: { new: 'sort_order, title' },
    columns: ['title', 'template', 'in_footer'], search: ['title'],
    publicUrl: (r) => `/${r.slug}/`,
    fields: [
      { name: 'title', label: 'Menu / tab title', type: 'text', required: true },
      { name: 'heading', label: 'Page heading', type: 'text' },
      { name: 'template', label: 'Layout', type: 'select', options: [['story', 'Story page (photo banner, like About)'], ['legal', 'Text page (like Privacy Policy)']] },
      { name: 'hero_image', label: 'Banner photo', type: 'image', hint: 'Story layout only.' },
      { name: 'intro', label: 'Introduction (large text)', type: 'html', rows: 5 },
      { name: 'body', label: 'Content', type: 'html', rows: 22 },
      { name: 'meta_description', label: 'Search engine description', type: 'textarea', rows: 2 },
      { name: 'in_footer', label: 'Link in footer', type: 'checkbox' },
      { name: 'sort_order', label: 'Sort order', type: 'number' },
    ],
  },
};

const SETTINGS_FIELDS = [
  { group: 'Home — top', fields: [
    { name: 'hero_title', label: 'Big heading', type: 'text', hint: 'The middle "o" gets the flower.' },
    { name: 'hero_subtitle', label: 'Line below heading', type: 'text' },
  ] },
  { group: 'Home — latest release', fields: [
    { name: 'latest_label', label: 'Small label', type: 'text' },
    { name: 'latest_title', label: 'Title', type: 'text' },
    { name: 'latest_image', label: 'Image', type: 'image' },
    { name: 'latest_links', label: 'Links', type: 'textarea', rows: 3, hint: 'One per line: "Label | /children-books/slug/"' },
  ] },
  { group: 'Home — carousels & about', fields: [
    { name: 'children_heading', label: 'Children’s carousel heading', type: 'text', hint: 'Pick the books with "Position in home carousel" on each book.' },
    { name: 'children_quote', label: 'Children’s carousel quote', type: 'textarea', rows: 2 },
    { name: 'bestsellers_heading', label: 'Bestsellers heading', type: 'text' },
    { name: 'about_teaser', label: 'About text', type: 'html', rows: 5 },
    { name: 'about_teaser_image', label: 'About photo', type: 'image' },
    { name: 'about_button', label: 'About button label', type: 'text' },
  ] },
  { group: 'Book pages', fields: [
    { name: 'books_heading', label: 'Books page heading', type: 'text' },
    { name: 'books_quote', label: 'Books page quote', type: 'textarea', rows: 2 },
    { name: 'children_books_heading', label: 'Children’s books page heading', type: 'text' },
    { name: 'children_books_quote', label: 'Children’s books page quote', type: 'textarea', rows: 3 },
    { name: 'buy_note', label: 'Text under shop buttons', type: 'text' },
    { name: 'media_heading', label: 'Media page heading', type: 'text' },
    { name: 'awards_heading', label: 'Awards page heading', type: 'text' },
  ] },
  { group: 'Social links & footer', fields: [
    { name: 'follow_heading', label: 'Follow heading', type: 'text' },
    { name: 'instagram', label: 'Instagram URL', type: 'url' },
    { name: 'x', label: 'X (Twitter) URL', type: 'url' },
    { name: 'linkedin', label: 'LinkedIn URL', type: 'url' },
    { name: 'youtube', label: 'YouTube URL', type: 'url' },
    { name: 'footer_copyright', label: 'Copyright line', type: 'text', hint: '{year} becomes the current year.' },
    { name: 'footer_credit', label: 'Credit line', type: 'html', rows: 2 },
  ] },
  { group: 'Site & search engines', fields: [
    { name: 'site_name', label: 'Site name', type: 'text' },
    { name: 'logo', label: 'Logo', type: 'image', hint: 'SVG/PNG wordmark shown in the header and footer.' },
    { name: 'seo_title', label: 'Home page title (browser tab & Google)', type: 'text' },
    { name: 'meta_description', label: 'Home page description (Google)', type: 'textarea', rows: 2 },
  ] },
];

function requireAdmin(req, res, next) {
  if (req.session.admin) return next();
  res.redirect('/admin/login?next=' + encodeURIComponent(req.originalUrl));
}

const attempts = new Map();
app.get('/admin/login', (req, res) => res.render('admin/login', { error: null, next: req.query.next || '/admin' }));
app.post('/admin/login', checkCsrf, (req, res) => {
  const ip = req.ip, now = Date.now();
  const a = attempts.get(ip) || { n: 0, t: now };
  if (now - a.t > 15 * 60 * 1000) { a.n = 0; a.t = now; }
  const nextUrl = /^\/admin(\/[\w\-/?=&%.]*)?$/.test(req.body.next || '') ? req.body.next : '/admin';
  if (a.n >= 10) return res.status(429).render('admin/login', { error: 'Too many attempts. Try again in 15 minutes.', next: nextUrl });
  const s = getSettings();
  if (req.body.username === s.admin_user && bcrypt.compareSync(req.body.password || '', s.admin_password_hash || '')) {
    attempts.delete(ip);
    return req.session.regenerate(() => {
      req.session.admin = true;
      req.session.csrf = crypto.randomBytes(16).toString('hex');
      res.redirect(nextUrl);
    });
  }
  a.n++; attempts.set(ip, a);
  res.status(401).render('admin/login', { error: 'Wrong username or password.', next: nextUrl });
});
app.post('/admin/logout', checkCsrf, (req, res) => req.session.destroy(() => res.redirect('/')));

app.use('/admin', requireAdmin, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.locals.resources = RESOURCES;
  res.locals.path = req.path;
  res.locals.flash = req.session.flash; delete req.session.flash;
  next();
});

app.get('/admin', (req, res) => {
  const c = (sql) => db.prepare(sql).get().c;
  res.render('admin/dashboard', {
    counts: {
      adult: c("SELECT COUNT(*) c FROM books WHERE audience='adult'"), children: c("SELECT COUNT(*) c FROM books WHERE audience='children'"),
      media: c('SELECT COUNT(*) c FROM media'), awards: c('SELECT COUNT(*) c FROM awards'), pages: c('SELECT COUNT(*) c FROM pages'),
      nocover: c("SELECT COUNT(*) c FROM books WHERE cover IS NULL OR cover = ''"),
    },
    recent: db.prepare('SELECT * FROM books ORDER BY id DESC LIMIT 6').all(),
  });
});

// Image upload used by the rich-text editor
app.post('/admin/upload', upload.single('file'), checkCsrf, (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Please choose a JPG, PNG, WebP or GIF image (max 10 MB).' });
  res.json({ url: fileUrl(req.file) });
});

app.get('/admin/settings', (req, res) => res.render('admin/settings', { groups: SETTINGS_FIELDS, values: getSettings() }));
app.post('/admin/settings', upload.any(), checkCsrf, (req, res) => {
  for (const g of SETTINGS_FIELDS) for (const f of g.fields) {
    if (f.type === 'image') {
      const file = (req.files || []).find((x) => x.fieldname === f.name);
      if (file) setSetting(f.name, fileUrl(file));
      else if (req.body[`${f.name}__remove`]) setSetting(f.name, '');
    } else if (f.name in req.body) setSetting(f.name, f.type === 'html' ? clean(req.body[f.name]) : String(req.body[f.name]).trim());
  }
  req.session.flash = 'Settings saved.';
  res.redirect('/admin/settings');
});
app.post('/admin/password', checkCsrf, (req, res) => {
  const s = getSettings();
  const { current, username, password, confirm } = req.body;
  if (!bcrypt.compareSync(current || '', s.admin_password_hash)) req.session.flash = 'Current password is wrong.';
  else if (password && password.length < 8) req.session.flash = 'New password must be at least 8 characters.';
  else if (password !== confirm) req.session.flash = 'New passwords do not match.';
  else {
    if (username && username.trim()) setSetting('admin_user', username.trim());
    if (password) setSetting('admin_password_hash', bcrypt.hashSync(password, 10));
    req.session.flash = 'Login details updated.';
  }
  res.redirect('/admin/settings#login');
});

// ----- generic CRUD -----
function resource(req, res, next) {
  const r = RESOURCES[req.params.res];
  if (!r) return next('route');
  req.r = r; res.locals.key = req.params.res; res.locals.r = r;
  // suggestions for text fields with a "list"
  res.locals.suggest = {};
  for (const f of r.fields) if (f.list) {
    const set = new Set();
    for (const row of db.prepare(`SELECT DISTINCT ${f.list} v FROM ${r.table} WHERE ${f.list} IS NOT NULL AND ${f.list} != ''`).all())
      (f.list === 'edition_group' ? [row.v] : splitList(row.v)).forEach((v) => set.add(v));
    res.locals.suggest[f.name] = [...set].sort();
  }
  next();
}
app.get('/admin/:res', resource, (req, res) => {
  const r = req.r, per = 50;
  const where = [], args = [], f = {};
  for (const flt of r.filters || []) if (req.query[flt.name]) { f[flt.name] = req.query[flt.name]; where.push(`${flt.name} = ?`); args.push(req.query[flt.name]); }
  if (req.query.q) { f.q = String(req.query.q); where.push(`(${r.search.map((c) => `${c} LIKE ?`).join(' OR ')})`); args.push(...r.search.map(() => `%${f.q}%`)); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM ${r.table} ${w}`).get(...args).c;
  const pages = Math.max(1, Math.ceil(total / per)), page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
  const rows = db.prepare(`SELECT * FROM ${r.table} ${w} ORDER BY ${r.order.new} LIMIT ? OFFSET ?`).all(...args, per, (page - 1) * per);
  res.render('admin/list', { rows, total, page, pages, f, query: req.query });
});
app.get('/admin/:res/new', resource, (req, res) => {
  const row = {};
  if (req.r.table === 'books') { row.audience = req.query.audience === 'children' ? 'children' : 'adult'; row.credit = 'Original'; }
  if (req.r.table === 'pages') row.template = 'story';
  res.render('admin/form', { row, isNew: true, error: null });
});
app.get('/admin/:res/:id/edit', resource, (req, res, next) => {
  const row = db.prepare(`SELECT * FROM ${req.r.table} WHERE id = ?`).get(req.params.id);
  if (!row) return next();
  res.render('admin/form', { row, isNew: false, error: null });
});
function saveResource(req, res) {
  const r = req.r, id = req.params.id ? Number(req.params.id) : null;
  const existing = id ? db.prepare(`SELECT * FROM ${r.table} WHERE id = ?`).get(id) : {};
  if (id && !existing) return res.status(404).send('Not found');
  const data = {};
  for (const f of r.fields) {
    const v = req.body[f.name];
    if (f.type === 'checkbox') data[f.name] = v ? 1 : 0;
    else if (f.type === 'number') data[f.name] = parseInt(v, 10) || 0;
    else if (f.type === 'image') {
      const file = (req.files || []).find((x) => x.fieldname === f.name);
      data[f.name] = file ? fileUrl(file) : req.body[`${f.name}__remove`] ? '' : existing[f.name] || '';
    } else if (f.type === 'html') data[f.name] = clean(v);
    else if (f.type === 'select') data[f.name] = f.options.some(([val]) => val === v) ? v : f.options[0][0];
    else data[f.name] = String(v || '').trim();
  }
  if (r.table === 'books' && !data.excerpt) data.excerpt = text(data.description).slice(0, 160) + (text(data.description).length > 160 ? '…' : '');
  const missing = r.fields.filter((f) => f.required && !data[f.name]);
  if (missing.length) return res.status(400).render('admin/form', { row: { ...existing, ...data }, isNew: !id, error: `Please fill in: ${missing.map((f) => f.label).join(', ')}` });
  if (r.slugFrom) data.slug = uniqueSlug(r.table, req.body.slug || data[r.slugFrom], id);
  if (r.table === 'pages' && ['books', 'childrens-books', 'media', 'awards-recognition', 'admin', 'uploads', 'adult-books', 'children-books'].includes(data.slug)) data.slug += '-page';
  if (r.table === 'pages') data.updated_at = new Date().toISOString();
  const cols = Object.keys(data);
  if (id) db.prepare(`UPDATE ${r.table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => data[c]), id);
  else db.prepare(`INSERT INTO ${r.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => data[c]));
  req.session.flash = `${r.singular} saved.`;
  res.redirect(req.body._return && /^\/admin\//.test(req.body._return) ? req.body._return : `/admin/${req.params.res}`);
}
app.post('/admin/:res/new', resource, upload.any(), checkCsrf, saveResource);
app.post('/admin/:res/:id/edit', resource, upload.any(), checkCsrf, saveResource);
app.post('/admin/:res/:id/delete', resource, checkCsrf, (req, res) => {
  db.prepare(`DELETE FROM ${req.r.table} WHERE id = ?`).run(req.params.id);
  req.session.flash = `${req.r.singular} deleted.`;
  res.redirect(`/admin/${req.params.res}`);
});

// ---------- content pages (about, journey, privacy-policy, …) — keep last ----------
app.get('/:slug', (req, res, next) => {
  const page = db.prepare('SELECT * FROM pages WHERE slug = ?').get(req.params.slug);
  if (!page) return next();
  res.render(page.template === 'legal' ? 'page-legal' : 'page-story', {
    title: page.title, page, bodyClass: `page-${page.template} page-${page.slug}`,
    description: page.meta_description || text(page.intro || page.body).slice(0, 160), ogImage: page.hero_image,
  });
});

// Old nested WordPress addresses, e.g. /about/journey/ → /journey/
app.get('/:parent/:slug', (req, res, next) => {
  const page = db.prepare('SELECT slug FROM pages WHERE slug = ?').get(req.params.slug);
  page ? res.redirect(301, `/${page.slug}/`) : next();
});

app.use((req, res) => res.status(404).render('404', { title: 'Page not found', bodyClass: 'page-404' }));
app.use((err, req, res, next) => {
  console.error(err);
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).send('That image is too large (max 10 MB).');
  res.status(500).send('Something went wrong.');
});

app.listen(PORT, () => console.log(`Site running at http://localhost:${PORT}  (admin: /admin)`));
