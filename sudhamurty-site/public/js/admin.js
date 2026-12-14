// Admin helpers: confirm deletes, image previews, and a small rich-text editor.
document.querySelectorAll('form[data-confirm]').forEach((f) =>
  f.addEventListener('submit', (e) => { if (!confirm(f.dataset.confirm)) e.preventDefault(); }));

document.querySelectorAll('.img-field input[type=file]').forEach((input) => {
  input.addEventListener('change', () => {
    const file = input.files[0], img = input.closest('.img-field').querySelector('.img-preview');
    if (file && img) { img.src = URL.createObjectURL(file); img.hidden = false; }
  });
});

const csrf = document.querySelector('input[name=_csrf]')?.value;

async function uploadImage() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif' });
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return resolve(null);
      const fd = new FormData(); fd.append('_csrf', csrf); fd.append('file', file);
      const res = await fetch('/admin/upload', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { alert(data.error || 'Upload failed'); return resolve(null); }
      resolve(data.url);
    };
    input.click();
  });
}

document.querySelectorAll('[data-rte]').forEach((box) => {
  const area = box.querySelector('.rte-area'), src = box.querySelector('.rte-src'), block = box.querySelector('[data-block]');
  const sync = () => { if (!box.classList.contains('src-mode')) src.value = area.innerHTML; };
  area.addEventListener('input', sync);
  const currentBlock = () => {
    let n = getSelection().anchorNode;
    while (n && n !== area) { if (n.nodeType === 1 && /^(P|H2|H3|H4|BLOCKQUOTE|LI|FIGURE)$/.test(n.tagName)) return n; n = n.parentNode; }
    return null;
  };
  document.addEventListener('selectionchange', () => {
    if (!area.contains(getSelection().anchorNode)) return;
    const b = currentBlock();
    if (b) block.value = b.classList.contains('lead') ? 'lead' : b.classList.contains('quote') ? 'quote' : /^H[23]$/.test(b.tagName) ? b.tagName.toLowerCase() : 'p';
  });
  block.addEventListener('change', () => {
    area.focus();
    const v = block.value;
    document.execCommand('formatBlock', false, ['h2', 'h3'].includes(v) ? v : 'p');
    const b = currentBlock();
    if (b) { b.classList.remove('lead', 'quote'); if (v === 'lead' || v === 'quote') b.classList.add(v); if (!b.className) b.removeAttribute('class'); }
    sync();
  });
  box.querySelectorAll('[data-cmd]').forEach((btn) => btn.addEventListener('click', async () => {
    const cmd = btn.dataset.cmd;
    if (cmd === 'source') {
      if (box.classList.toggle('src-mode')) { src.value = area.innerHTML; src.focus(); }
      else area.innerHTML = src.value;
      btn.classList.toggle('on');
      return;
    }
    area.focus();
    if (cmd === 'link') {
      const url = prompt('Link address (e.g. https://… or /books/)');
      if (url) document.execCommand('createLink', false, url);
    } else if (cmd === 'image' || cmd === 'deco') {
      const range = getSelection().rangeCount ? getSelection().getRangeAt(0) : null;
      const url = await uploadImage();
      if (!url) return;
      area.focus();
      if (range) { getSelection().removeAllRanges(); getSelection().addRange(range); }
      document.execCommand('insertHTML', false, `<figure class="${cmd === 'deco' ? 'deco' : 'photo'}"><img src="${url}" alt=""></figure><p><br></p>`);
    } else document.execCommand(cmd, false, null);
    sync();
  }));
});
document.querySelectorAll('form[data-rte-form]').forEach((form) => form.addEventListener('submit', () => {
  form.querySelectorAll('[data-rte]').forEach((box) => {
    if (!box.classList.contains('src-mode')) box.querySelector('.rte-src').value = box.querySelector('.rte-area').innerHTML;
  });
}));
