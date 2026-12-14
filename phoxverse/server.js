const express = require('express');
const session = require('express-session');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { marked } = require('marked');
const { db, getSettings, setSetting, DATA_DIR } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1);
app.use(express.urlencoded({ extended: false, limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1d' }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));

// Session secret: from env, otherwise generated once and stored in the data folder.
const secretFile = path.join(DATA_DIR, '.session-secret');
const SESSION_SECRET = process.env.SESSION_SECRET ||
  (fs.existsSync(secretFile) ? fs.readFileSync(secretFile, 'utf8')
    : (() => { const s = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(secretFile, s); return s; })());
app.use(session({
  secret: SESSION_SECRET, resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 1000 * 60 * 60 * 8 },
}));

// ---------- uploads ----------
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '');
      cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|gif|avif)$/.test(file.mimetype)),
});

// ---------- helpers ----------
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'item';
function uniqueSlug(table, base, id) {
  let slug = slugify(base), n = 1;
  while (db.prepare(`SELECT id FROM ${table} WHERE slug = ? AND id != ?`).get(slug, id || 0)) slug = `${slugify(base)}-${++n}`;
  return slug;
}
const md = (s) => marked.parse(s || '');
const fmtDate = (d) => {
  if (!d) return '';
  const dt = new Date(d);
  return isNaN(dt) ? d : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};
const parseLinks = (s) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
  const [label, url] = l.includes('|') ? l.split('|').map((x) => x.trim()) : ['Buy now', l];
  return { label, url };
});

// CSRF token for all forms
app.use((req, res, next) => {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(16).toString('hex');
  res.locals.csrf = req.session.csrf;
  res.locals.site = getSettings();
  res.locals.path = req.path;
  res.locals.md = md;
  res.locals.fmtDate = fmtDate;
  res.locals.isAdmin = !!req.session.admin;
  next();
});
function checkCsrf(req, res, next) {
  if (req.body && req.body._csrf === req.session.csrf) return next();
  res.status(403).send('Invalid form token. Go back, refresh the page and try again.');
}

// ================= PUBLIC SITE =================
app.get('/', (req, res) => {
  res.render('index', {
    title: null,
    featured: db.prepare('SELECT * FROM books WHERE featured = 1 ORDER BY sort_order, id DESC LIMIT 6').all(),
    posts: db.prepare('SELECT * FROM posts WHERE published = 1 ORDER BY published_at DESC, id DESC LIMIT 3').all(),
    gallery: db.prepare('SELECT * FROM gallery ORDER BY sort_order, id DESC LIMIT 6').all(),
  });
});

app.get('/about', (req, res) => res.render('about', {
  title: 'About', awards: db.prepare('SELECT * FROM awards ORDER BY sort_order, year DESC LIMIT 4').all(),
}));

app.get('/books', (req, res) => {
  const genre = req.query.genre || '';
  const genres = db.prepare("SELECT DISTINCT genre FROM books WHERE genre IS NOT NULL AND genre != '' ORDER BY genre").all().map((r) => r.genre);
  const books = genre
    ? db.prepare('SELECT * FROM books WHERE genre = ? ORDER BY sort_order, id DESC').all(genre)
    : db.prepare('SELECT * FROM books ORDER BY sort_order, id DESC').all();
  res.render('books', { title: 'Books', books, genres, genre });
});

app.get('/books/:slug', (req, res, next) => {
  const book = db.prepare('SELECT * FROM books WHERE slug = ?').get(req.params.slug);
  if (!book) return next();
  const more = db.prepare('SELECT * FROM books WHERE id != ? ORDER BY featured DESC, sort_order LIMIT 4').all(book.id);
  res.render('book', { title: book.title, book, links: parseLinks(book.buy_links), more });
});

app.get('/posts', (req, res) => {
  const per = 9, page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const total = db.prepare('SELECT COUNT(*) AS c FROM posts WHERE published = 1').get().c;
  const posts = db.prepare('SELECT * FROM posts WHERE published = 1 ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?').all(per, (page - 1) * per);
  res.render('posts', { title: 'Posts', posts, page, pages: Math.max(1, Math.ceil(total / per)) });
});

app.get('/posts/:slug', (req, res, next) => {
  const post = db.prepare('SELECT * FROM posts WHERE slug = ?').get(req.params.slug);
  if (!post || (!post.published && !req.session.admin)) return next();
  const recent = db.prepare('SELECT * FROM posts WHERE published = 1 AND id != ? ORDER BY published_at DESC LIMIT 3').all(post.id);
  res.render('post', { title: post.title, post, recent });
});

app.get('/gallery', (req, res) => res.render('gallery', {
  title: 'Gallery', items: db.prepare('SELECT * FROM gallery ORDER BY sort_order, id DESC').all(),
}));

app.get('/awards', (req, res) => res.render('awards', {
  title: 'Awards & Honours', awards: db.prepare('SELECT * FROM awards ORDER BY sort_order, year DESC').all(),
}));

app.get('/contact', (req, res) => res.render('contact', { title: 'Contact', sent: req.query.sent === '1', error: null, form: {} }));
app.post('/contact', checkCsrf, (req, res) => {
  const { name = '', email = '', subject = '', message = '', website = '' } = req.body;
  if (website) return res.redirect('/contact?sent=1'); // honeypot for bots
  if (!name.trim() || !/^\S+@\S+\.\S+$/.test(email) || !message.trim()) {
    return res.status(400).render('contact', { title: 'Contact', sent: false, error: 'Please fill in your name, a valid email and a message.', form: req.body });
  }
  db.prepare('INSERT INTO messages (name, email, subject, message) VALUES (?, ?, ?, ?)')
    .run(name.slice(0, 200), email.slice(0, 200), subject.slice(0, 200), message.slice(0, 5000));
  res.redirect('/contact?sent=1');
});

// ================= ADMIN =================
// Each resource describes its admin form. Field types: text, textarea, markdown, image, number, date, checkbox, select.
const RESOURCES = {
  books: {
    label: 'Books', singular: 'Book', table: 'books', slugFrom: 'title', order: 'sort_order, id DESC',
    columns: ['cover', 'title', 'genre', 'year', 'featured'],
    publicUrl: (r) => `/books/${r.slug}`,
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'subtitle', label: 'Subtitle', type: 'text', hint: 'e.g. "A novel" or "Stories for children"' },
      { name: 'cover', label: 'Cover image', type: 'image', hint: 'Portrait ratio works best (about 2:3).' },
      { name: 'description', label: 'Description', type: 'markdown' },
      { name: 'genre', label: 'Genre / category', type: 'text', hint: 'Used for the filter on the Books page.' },
      { name: 'year', label: 'Year', type: 'text' },
      { name: 'publisher', label: 'Publisher', type: 'text' },
      { name: 'language', label: 'Language', type: 'text' },
      { name: 'buy_links', label: 'Buy links', type: 'textarea', hint: 'One per line, as "Label | URL". Example: Amazon | https://amazon.in/...' },
      { name: 'featured', label: 'Show on home page', type: 'checkbox' },
      { name: 'sort_order', label: 'Sort order', type: 'number', hint: 'Lower numbers show first.' },
    ],
  },
  posts: {
    label: 'Posts', singular: 'Post', table: 'posts', slugFrom: 'title', order: 'published_at DESC, id DESC',
    columns: ['cover', 'title', 'category', 'published_at', 'published'],
    publicUrl: (r) => `/posts/${r.slug}`,
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'cover', label: 'Cover image', type: 'image', hint: 'Landscape works best.' },
      { name: 'category', label: 'Category', type: 'text', hint: 'e.g. News, Reflections, Events' },
      { name: 'published_at', label: 'Publish date', type: 'date' },
      { name: 'excerpt', label: 'Short summary', type: 'textarea', hint: 'Shown on post cards.' },
      { name: 'body', label: 'Content', type: 'markdown', rows: 18 },
      { name: 'published', label: 'Published (visible on site)', type: 'checkbox', default: 1 },
    ],
  },
  gallery: {
    label: 'Gallery', singular: 'Photo', table: 'gallery', order: 'sort_order, id DESC',
    columns: ['image', 'caption', 'sort_order'],
    fields: [
      { name: 'image', label: 'Photo', type: 'image', required: true },
      { name: 'caption', label: 'Caption', type: 'text' },
      { name: 'sort_order', label: 'Sort order', type: 'number' },
    ],
  },
  awards: {
    label: 'Awards', singular: 'Award', table: 'awards', order: 'sort_order, year DESC',
    columns: ['year', 'title'],
    fields: [
      { name: 'title', label: 'Award / honour', type: 'text', required: true },
      { name: 'year', label: 'Year', type: 'text' },
      { name: 'description', label: 'Description', type: 'textarea' },
      { name: 'sort_order', label: 'Sort order', type: 'number' },
    ],
  },
};

const SETTINGS_FIELDS = [
  { group: 'Site', fields: [
    { name: 'site_name', label: 'Site name', type: 'text' },
    { name: 'tagline', label: 'Tagline', type: 'text' },
    { name: 'footer_text', label: 'Footer text', type: 'text' },
  ] },
  { group: 'Home page', fields: [
    { name: 'hero_kicker', label: 'Small line above heading', type: 'text' },
    { name: 'hero_heading', label: 'Main heading', type: 'text' },
    { name: 'hero_text', label: 'Intro text', type: 'textarea' },
    { name: 'hero_image', label: 'Hero image', type: 'image' },
    { name: 'quote_text', label: 'Quote', type: 'textarea' },
    { name: 'quote_author', label: 'Quote author', type: 'text' },
  ] },
  { group: 'About', fields: [
    { name: 'portrait', label: 'Portrait photo', type: 'image' },
    { name: 'about_short', label: 'Short bio (home page)', type: 'textarea' },
    { name: 'about_body', label: 'Full about page', type: 'markdown', rows: 16 },
  ] },
  { group: 'Contact & social', fields: [
    { name: 'email', label: 'Email', type: 'text' },
    { name: 'phone', label: 'Phone', type: 'text' },
    { name: 'address', label: 'Address', type: 'textarea' },
    { name: 'instagram', label: 'Instagram URL', type: 'text' },
    { name: 'facebook', label: 'Facebook URL', type: 'text' },
    { name: 'twitter', label: 'X / Twitter URL', type: 'text' },
    { name: 'youtube', label: 'YouTube URL', type: 'text' },
  ] },
];

function requireAdmin(req, res, next) {
  if (req.session.admin) return next();
  res.redirect('/admin/login?next=' + encodeURIComponent(req.originalUrl));
}
const adminLocals = (req, res, next) => {
  res.locals.resources = RESOURCES;
  res.locals.path = req.path; // path relative to /admin, for the sidebar
  res.locals.unread = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE is_read = 0').get().c;
  res.locals.flash = req.session.flash; delete req.session.flash;
  next();
};

// Simple login rate limit per IP
const attempts = new Map();
app.get('/admin/login', (req, res) => res.render('admin/login', { error: null, next: req.query.next || '/admin' }));
app.post('/admin/login', checkCsrf, (req, res) => {
  const ip = req.ip, now = Date.now();
  const a = attempts.get(ip) || { n: 0, t: now };
  if (now - a.t > 15 * 60 * 1000) { a.n = 0; a.t = now; }
  const nextUrl = /^\/admin(\/|$)/.test(req.body.next || '') ? req.body.next : '/admin';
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

app.use('/admin', requireAdmin, adminLocals);

app.get('/admin', (req, res) => {
  const count = (t) => db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c;
  res.render('admin/dashboard', {
    counts: { books: count('books'), posts: count('posts'), gallery: count('gallery'), awards: count('awards'), messages: count('messages') },
    latest: db.prepare('SELECT * FROM messages ORDER BY id DESC LIMIT 5').all(),
  });
});

// Settings
app.get('/admin/settings', (req, res) => res.render('admin/settings', { groups: SETTINGS_FIELDS, values: getSettings() }));
app.post('/admin/settings', upload.any(), checkCsrf, (req, res) => {
  for (const g of SETTINGS_FIELDS) for (const f of g.fields) {
    if (f.type === 'image') {
      const file = (req.files || []).find((x) => x.fieldname === f.name);
      if (file) setSetting(f.name, '/uploads/' + file.filename);
      else if (req.body[`${f.name}__remove`]) setSetting(f.name, '');
    } else if (f.name in req.body) setSetting(f.name, req.body[f.name]);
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

// Messages
app.get('/admin/messages', (req, res) => res.render('admin/messages', { messages: db.prepare('SELECT * FROM messages ORDER BY id DESC').all() }));
app.post('/admin/messages/:id/read', checkCsrf, (req, res) => {
  db.prepare('UPDATE messages SET is_read = 1 - is_read WHERE id = ?').run(req.params.id); res.redirect('/admin/messages');
});
app.post('/admin/messages/:id/delete', checkCsrf, (req, res) => {
  db.prepare('DELETE FROM messages WHERE id = ?').run(req.params.id); req.session.flash = 'Message deleted.'; res.redirect('/admin/messages');
});

// Generic CRUD for books, posts, gallery, awards
function resource(req, res, next) {
  const r = RESOURCES[req.params.res];
  if (!r) return next('route');
  req.r = r; res.locals.key = req.params.res; res.locals.r = r; next();
}
app.get('/admin/:res', resource, (req, res) => {
  res.render('admin/list', { rows: db.prepare(`SELECT * FROM ${req.r.table} ORDER BY ${req.r.order}`).all() });
});
app.get('/admin/:res/new', resource, (req, res) => {
  const row = {};
  for (const f of req.r.fields) if (f.default != null) row[f.name] = f.default;
  if (req.r.table === 'posts') row.published_at = new Date().toISOString().slice(0, 10);
  res.render('admin/form', { row, isNew: true });
});
app.get('/admin/:res/:id/edit', resource, (req, res, next) => {
  const row = db.prepare(`SELECT * FROM ${req.r.table} WHERE id = ?`).get(req.params.id);
  if (!row) return next();
  res.render('admin/form', { row, isNew: false });
});

function saveResource(req, res) {
  const r = req.r, id = req.params.id ? Number(req.params.id) : null;
  const existing = id ? db.prepare(`SELECT * FROM ${r.table} WHERE id = ?`).get(id) : {};
  if (id && !existing) return res.status(404).send('Not found');
  const data = {};
  for (const f of r.fields) {
    if (f.type === 'checkbox') data[f.name] = req.body[f.name] ? 1 : 0;
    else if (f.type === 'number') data[f.name] = parseInt(req.body[f.name], 10) || 0;
    else if (f.type === 'image') {
      const file = (req.files || []).find((x) => x.fieldname === f.name);
      if (file) data[f.name] = '/uploads/' + file.filename;
      else if (req.body[`${f.name}__remove`]) data[f.name] = '';
      else data[f.name] = existing[f.name] || '';
    } else data[f.name] = (req.body[f.name] || '').trim();
  }
  const missing = r.fields.filter((f) => f.required && !data[f.name]);
  if (missing.length) {
    return res.status(400).render('admin/form', { row: { ...existing, ...data }, isNew: !id, error: `Please fill in: ${missing.map((f) => f.label).join(', ')}` });
  }
  if (r.slugFrom) data.slug = uniqueSlug(r.table, req.body.slug || data[r.slugFrom], id);
  const cols = Object.keys(data);
  if (id) db.prepare(`UPDATE ${r.table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => data[c]), id);
  else db.prepare(`INSERT INTO ${r.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => data[c]));
  req.session.flash = `${r.singular} saved.`;
  res.redirect(`/admin/${req.params.res}`);
}
app.post('/admin/:res/new', resource, upload.any(), checkCsrf, saveResource);
app.post('/admin/:res/:id/edit', resource, upload.any(), checkCsrf, saveResource);
app.post('/admin/:res/:id/delete', resource, checkCsrf, (req, res) => {
  db.prepare(`DELETE FROM ${req.r.table} WHERE id = ?`).run(req.params.id);
  req.session.flash = `${req.r.singular} deleted.`;
  res.redirect(`/admin/${req.params.res}`);
});

// 404 and errors
app.use((req, res) => res.status(404).render('404', { title: 'Page not found' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 500).send(err.code === 'LIMIT_FILE_SIZE' ? 'That image is too large (max 8 MB).' : 'Something went wrong.');
});

app.listen(PORT, () => console.log(`Phoxverse running at http://localhost:${PORT}  (admin: /admin)`));
