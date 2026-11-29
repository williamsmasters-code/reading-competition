// Reading pieces (11_reading_pieces.sql): the text the readers read, shown to the judges as a
// guide while they score. The text comes from the database only (never the website files) and
// only once the Head Judge has opened judging in a round that reads it.
//   * MC.PiecesPanel(el): the "Reading piece" panel beside the score sheet (Judge, Head Judge).
//     Laptop: beside the sheet, with a tab per round, text-size buttons and Hide.
//     Phone / tablet: folds above the sheet (closed until tapped).
//   * MC.piecesCard(s, isAdmin): the Setup card. The Site Admin uploads / replaces / removes a
//     Word file per Item; the browser turns it into plain text (docx.js) and only the text is
//     saved. Before a piece unlocks the card shows only its title, word count and status.
(function () {
  'use strict';
  const MC = window.MC;
  const { esc, api } = MC;
  const WIDE = window.matchMedia('(min-width: 1024px)');
  const SIZE_KEY = 'mcrc_piece_size', HIDE_KEY = () => 'mcrc_piece_hidden_' + (WIDE.matches ? 'wide' : 'narrow');
  const NOTE = 'For judges only. Please don\'t copy, photograph or share it.';
  const roundLabel = (s, n) => (MC.roundLabel ? MC.roundLabel(s, n) : 'Round ' + n);
  const defItem = (s, n) => ((s.rounds || []).find((r) => r.number === n) || {}).default_item_id || null;
  MC.pieceParas = (body) => String(body || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
    .map((p) => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
  const lockText = (s, n) => 'Available when the Head Judge opens judging for ' + roundLabel(s, n) + '.';

  MC.PiecesPanel = function (el) {
    let sel = null, lastEntry = null, sig = '';
    const size = () => { const v = parseFloat(localStorage.getItem(SIZE_KEY)); return v >= 0.85 && v <= 1.6 ? v : 1.05; };
    const hidden = () => { const v = localStorage.getItem(HIDE_KEY()); return v === null ? !WIDE.matches : v === '1'; };
    const split = () => el.closest('.score-split');
    let s = null, entryId = null;
    function render(force) {
      const on = s && Array.isArray(s.pieces) && s.me && (s.me.role === 'judge' || s.me.role === 'head_judge') && (s.rounds || []).length;
      if (!on) { el.hidden = true; el.innerHTML = ''; if (split()) split().classList.remove('with-piece', 'piece-hidden'); sig = ''; return; }
      const e = (s.entries || []).find((x) => x.id === entryId) || null;
      if ((e && e.id) !== lastEntry) { lastEntry = e && e.id; sel = e ? e.round_no : null; }
      const rounds = MC.roundsOf(s);
      if (!rounds.some((r) => r.number === sel)) sel = (rounds[0] || {}).number;
      const tabs = rounds.map((rd) => {
        const item = e && e.round_no === rd.number ? (e.item_id || defItem(s, rd.number)) : defItem(s, rd.number);
        const p = s.pieces.find((x) => x.item_id === item) || null;
        const it = (s.items || []).find((x) => x.id === item);
        return { n: rd.number, label: rd.label, item, itemTitle: it ? it.title : '', p };
      });
      const cur = tabs.find((t) => t.n === sel) || tabs[0];
      const hid = hidden();
      const key = JSON.stringify([hid, WIDE.matches, sel, tabs.map((t) => [t.n, t.item, t.itemTitle, t.p && [t.p.unlocked, t.p.has_piece, t.p.title, t.p.body]])]);
      el.hidden = false;
      split().classList.add('with-piece'); split().classList.toggle('piece-hidden', hid);
      el.style.setProperty('--piece-size', size() + 'rem');
      if (key === sig && !force) return;
      sig = key;
      if (hid) {
        el.innerHTML = `<button type="button" class="piece-show" data-piece-toggle aria-expanded="false"><span aria-hidden="true">📜</span> ${WIDE.matches ? '<span class="vt">Reading piece</span>' : 'Show reading piece'}</button>`;
        return;
      }
      let body;
      if (!cur.item) body = `<p class="placeholder">No item is set for ${esc(cur.label)}.</p>`;
      else if (!cur.p || !cur.p.has_piece) body = `<p class="note">No reading piece has been uploaded for <strong>${esc(cur.itemTitle)}</strong> yet. The Site Admin adds it in Setup.</p>`;
      else if (!cur.p.unlocked || !cur.p.body) body = `<div class="lockbox"><div class="big" aria-hidden="true">🔒</div><strong>${esc(cur.label)} · ${esc(cur.itemTitle)}</strong><span>${esc(lockText(s, cur.n))}</span></div>`;
      else body = `<div class="piece-head"><div><p class="piece-title">${esc(cur.p.title || cur.itemTitle)}</p><p class="piece-sub">${esc(cur.label)} · ${esc(cur.itemTitle)}</p></div>
          <span class="sizebtns" role="group" aria-label="Text size"><button type="button" class="mini" data-piece-size="-1" aria-label="Smaller text">A−</button><button type="button" class="mini" data-piece-size="1" aria-label="Bigger text">A+</button></span></div>
        <div class="piece-text" tabindex="0" aria-label="Reading piece text">${MC.pieceParas(cur.p.body)}</div>`;
      el.innerHTML = `<div class="piece-top"><h3 id="piece-h"><span aria-hidden="true">📜</span> Reading piece</h3><button type="button" class="mini" data-piece-toggle aria-expanded="true">${WIDE.matches ? 'Hide ▶' : 'Hide ▲'}</button></div>
        ${tabs.length > 1 ? `<div class="ptabs" role="group" aria-label="Reading piece for each round">${tabs.map((t) => {
          const locked = !(t.p && t.p.unlocked && t.p.body);
          return `<button type="button" data-piece-round="${t.n}" aria-pressed="${t.n === cur.n}"${locked ? ' class="locked"' : ''}>${locked ? '🔒 ' : ''}${esc(t.label)}${t.itemTitle ? ' · ' + esc(t.itemTitle) : ''}</button>`;
        }).join('')}</div>` : ''}
        <div class="piece-body" aria-live="polite">${body}</div>
        <p class="privacy">${esc(NOTE)}</p>`;
    }
    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b || !el.contains(b)) return;
      if (b.hasAttribute('data-piece-toggle')) {
        localStorage.setItem(HIDE_KEY(), hidden() ? '0' : '1'); render(true);
        const again = el.querySelector('[data-piece-toggle]'); if (again) again.focus();
      } else if (b.dataset.pieceRound) { sel = +b.dataset.pieceRound; render(true); const t = el.querySelector(`[data-piece-round="${sel}"]`); if (t) t.focus(); }
      else if (b.dataset.pieceSize) {
        const v = Math.max(0.85, Math.min(1.6, Math.round((size() + 0.1 * +b.dataset.pieceSize) * 100) / 100));
        localStorage.setItem(SIZE_KEY, String(v)); el.style.setProperty('--piece-size', v + 'rem');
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
        fields: [{ name: 'title', label: 'Title (shown to the judges)', value: doc.title, maxlength: 200, autocomplete: 'off' }], ok: p.has_piece ? 'Replace piece' : 'Save piece' });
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
      MC.dialog({ title: (p.title || p.item_title), cancel: false, ok: 'Close',
        html: `<p class="piece-sub">${esc(p.item_title)} · ${esc((p.rounds || []).map((n) => roundLabel(s, n)).join(', '))}</p><div class="piece-text dlg">${MC.pieceParas(p.body)}</div><p class="privacy">${esc(NOTE)}</p>` });
    }
  });
})();
