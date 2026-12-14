// Cleans rich-text HTML from the admin editor and the WordPress importer.
const sanitizeHtml = require('sanitize-html');
const { decodeHTML } = require('entities');

const ALLOWED_CLASSES = ['lead', 'quote', 'photo', 'photo-left', 'photo-right', 'deco', 'center'];

function clean(html) {
  return sanitizeHtml(html || '', {
    allowedTags: ['p', 'br', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 'a', 'ul', 'ol', 'li',
      'blockquote', 'figure', 'figcaption', 'img', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'span', 'sup', 'sub'],
    allowedAttributes: {
      a: ['href', 'target', 'rel', 'title'],
      img: ['src', 'alt', 'width', 'height', 'loading'],
      '*': ['class'],
    },
    allowedClasses: { '*': ALLOWED_CLASSES },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowProtocolRelative: false,
    transformTags: {
      b: 'strong', i: 'em',
      a: (tag, attribs) => {
        const ext = /^https?:\/\//.test(attribs.href || '');
        return { tagName: 'a', attribs: { ...attribs, ...(ext ? { target: '_blank', rel: 'noopener' } : {}) } };
      },
      img: (tag, attribs) => ({ tagName: 'img', attribs: { ...attribs, loading: 'lazy' } }),
    },
    // drop empty paragraphs / spans (WordPress leaves many)
    exclusiveFilter: (frame) => (frame.tag === 'p' || frame.tag === 'span') && !frame.text.trim() && !(frame.mediaChildren || []).length,
  }).replace(/(&nbsp;| )+(?=<\/p>)/g, '').trim();
}

// Plain text with entities decoded (EJS escapes it again when printing).
const text = (html) => decodeHTML(sanitizeHtml(html || '', { allowedTags: [], allowedAttributes: {} }))
  .replace(/\s+/g, ' ').trim();

module.exports = { clean, text };
