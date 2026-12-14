// SQLite database (built into Node 22.13+). Schema plus default settings.
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(DATA_DIR, 'uploads');

// First start on a new server: if the data folder is empty and the deploy package
// carries a seed-data/ folder (database + images from the import), copy it in.
// Later deploys never overwrite an existing database.
const SEED_DIR = process.env.SEED_DIR || path.join(__dirname, 'seed-data');
if (!fs.existsSync(path.join(DATA_DIR, 'site.db')) && fs.existsSync(path.join(SEED_DIR, 'site.db'))) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.cpSync(SEED_DIR, DATA_DIR, { recursive: true });
  console.log(`[site] Copied initial content from ${SEED_DIR} to ${DATA_DIR}`);
}
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'site.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wp_id INTEGER UNIQUE,
  slug TEXT UNIQUE NOT NULL,
  audience TEXT NOT NULL DEFAULT 'adult',      -- 'adult' or 'children'
  title TEXT NOT NULL,
  cover TEXT, description TEXT, excerpt TEXT,
  type TEXT, genre TEXT, language TEXT, age TEXT,
  credit TEXT,                                  -- e.g. "Original" or "Translated by ..."
  amazon_url TEXT, flipkart_url TEXT, other_links TEXT,
  edition_group TEXT,                           -- books sharing this key are shown as other languages
  home_slider INTEGER DEFAULT 0,                -- children's carousel on home page
  bestseller INTEGER DEFAULT 0,                 -- bestsellers carousel on home page
  sort_order INTEGER DEFAULT 0,
  published_at TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS books_audience ON books(audience, published_at);
CREATE TABLE IF NOT EXISTS media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wp_id INTEGER UNIQUE,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL, type TEXT, excerpt TEXT, source TEXT, url TEXT, image TEXT,
  published_at TEXT, sort_order INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS awards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT, kind TEXT, title TEXT NOT NULL, sort_order INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL, heading TEXT, template TEXT DEFAULT 'story',
  hero_image TEXT, intro TEXT, body TEXT, meta_description TEXT,
  in_footer INTEGER DEFAULT 0, sort_order INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

function getSettings() {
  const out = {};
  for (const row of db.prepare('SELECT key, value FROM settings').all()) out[row.key] = row.value;
  return out;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value == null ? '' : String(value));
}

// Default settings: only filled in when missing, so the admin's edits and the importer's values are kept.
const DEFAULTS = {
  site_name: 'sudha murty',
  seo_title: 'Sudha Murty | Author, Philanthropist, and Inspiration',
  meta_description: 'Official website of Sudha Murty — author, philanthropist, educator, engineer and public speaker. Explore her books for adults and children, media and awards.',
  logo: '',
  hero_title: 'Stories',
  hero_subtitle: 'open the door to a variety of experiences',
  latest_label: 'Latest',
  latest_title: '',
  latest_image: '',
  latest_links: '',
  children_heading: 'Books for Children',
  children_quote: '',
  bestsellers_heading: 'Bestsellers',
  about_teaser: '',
  about_teaser_image: '',
  about_button: 'Know more',
  books_heading: 'Books',
  books_quote: '',
  children_books_heading: 'Books for Children and Young Adults',
  children_books_quote: '',
  media_heading: 'Media',
  awards_heading: 'Awards & Recognition',
  follow_heading: 'Follow',
  instagram: '', x: '', linkedin: '', youtube: '',
  buy_note: 'and everywhere books are sold.',
  footer_copyright: '© {year} Sudha Murty, All Rights Reserved',
  footer_credit: '',
};
for (const [k, v] of Object.entries(DEFAULTS)) {
  if (!db.prepare('SELECT 1 FROM settings WHERE key = ?').get(k)) setSetting(k, v);
}
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'admin_password_hash'").get()) {
  const pw = process.env.ADMIN_PASSWORD || 'changeme123';
  setSetting('admin_user', process.env.ADMIN_USER || 'admin');
  setSetting('admin_password_hash', bcrypt.hashSync(pw, 10));
  console.log(`[site] Admin login created: ${process.env.ADMIN_USER || 'admin'} / ${process.env.ADMIN_PASSWORD ? '(ADMIN_PASSWORD)' : pw} — change it in Admin → Settings.`);
}

module.exports = { db, getSettings, setSetting, DATA_DIR, UPLOAD_DIR };
