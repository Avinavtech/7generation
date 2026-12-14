// SQLite database (built into Node 22.13+). Creates tables and seeds sample content on first run.
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'phoxverse.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, subtitle TEXT, cover TEXT,
  description TEXT, year TEXT, publisher TEXT, genre TEXT, language TEXT,
  buy_links TEXT, featured INTEGER DEFAULT 0, sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, cover TEXT, category TEXT,
  excerpt TEXT, body TEXT, published INTEGER DEFAULT 1, published_at TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS gallery (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  image TEXT NOT NULL, caption TEXT, sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS awards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year TEXT, title TEXT NOT NULL, description TEXT, sort_order INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT, email TEXT, subject TEXT, message TEXT, is_read INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

// ---------- settings helpers ----------
function getSettings() {
  const out = {};
  for (const row of db.prepare('SELECT key, value FROM settings').all()) out[row.key] = row.value;
  return out;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value == null ? '' : String(value));
}

// ---------- seed ----------
function seed() {
  const done = db.prepare("SELECT value FROM settings WHERE key = 'seeded'").get();
  if (done) return;

  const initialPassword = process.env.ADMIN_PASSWORD || 'changeme123';
  const defaults = {
    site_name: 'Phoxverse',
    tagline: 'Stories that light the way',
    hero_kicker: 'Author · Storyteller · Dreamer',
    hero_heading: 'Every story is a small lamp in a big world.',
    hero_text: 'Welcome to Phoxverse — a home for books, essays and stories about ordinary people, quiet courage and the wisdom we find along the way.',
    hero_image: '/img/samples/hero.svg',
    portrait: '/img/samples/portrait.svg',
    about_short: 'Phoxverse began with a notebook, a cup of tea and a habit of listening to strangers. Today it is a growing collection of novels, children’s books and essays read by families across the world.',
    about_body: `## The story so far

Phoxverse started as a handful of stories written for family and friends. Those stories found their way into classrooms, libraries and living rooms, and slowly became books.

The writing is simple on purpose. It is meant to be read aloud at bedtime, passed between generations, and remembered long after the last page.

## What you will find here

- **Books** for children and adults — fiction, non-fiction and folk tales retold.
- **Posts** with reflections, travel notes and news about upcoming releases.
- **Gallery** moments from book launches, school visits and festivals.

> “A good story does not end on the last page. It begins there.”

Thank you for reading.`,
    quote_text: 'Read widely, live simply, and leave every place a little kinder than you found it.',
    quote_author: 'Phoxverse',
    email: 'hello@phoxverse.com',
    phone: '',
    address: '',
    instagram: '#', facebook: '#', twitter: '#', youtube: '#',
    footer_text: 'Books and stories for every generation.',
    admin_user: process.env.ADMIN_USER || 'admin',
    admin_password_hash: bcrypt.hashSync(initialPassword, 10),
  };
  for (const [k, v] of Object.entries(defaults)) setSetting(k, v);

  const books = [
    ['The Lamp in the Window', 'lamp-in-the-window', 'A novel', 'cover-1.svg', 'Fiction', '2024', 'Phoxverse Press', true,
      'In a small hill town, a schoolteacher keeps a lamp burning in her window every night. Nobody knows why — until a stranger arrives with a letter forty years late.'],
    ['Grandmother’s Tin Box', 'grandmothers-tin-box', 'Stories for children', 'cover-2.svg', 'Children', '2023', 'Phoxverse Press', true,
      'Twelve short stories tucked away in an old tin box: about a clever crow, a stubborn mango tree and a boy who wanted to count the stars.'],
    ['Roads Without Maps', 'roads-without-maps', 'Essays on travel and people', 'cover-3.svg', 'Non-fiction', '2022', 'Phoxverse Press', true,
      'Essays from trains, bus stands and village fairs — about the people we meet once and remember forever.'],
    ['The Monsoon Ledger', 'the-monsoon-ledger', 'A novel', 'cover-4.svg', 'Fiction', '2021', 'Phoxverse Press', false,
      'A family accountant discovers that the oldest ledger in the house records more than money: it records promises.'],
    ['Little Lessons, Big Hearts', 'little-lessons-big-hearts', 'Folk tales retold', 'cover-5.svg', 'Children', '2020', 'Phoxverse Press', false,
      'Folk tales from many lands, retold for young readers, each ending with a question to talk about together.'],
    ['Letters to the Next Generation', 'letters-to-the-next-generation', 'Non-fiction', 'cover-6.svg', 'Non-fiction', '2019', 'Phoxverse Press', false,
      'Warm, practical letters about money, kindness, failure and hope — written for young people stepping into the world.'],
  ];
  const insBook = db.prepare(`INSERT INTO books (title, slug, subtitle, cover, genre, year, publisher, featured, description, buy_links, language, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  books.forEach((b, i) => insBook.run(b[0], b[1], b[2], '/img/samples/' + b[3], b[4], b[5], b[6], b[7] ? 1 : 0, b[8],
    'Amazon | #\nFlipkart | #\nPublisher | #', 'English', i));

  const posts = [
    ['What a railway platform taught me about patience', 'railway-platform-patience', 'Reflections', 'post-1.svg', '2026-11-02',
      'Four hours, one delayed train and a conversation with a tea seller that I will never forget.'],
    ['New book announcement: The Lamp in the Window', 'new-book-lamp-in-the-window', 'News', 'post-2.svg', '2026-10-15',
      'My new novel is finally here. Here is how it began — with a light I saw in a stranger’s window years ago.'],
    ['Reading aloud: why bedtime stories still matter', 'reading-aloud-bedtime-stories', 'Reading', 'post-3.svg', '2026-09-20',
      'Five simple ways to make reading aloud a family habit, even on the busiest evenings.'],
  ];
  const insPost = db.prepare(`INSERT INTO posts (title, slug, category, cover, published_at, excerpt, body, published) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`);
  for (const p of posts) {
    insPost.run(p[0], p[1], p[2], '/img/samples/' + p[3], p[4], p[5],
      `${p[5]}\n\nThis is a sample post. Open the **admin panel → Posts** to edit it or write your own. You can use simple formatting:\n\n## Headings\n\nWrite paragraphs, add *emphasis*, make lists:\n\n- One thought\n- Another thought\n\n> And add quotes that stand out.\n\nThank you for reading!`);
  }

  const insGal = db.prepare('INSERT INTO gallery (image, caption, sort_order) VALUES (?, ?, ?)');
  ['Book launch evening', 'Reading with students', 'Literature festival', 'Signing session', 'Library visit', 'Storytelling workshop']
    .forEach((c, i) => insGal.run(`/img/samples/gallery-${i + 1}.svg`, c, i));

  const insAward = db.prepare('INSERT INTO awards (year, title, description, sort_order) VALUES (?, ?, ?, ?)');
  [['2025', 'Readers’ Choice Award', 'For “The Lamp in the Window”, voted by readers.'],
   ['2023', 'Best Children’s Book', 'For “Grandmother’s Tin Box”.'],
   ['2021', 'Literary Excellence Honour', 'For contribution to storytelling and reading culture.'],
   ['2019', 'Young Readers Award', 'For “Letters to the Next Generation”.']]
    .forEach((a, i) => insAward.run(a[0], a[1], a[2], i));

  setSetting('seeded', '1');
  console.log(`\n[phoxverse] Database created with sample content.`);
  console.log(`[phoxverse] Admin login: ${defaults.admin_user} / ${process.env.ADMIN_PASSWORD ? '(ADMIN_PASSWORD from env)' : initialPassword}  — change it in Admin → Settings.\n`);
}
seed();

module.exports = { db, getSettings, setSetting, DATA_DIR };
