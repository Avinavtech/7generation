// Confirm deletes, preview images before upload, markdown toolbar
document.querySelectorAll('form[data-confirm]').forEach((f) =>
  f.addEventListener('submit', (e) => { if (!confirm(f.dataset.confirm)) e.preventDefault(); }));

document.querySelectorAll('.img-field input[type=file]').forEach((input) => {
  input.addEventListener('change', () => {
    const file = input.files[0], img = input.closest('.img-field').querySelector('.img-preview');
    if (file && img) { img.src = URL.createObjectURL(file); img.hidden = false; }
  });
});

document.querySelectorAll('.md-tools button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const ta = btn.closest('.field').querySelector('textarea');
    const { selectionStart: s, selectionEnd: e, value: v } = ta;
    const sel = v.slice(s, e), md = btn.dataset.md;
    let out;
    if (md === 'link') { const url = prompt('Link address (https://...)'); if (!url) return; out = `[${sel || 'link text'}](${url})`; }
    else if (btn.hasAttribute('data-line')) { const ls = v.lastIndexOf('\n', s - 1) + 1; ta.setRangeText(md, ls, ls, 'end'); ta.focus(); return; }
    else out = md + (sel || 'text') + md;
    ta.setRangeText(out, s, e, 'end'); ta.focus();
  });
});
