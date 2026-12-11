// Comment layer: press C (or the Comment button), click anything, write a note.
// Notes are saved through server.mjs to comments.json; localStorage is the fallback.
(() => {
  // Pins anchor to elements under #app if the page has one, otherwise under <body>.
  const root = document.getElementById('app') || document.body;
  const KEY = 'branch-visualizer-workspace-comments';
  const localFile = location.protocol === 'file:';
  let comments = [];
  let commenting = false;
  let popover = null;

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  async function load() {
    try { if (localFile) throw 0; const r = await fetch('/api/comments'); if (!r.ok) throw 0; comments = await r.json(); }
    catch { try { comments = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { comments = []; } }
    render();
  }
  // Every change stamps the comment; the server keeps the newest version of each one.
  const touch = (c) => { c.updatedAt = new Date().toISOString(); };
  const live = () => comments.filter((c) => !c.deleted);
  async function save() {
    try { localStorage.setItem(KEY, JSON.stringify(comments)); } catch {}
    if (localFile) return render();
    try {
      const r = await fetch('/api/comments', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(comments) });
      if (r.ok) comments = await r.json();
    } catch { toast('Saved in this browser only — server not reachable'); }
    render();
  }
  const remove = (c) => { c.deleted = true; touch(c); };
  const flip = (c) => { c.resolved = !c.resolved; touch(c); };
  // A click anywhere outside the open note (or composer) closes it. Pointerdown runs before the
  // click that may open the next one, so clicking another pin swaps cards cleanly.
  document.addEventListener('pointerdown', (e) => {
    // The comments list hides on any click outside it (its own button toggles it),
    // unless an edit inside it still has unsaved words.
    if (!drawer.hidden && !e.target.closest('.wf-drawer') && e.target !== listBtn) {
      const editing = [...drawer.querySelectorAll('textarea')].some((t) => t.value.trim());
      if (!editing) drawer.hidden = true;
    }
    if (!popover || e.target.closest('.wf-pop, .wf-pin')) return;
    const draft = popover.querySelector('textarea');
    if (draft && draft.value.trim()) return; // keep unsaved words; Cancel or Esc closes it
    closePopover();
  }, true);
  // Pick up replies and other people's comments without a reload.
  if (!localFile) setInterval(() => { if (!popover && !commenting && drawer.hidden && !document.hidden) load(); }, 8000);

  // An element's address: child indexes from #app down to it.
  const pathOf = (node) => { const p = []; while (node && node !== root) { p.unshift([...node.parentElement.children].indexOf(node)); node = node.parentElement; } return p.join('/'); };
  const nodeAt = (path) => path === '' ? root : path.split('/').reduce((n, i) => n && n.children[+i], root);
  const visible = (n) => n && n.getClientRects().length > 0 && !n.closest('[hidden]');

  // UI
  const ui = el('div', 'wf-ui');
  const pins = el('div', 'wf-pins');
  const bar = el('div', 'wf-bar');
  const toggle = el('button', 'wf-btn', 'Comment');
  const listBtn = el('button', 'wf-btn', 'Comments');
  const drawer = el('aside', 'wf-drawer');
  drawer.hidden = true;
  drawer.setAttribute('aria-label', 'All comments');
  bar.append(toggle, listBtn);
  ui.append(pins, bar, drawer);
  document.body.append(ui);

  function setMode(on) {
    commenting = on;
    document.body.classList.toggle('wf-commenting', on);
    toggle.classList.toggle('on', on);
    toggle.textContent = on ? 'Click to comment · Esc' : 'Comment';
  }
  toggle.onclick = () => setMode(!commenting);
  listBtn.onclick = () => { drawer.hidden = !drawer.hidden; renderDrawer(); };

  addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    if (e.key === 'Escape') { closePopover(); setMode(false); }
    else if (!typing && (e.key === 'c' || e.key === 'C') && !e.metaKey && !e.ctrlKey) setMode(!commenting);
  });

  let hovered = null;
  document.addEventListener('mouseover', (e) => {
    if (!commenting || e.target.closest('.wf-ui')) return;
    hovered?.classList.remove('wf-hover');
    hovered = e.target; hovered.classList.add('wf-hover');
  });

  document.addEventListener('click', (e) => {
    if (!commenting || e.target.closest('.wf-ui')) return;
    e.preventDefault(); e.stopPropagation();
    const target = e.target.closest('svg') || e.target;
    if (!root.contains(target)) return;
    const r = target.getBoundingClientRect();
    openComposer(target, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, e.clientX, e.clientY);
  }, true);

  function place(node, x, y) {
    node.style.left = Math.max(12, Math.min(x + 12, innerWidth - node.offsetWidth - 12)) + 'px';
    node.style.top = Math.max(12, Math.min(y + 12, innerHeight - node.offsetHeight - 12)) + 'px';
  }
  function closePopover() { popover?.remove(); popover = null; }

  function openComposer(target, rx, ry, x, y) {
    closePopover();
    hovered?.classList.remove('wf-hover');
    popover = el('form', 'wf-pop');
    const label = el('label', 'wf-muted', 'On: ' + snippet(target));
    const ta = el('textarea');
    ta.rows = 4; ta.placeholder = 'Your comment — paste a screenshot with ⌘V'; ta.setAttribute('aria-label', 'Comment');
    const images = [];
    const thumbs = el('div', 'wf-thumbs');
    attachPaste(ta, images, thumbs);
    const row = el('div', 'wf-row');
    const ok = el('button', 'wf-btn primary', 'Save');
    const cancel = el('button', 'wf-btn', 'Cancel');
    cancel.type = 'button'; cancel.onclick = closePopover;
    row.append(cancel, ok);
    popover.append(label, ta, thumbs, row);
    popover.onsubmit = (e) => {
      e.preventDefault();
      if (!ta.value.trim() && !images.length) return;
      comments.push({ id: crypto.randomUUID(), route: location.hash, path: pathOf(target), rx: +rx.toFixed(3), ry: +ry.toFixed(3), on: snippet(target), text: ta.value.trim(), images, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), resolved: false });
      closePopover(); setMode(false); save();
    };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) popover.requestSubmit(); });
    ui.append(popover); place(popover, x, y);
    setMode(false); ta.focus();
  }

  // ⌘V of a screenshot attaches it. Text always pastes as text: many apps put an image of the
  // copied text on the clipboard too, and that must not swallow the paste.
  function attachPaste(ta, images, thumbs) {
    ta.addEventListener('paste', async (e) => {
      const items = [...e.clipboardData.items];
      if (items.some((i) => i.type === 'text/plain')) return;
      const files = items.filter((i) => i.type.startsWith('image/')).map((i) => i.getAsFile());
      if (!files.length) return;
      e.preventDefault();
      for (const file of files) {
        const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(file); });
        try {
          const res = await fetch('/api/upload', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data }) });
          const { path } = await res.json();
          images.push(path);
          thumbs.append(Object.assign(el('img'), { src: path, alt: 'Pasted screenshot' }));
        } catch { toast('Could not save the image — is server.mjs running?'); }
      }
    });
  }

  // Edit a saved comment in place: same box, same paste, ⌘Enter saves.
  function editInto(host, c, done) {
    const ta = el('textarea'); ta.rows = 4; ta.value = c.text; ta.setAttribute('aria-label', 'Edit comment');
    const images = [...(c.images ?? [])];
    const thumbs = el('div', 'wf-thumbs');
    for (const src of images) thumbs.append(Object.assign(el('img'), { src, alt: 'Screenshot' }));
    attachPaste(ta, images, thumbs);
    const row = el('div', 'wf-row');
    const cancel = el('button', 'wf-btn', 'Cancel'); cancel.type = 'button';
    const ok = el('button', 'wf-btn primary', 'Save'); ok.type = 'button';
    const commit = () => { if (!ta.value.trim() && !images.length) return; c.text = ta.value.trim(); c.images = images; touch(c); done(); save(); };
    ok.onclick = commit; cancel.onclick = done;
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) commit(); });
    row.append(cancel, ok);
    host.replaceChildren(ta, thumbs, row);
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  function openNote(c, x, y) {
    closePopover();
    popover = el('div', 'wf-pop');
    const meta = el('div', 'wf-muted', `${new Date(c.createdAt).toLocaleString()} · ${c.route}${c.fixed && !c.resolved ? ' · fixed, please verify' : ''}`);
    const body = el('p', 'wf-text', c.text);
    const row = el('div', 'wf-row');
    const del = el('button', 'wf-btn', 'Delete');
    const edit = el('button', 'wf-btn', 'Edit');
    const res = el('button', 'wf-btn primary', c.resolved ? 'Reopen' : 'Resolve');
    del.onclick = () => { remove(c); closePopover(); save(); };
    res.onclick = () => { flip(c); closePopover(); save(); };
    const box = el('div', 'wf-col');
    box.append(body, ...extras(c), row);
    edit.onclick = () => editInto(box, c, closePopover);
    row.append(del, edit, res);
    popover.append(meta, box);
    ui.append(popover); place(popover, x, y);
  }

  // Pasted screenshots and the reply, under a comment.
  function extras(c) {
    const out = [];
    if (c.images?.length) {
      const t = el('div', 'wf-thumbs');
      for (const src of c.images) { const a = el('a'); a.href = src; a.target = '_blank'; a.append(Object.assign(el('img'), { src, alt: 'Screenshot' })); t.append(a); }
      out.push(t);
    }
    if (c.reply) out.push(el('p', 'wf-reply', c.reply));
    return out;
  }

  const snippet = (n) => (n.getAttribute('aria-label') || n.textContent || n.tagName).replace(/\s+/g, ' ').trim().slice(0, 60);

  function render() {
    pins.replaceChildren();
    const open = live().filter((c) => !c.resolved);
    const toVerify = open.filter((c) => c.fixed).length;
    listBtn.textContent = toVerify ? `Comments (${open.length} · ${toVerify} to verify)` : `Comments (${open.length})`;
    // Only pins left on the section you're looking at; the list shows the rest.
    const here = location.hash.split('/')[1];
    open.forEach((c) => {
      if ((c.route ?? '').split('/')[1] !== here) return;
      const n = nodeAt(c.path);
      if (!visible(n)) return;
      const r = n.getBoundingClientRect();
      const pin = el('button', 'wf-pin' + (c.fixed ? ' fixed' : ''), String(live().indexOf(c) + 1));
      pin.setAttribute('aria-label', 'Comment: ' + c.text);
      pin.style.left = r.left + c.rx * r.width + 'px';
      pin.style.top = r.top + c.ry * r.height + 'px';
      pin.onclick = (e) => openNote(c, e.clientX, e.clientY);
      pins.append(pin);
    });
    if (!drawer.hidden) renderDrawer();
  }

  function renderDrawer() {
    drawer.replaceChildren();
    const head = el('div', 'wf-row');
    head.append(el('strong', '', 'Comments'), Object.assign(el('button', 'wf-btn', 'Close'), { onclick: () => { drawer.hidden = true; } }));
    drawer.append(head);
    if (!live().length) drawer.append(el('p', 'wf-muted', 'No comments yet. Press C, then click anything.'));
    live().forEach((c, i) => {
      const item = el('div', 'wf-item' + (c.resolved ? ' done' : ''));
      if (c.fixed && !c.resolved) item.append(el('span', 'wf-fixed', 'Fixed — please verify'));
      const go = el('button', 'wf-link', `#${i + 1} · ${c.route}`);
      go.onclick = () => { location.hash = c.route; };
      item.append(go, el('div', 'wf-muted', 'On: ' + c.on), el('p', 'wf-text', c.text), ...extras(c));
      const row = el('div', 'wf-row');
      row.append(
        Object.assign(el('button', 'wf-btn', c.resolved ? 'Reopen' : 'Resolve'), { onclick: () => { flip(c); save(); } }),
        Object.assign(el('button', 'wf-btn', 'Edit'), { onclick: () => editInto(item, c, renderDrawer) }),
        Object.assign(el('button', 'wf-btn', 'Delete'), { onclick: () => { remove(c); save(); } }),
      );
      item.append(row);
      drawer.append(item);
    });
  }

  function toast(msg) { const t = el('div', 'wf-toast', msg); ui.append(t); setTimeout(() => t.remove(), 3000); }

  let raf = 0;
  const reflow = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); };
  addEventListener('resize', reflow);
  addEventListener('scroll', reflow, true);
  document.addEventListener('wf:route', () => { closePopover(); reflow(); });
  load();
})();
