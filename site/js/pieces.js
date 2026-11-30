// Reading pieces (11_reading_pieces.sql): the text the readers read, shown to the judges as a
// guide while they score. The text comes from the database only (never the website files) and
// only once the Head Judge has opened judging in a round that reads it.
//   * MC.PiecesPanel(el): the "Reading piece" panel beside the score sheet (Judge, Head Judge).
//     Laptop: beside the sheet at today's default width (clamp(19rem, 30vw, 27rem)) until the
//     judge resizes it. Compact header: worded text-size buttons, Expand, Hide, a tab per
//     round. A drag divider (arrow keys too) is remembered on the device.
//     Expand opens a large reader; Back to scoring or Escape closes it. Phone / tablet: folds
//     above the sheet (closed until tapped); the divider is hidden; Expand is full screen.
//   * MC.piecesCard(s, isAdmin): the Setup card. The Site Admin uploads / replaces / removes a
//     Word file per Item; the browser turns it into plain text (docx.js) and only the text is
//     saved. Before a piece unlocks the card shows only its label, word count and status.
(function () {
  'use strict';
  const MC = window.MC;
  const { esc, api } = MC;
  const WIDE = window.matchMedia('(min-width: 1024px)');
  const SIZE_KEY = 'mcrc_piece_size', WIDTH_KEY = 'mcrc_piece_col';
  const HIDE_KEY = () => 'mcrc_piece_hidden_' + (WIDE.matches ? 'wide' : 'narrow');
  const NOTE = 'For judges only. Please don\'t copy, photograph or share it.';
  const MIN_PCT = 28, MAX_PCT = 40, STEP = 4;
  const roundLabel = (s, n) => (MC.roundLabel ? MC.roundLabel(s, n) : 'Round ' + n);
  const defItem = (s, n) => ((s.rounds || []).find((r) => r.number === n) || {}).default_item_id || null;
  MC.pieceParas = (body) => String(body || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
    .map((p) => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
  const lockText = (s, n) => 'Available when the Head Judge opens judging for ' + roundLabel(s, n) + '.';
  const sizeBtns = () => `<span class="sizebtns" role="group" aria-label="Text size"><button type="button" class="mini" data-piece-size="-1" aria-label="Smaller text">Smaller text</button><button type="button" class="mini" data-piece-size="1" aria-label="Bigger text">Bigger text</button></span>`;
  const size = () => { const v = parseFloat(localStorage.getItem(SIZE_KEY)); return v >= 0.85 && v <= 1.6 ? v : 1.05; };
  const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 18;

  function clampPct(pct, splitW) {
    let minP = MIN_PCT, maxP = MAX_PCT;
    if (splitW) {
      const minPx = 19 * rem();
      const minSheet = 36 * rem();
      if (splitW > minSheet + minPx + 12) maxP = Math.min(MAX_PCT, ((splitW - minSheet - 12) / splitW) * 100);
      minP = Math.min(maxP, Math.max(MIN_PCT * 0.5, (minPx / splitW) * 100));
    }
    return Math.max(minP, Math.min(maxP, Math.round(pct * 10) / 10));
  }

  MC.PiecesPanel = function (el) {
    let sel = null, lastEntry = null, sig = '', expanded = false, overlay = null, splitterBound = false;
    const hidden = () => { const v = localStorage.getItem(HIDE_KEY()); return v === null ? !WIDE.matches : v === '1'; };
    const split = () => el.closest('.score-split');
    let s = null, entryId = null;

    function currentPct() {
      const sp = split(); if (!sp) return 32;
      const w = sp.getBoundingClientRect().width;
      const saved = parseFloat(localStorage.getItem(WIDTH_KEY));
      if (saved >= 20 && saved <= 60) return clampPct(saved, w);
      const panel = sp.querySelector('.piece-panel');
      return (panel && w) ? clampPct((panel.getBoundingClientRect().width / w) * 100, w) : 32;
    }
    function setWidth(pct) {
      const sp = split(); if (!sp || !WIDE.matches) return;
      localStorage.setItem(WIDTH_KEY, String(clampPct(pct, sp.getBoundingClientRect().width)));
      applyWidth();
    }
    function ensureSplitter() {
      const sp = split(); if (!sp) return null;
      let h = sp.querySelector('.piece-splitter');
      if (!h) {
        h = document.createElement('button');
        h.type = 'button'; h.className = 'piece-splitter';
        h.setAttribute('role', 'separator'); h.setAttribute('aria-orientation', 'vertical');
        h.setAttribute('aria-label', 'Resize the reading piece panel');
        h.setAttribute('aria-valuemin', String(MIN_PCT)); h.setAttribute('aria-valuemax', String(MAX_PCT));
        h.tabIndex = 0; h.innerHTML = '<i aria-hidden="true"></i>';
        sp.insertBefore(h, el);
      }
      if (!splitterBound) {
        splitterBound = true;
        h.addEventListener('keydown', (ev) => {
          if (ev.key === 'ArrowLeft') { ev.preventDefault(); setWidth(currentPct() + STEP); }
          if (ev.key === 'ArrowRight') { ev.preventDefault(); setWidth(currentPct() - STEP); }
        });
        let drag = false;
        h.addEventListener('pointerdown', (ev) => { drag = true; h.setPointerCapture(ev.pointerId); ev.preventDefault(); document.body.classList.add('piece-dragging'); });
        h.addEventListener('pointerup', () => { drag = false; document.body.classList.remove('piece-dragging'); });
        h.addEventListener('pointercancel', () => { drag = false; document.body.classList.remove('piece-dragging'); });
        h.addEventListener('pointermove', (ev) => {
          const spEl = split(); if (!drag || !spEl) return;
          const r = spEl.getBoundingClientRect();
          setWidth(((r.right - ev.clientX) / r.width) * 100);
        });
      }
      return h;
    }
    function applyWidth() {
      const sp = split(); if (!sp) return;
      const h = ensureSplitter();
      const fold = hidden() || !WIDE.matches;
      if (h) h.hidden = fold;
      const saved = parseFloat(localStorage.getItem(WIDTH_KEY));
      if (!fold && saved >= 20 && saved <= 60) {
        const pct = clampPct(saved, sp.getBoundingClientRect().width);
        sp.style.setProperty('--piece-col', pct + '%');
        sp.classList.add('piece-sized');
        if (h) { h.setAttribute('aria-valuenow', String(Math.round(pct))); h.setAttribute('aria-valuetext', Math.round(pct) + ' percent of the row'); }
      } else {
        sp.style.removeProperty('--piece-col');
        sp.classList.remove('piece-sized');
        if (h && !fold) {
          const pct = currentPct();
          h.setAttribute('aria-valuenow', String(Math.round(pct)));
          h.setAttribute('aria-valuetext', Math.round(pct) + ' percent of the row');
        }
      }
    }
    function applySize() {
      const v = size() + 'rem';
      el.style.setProperty('--piece-size', v);
      if (overlay) overlay.style.setProperty('--piece-size', v);
    }
    function tabsHtml(tabs, cur) {
      if (tabs.length < 2) return '';
      return `<div class="ptabs" role="group" aria-label="Reading piece for each round">${tabs.map((t) => {
        const locked = !(t.p && t.p.unlocked && t.p.body);
        return `<button type="button" data-piece-round="${t.n}" aria-pressed="${t.n === cur.n}"${locked ? ' class="locked"' : ''}>${locked ? '🔒 ' : ''}${esc(t.label)}${t.itemTitle ? ' · ' + esc(t.itemTitle) : ''}</button>`;
      }).join('')}</div>`;
    }
    function bodyHtml(cur) {
      if (!cur.item) return `<p class="placeholder">No item is set for ${esc(cur.label)}.</p>`;
      if (!cur.p || !cur.p.has_piece) return `<p class="note">No reading piece has been uploaded for <strong>${esc(cur.itemTitle)}</strong> yet. The Site Admin adds it in Setup.</p>`;
      if (!cur.p.unlocked || !cur.p.body) return `<div class="lockbox"><div class="big" aria-hidden="true">🔒</div><strong>${esc(cur.label)} · ${esc(cur.itemTitle)}</strong><span>${esc(lockText(s, cur.n))}</span></div>`;
      return `<div class="piece-text" tabindex="0" aria-label="Reading piece text">${MC.pieceParas(cur.p.body)}</div>`;
    }
    function currentView() {
      const e = (s.entries || []).find((x) => x.id === entryId) || null;
      const rounds = MC.roundsOf(s);
      if (!rounds.some((r) => r.number === sel)) sel = (e && e.round_no) || (rounds[0] || {}).number;
      const tabs = rounds.map((rd) => {
        const item = e && e.round_no === rd.number ? (e.item_id || defItem(s, rd.number)) : defItem(s, rd.number);
        const p = s.pieces.find((x) => x.item_id === item) || null;
        const it = (s.items || []).find((x) => x.id === item);
        return { n: rd.number, label: rd.label, item, itemTitle: it ? it.title : '', p };
      });
      const cur = tabs.find((t) => t.n === sel) || tabs[0];
      const who = e && (e.student_name || ((s.readers || []).find((r) => r.id === e.reader_id) || {}).student_name);
      return { e, tabs, cur, who };
    }
    function ensureOverlay() {
      if (overlay) return overlay;
      overlay = document.createElement('div');
      overlay.id = 'piece-overlay'; overlay.className = 'piece-overlay'; overlay.hidden = true;
      overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'piece-drawer-h');
      document.body.appendChild(overlay);
      overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay) { closeExpand(); return; }
        const b = ev.target.closest('button'); if (!b || !overlay.contains(b)) return;
        onButton(b);
      });
      return overlay;
    }
    function fillOverlay(view) {
      const ov = ensureOverlay();
      applySize();
      const { tabs, cur, who } = view;
      ov.innerHTML = `<div class="piece-drawer" tabindex="-1">
        <div class="piece-dbar">
          <h2 id="piece-drawer-h"><span aria-hidden="true">📜</span> Reading piece</h2>
          ${sizeBtns()}
          <button type="button" class="mini piece-back" data-piece-expand="0">Back to scoring</button>
        </div>
        ${tabsHtml(tabs, cur)}
        <div class="piece-dbody">${bodyHtml(cur)}</div>
        <div class="piece-dfoot">${who ? `<span>Reading along with: ${esc(who)}${cur ? ' · ' + esc(cur.label) : ''}</span>` : '<span></span>'}<span>${esc(NOTE)}</span></div>
      </div>`;
    }
    function openExpand() {
      if (hidden()) return;
      const view = currentView();
      if (!(view.cur && view.cur.p && view.cur.p.unlocked && view.cur.p.body)) return;
      expanded = true;
      fillOverlay(view);
      document.body.classList.add('piece-expanded');
      overlay.hidden = false;
      const btn = el.querySelector('[data-piece-expand="1"]'); if (btn) btn.setAttribute('aria-expanded', 'true');
      const drawer = overlay.querySelector('.piece-drawer'); if (drawer) drawer.focus();
    }
    function closeExpand() {
      const was = expanded;
      expanded = false;
      document.body.classList.remove('piece-expanded');
      if (overlay) overlay.hidden = true;
      const btn = el.querySelector('[data-piece-expand="1"]');
      if (btn) { btn.setAttribute('aria-expanded', 'false'); if (was) btn.focus(); }
    }
    function render(force) {
      const on = s && Array.isArray(s.pieces) && s.me && (s.me.role === 'judge' || s.me.role === 'head_judge') && (s.rounds || []).length;
      if (!on) {
        el.hidden = true; el.innerHTML = ''; closeExpand();
        if (split()) { split().classList.remove('with-piece', 'piece-hidden', 'piece-sized'); split().style.removeProperty('--piece-col'); }
        const h = split() && split().querySelector('.piece-splitter'); if (h) h.hidden = true;
        sig = ''; return;
      }
      const e = (s.entries || []).find((x) => x.id === entryId) || null;
      if ((e && e.id) !== lastEntry) { lastEntry = e && e.id; sel = e ? e.round_no : null; }
      const view = currentView();
      const { tabs, cur } = view;
      const hid = hidden();
      const key = JSON.stringify([hid, WIDE.matches, sel, expanded, tabs.map((t) => [t.n, t.item, t.itemTitle, t.p && [t.p.unlocked, t.p.has_piece, t.p.title, t.p.body]])]);
      el.hidden = false;
      split().classList.add('with-piece'); split().classList.toggle('piece-hidden', hid);
      applySize(); applyWidth();
      if (key === sig && !force) { if (expanded) fillOverlay(view); return; }
      sig = key;
      if (hid) {
        if (expanded) closeExpand();
        el.innerHTML = `<button type="button" class="piece-show" data-piece-toggle aria-expanded="false"><span aria-hidden="true">📜</span> ${WIDE.matches ? '<span class="vt">Reading piece</span>' : 'Show reading piece'}</button>`;
        applyWidth();
        return;
      }
      const hasText = !!(cur && cur.p && cur.p.unlocked && cur.p.body);
      const expandBtn = hasText ? `<button type="button" class="mini go" data-piece-expand="1" aria-expanded="${expanded ? 'true' : 'false'}" aria-controls="piece-overlay">Expand</button>` : '';
      el.innerHTML = `<div class="piece-top"><h3 id="piece-h"><span aria-hidden="true">📜</span> Reading piece</h3>
        ${hasText ? sizeBtns() : ''}
        ${expandBtn}
        <button type="button" class="mini" data-piece-toggle aria-expanded="true">${WIDE.matches ? 'Hide ▶' : 'Hide ▲'}</button></div>
        <div class="ptabs-row">${tabsHtml(tabs, cur)}</div>
        <div class="piece-body" aria-live="polite">${bodyHtml(cur)}</div>
        <p class="privacy">${esc(NOTE)}</p>`;
      applyWidth();
      if (expanded) {
        if (hasText) fillOverlay(view);
        else closeExpand();
      }
    }
    function onButton(b) {
      if (b.hasAttribute('data-piece-toggle')) {
        localStorage.setItem(HIDE_KEY(), hidden() ? '0' : '1'); render(true);
        const again = el.querySelector('[data-piece-toggle]'); if (again) again.focus();
      } else if (b.dataset.pieceRound) {
        sel = +b.dataset.pieceRound; render(true);
        const t = (expanded && overlay ? overlay : el).querySelector(`[data-piece-round="${sel}"]`); if (t) t.focus();
      } else if (b.dataset.pieceSize) {
        const v = Math.max(0.85, Math.min(1.6, Math.round((size() + 0.1 * +b.dataset.pieceSize) * 100) / 100));
        localStorage.setItem(SIZE_KEY, String(v)); applySize();
      } else if (b.hasAttribute('data-piece-expand')) {
        if (b.getAttribute('data-piece-expand') === '0' || (expanded && b.getAttribute('data-piece-expand') === '1')) closeExpand();
        else openExpand();
      }
    }
    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b || !el.contains(b)) return;
      onButton(b);
    });
    document.addEventListener('keydown', (ev) => {
      if (!expanded || !overlay || overlay.hidden) return;
      if (document.querySelector('.modal')) return;
      if (ev.key === 'Escape') { ev.preventDefault(); closeExpand(); return; }
      if (ev.key === 'Tab') {
        const f = Array.from(overlay.querySelectorAll('button, [tabindex]:not([tabindex="-1"])')).filter((x) => !x.disabled && x.offsetParent !== null);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (ev.shiftKey && (document.activeElement === first || document.activeElement === overlay.querySelector('.piece-drawer'))) { ev.preventDefault(); last.focus(); }
        else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
      }
    });
    WIDE.addEventListener('change', () => render(true));
    return { show(state, eid) { s = state; entryId = eid; render(false); } };
  };

  // ----- Setup card -----
  MC.piecesCard = function (s, isAdmin) {
    if (!Array.isArray(s.pieces)) return isAdmin ? `<section class="card setup-card" aria-labelledby="h-pieces"><h2 id="h-pieces">📜 Reading pieces</h2><p class="note">Reading pieces are not switched on yet on the server.</p></section>` : '';
    const rows = s.pieces.map((p) => {
      const where = (p.rounds || []).map((n) => roundLabel(s, n)).join(', ') || 'Not used in any round yet';
      const first = (p.rounds || [])[0];
      const status = !p.has_piece ? '<span class="chip n">Not uploaded</span>'
        : `<span class="chip f">Uploaded</span> <span class="use">${p.word_count} words${p.title ? ' · "' + esc(p.title) + '"' : ''}</span>`;
      const lock = !p.has_piece ? '' : p.unlocked ? ' <span class="chip o">🔓 Unlocked for judges</span>' : ` <span class="chip d">🔒 Locked${first ? ' until judging opens in ' + esc(roundLabel(s, first)) : ''}</span>`;
      const acts = (p.has_piece && p.unlocked && p.body ? `<button type="button" class="mini" data-piece-read="${esc(p.item_id)}">Read</button>` : '') +
        (isAdmin ? `<button type="button" class="mini go" data-piece-upload="${esc(p.item_id)}">${p.has_piece ? 'Replace' : 'Upload .docx'}</button>` +
          (p.has_piece ? `<button type="button" class="mini danger" data-piece-remove="${esc(p.item_id)}">Remove</button>` : '') : '');
      return `<li><div class="li-main"><span class="nm">${esc(p.item_title)}</span> <span class="def">${esc(where)}</span><br>${status}${lock}</div><div class="li-acts">${acts}</div></li>`;
    }).join('');
    return `<section class="card setup-card" aria-labelledby="h-pieces"><h2 id="h-pieces">📜 Reading pieces (judges only)</h2>
      <p class="small">The text each item's readers read, shown to the judges beside their score sheet as a guide. ${isAdmin ? 'Upload the Word (.docx) file for each item; only its text is saved, not the file.' : 'The Site Admin uploads them.'} Nobody can see a piece until the Head Judge opens judging for a reader in a round that reads it. It then stays open for the judges, the Head Judge and the Site Admin. It is never on the public page.</p>
      <ul class="slist">${rows || '<li class="empty">Add the items first (Items card).</li>'}</ul></section>`;
  };

  // ----- Setup card actions -----
  let pendingItem = null, picker = null;
  function filePicker() {
    if (picker) return picker;
    picker = document.createElement('input');
    picker.type = 'file'; picker.accept = '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    picker.hidden = true; picker.id = 'piece-file'; picker.setAttribute('aria-label', 'Word file of the reading piece');
    document.body.appendChild(picker);
    picker.addEventListener('change', async () => {
      const file = picker.files && picker.files[0]; const item = pendingItem; picker.value = '';
      if (!file || !item) return;
      const s = MC.state; const p = (s.pieces || []).find((x) => x.item_id === item); if (!p) return;
      let doc;
      try { doc = await MC.docxToText(file); } catch (e) { MC.toast(e.message, true); return; }
      const first = (p.rounds || [])[0];
      const v = await MC.dialog({ title: (p.has_piece ? 'Replace' : 'Upload') + ' the reading piece for ' + p.item_title,
        html: `<p><strong>${esc(file.name)}</strong> · ${doc.words} words found.</p><p class="small">Only the text is saved. The judges, the Head Judge and you can read it once the Head Judge opens judging${first ? ' in ' + esc(roundLabel(s, first)) : ''}; until then nobody can.${p.has_piece ? ' This replaces the piece already uploaded.' : ''}</p>`,
        fields: [{ name: 'title', label: 'Label (shown only on this Setup card)', value: doc.title, maxlength: 200, autocomplete: 'off' }], ok: p.has_piece ? 'Replace piece' : 'Save piece' });
      if (!v) return;
      try { await api.setReadingPiece(item, v.title, doc.text, file.name); MC.toast('Reading piece saved for ' + p.item_title + ' (' + doc.words + ' words).'); await MC.refresh(); }
      catch (e) { MC.toast(e.message, true); }
    });
    return picker;
  }
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('button'); if (!t || t.disabled) return;
    const s = MC.state; if (!s || !Array.isArray(s.pieces)) return;
    const d = t.dataset;
    if (d.pieceUpload) { pendingItem = d.pieceUpload; filePicker().click(); return; }
    if (d.pieceRemove) {
      const p = s.pieces.find((x) => x.item_id === d.pieceRemove); if (!p) return;
      if (!(await MC.confirmBox('Remove the reading piece for ' + p.item_title + '?', '<p>The judges will no longer see it. You can upload it again at any time.</p>', 'Remove', true))) return;
      return MC.withBusy(t, async () => { await api.removeReadingPiece(p.item_id); MC.toast('Reading piece removed.'); await MC.refresh(); });
    }
    if (d.pieceRead) {
      const p = s.pieces.find((x) => x.item_id === d.pieceRead); if (!p || !p.body) return;
      MC.dialog({ title: p.item_title, cancel: false, ok: 'Close',
        html: `<p class="piece-sub">${esc((p.rounds || []).map((n) => roundLabel(s, n)).join(', '))}</p><div class="piece-text dlg">${MC.pieceParas(p.body)}</div><p class="privacy">${esc(NOTE)}</p>` });
    }
  });
})();
