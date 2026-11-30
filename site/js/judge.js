// Judge console: my readers (locked until opened), my score sheet, my turned-in sheets.
(function () {
  'use strict';
  const MC = window.MC;
  const { $, esc } = MC;
  let sheet = null, piece = null, current = null, show = null, lastOpen;
  // One row per entry (a reader in one round), grouped by round; the round's Item shows on the row.
  function rowFor(s, r, i) {
    const sh = MC.sheetOf(s, r.id, s.me.id); const t = MC.sheetTotal(s, r.id, s.me.id);
    const who = (extra) => `<div class="rinfo"><span class="ord" aria-hidden="true">${i + 1}</span><div class="rwho"><strong>${esc(r.student_name)}</strong>${extra}<span class="small">${esc(r.school)} · ${esc(r.round)} · ${esc(r.item || 'No item')}</span></div></div>`;
    if (sh && sh.status === 'turned_in') return `<article class="rrow">${who('')}<div class="acts"><span class="op t">Turned in · ${t.total}</span><button type="button" class="btn ghost" data-pick="${esc(r.id)}">View scores</button></div></article>`;
    if (r.judging_status === 'not_opened') return `<article class="rrow lock">${who(' <span class="locktag">🔒 Locked</span>')}<div class="acts"><span class="op w">Not opened yet</span><button type="button" class="btn ghost" disabled>Can't score yet</button></div></article>`;
    // closed and not turned in: read-only now (12_closed_round_guard.sql); the judge can still look at it
    if (r.judging_status === 'closed') return `<article class="rrow">${who('')}<div class="acts"><span class="op c">Closed${sh || t.scored ? ' · not turned in · ' + t.scored + '/' + s.criteria.length : ''}</span><button type="button" class="btn ghost" data-pick="${esc(r.id)}">View</button></div></article>`;
    const isOpen = r.judging_status === 'open';
    const label = sh || t.scored ? 'Continue scoring' : 'Score now';
    return `<article class="rrow${isOpen ? ' now' : ''}">${who(isOpen ? ' <span class="nowtag">Now reading</span>' : '')}<div class="acts">${sh || t.scored ? `<span class="op d">My draft saved · ${t.scored}/${s.criteria.length}</span>` : '<span class="op o">Open now</span>'}<button type="button" class="btn${isOpen ? '' : ' ghost'}" data-pick="${esc(r.id)}">${label}</button></div></article>`;
  }
  const grouped = (s, list) => MC.roundsOf(s).map((rd) => {
    const es = list.filter((e) => e.round_no === rd.number); if (!es.length) return '';
    return `<h3 class="round-h">${esc(rd.label)}</h3>` + es.map((e) => rowFor(s, e, rd.entries.indexOf(e))).join('');
  }).join('');
  function render(s, first) {
    const onPanel = s.panel.some((p) => p.judge_id === s.me.id);
    $('#readers-list').innerHTML = (!onPanel ? '<div class="warn">You are not on the judging panel right now, so you cannot score. The Site Admin manages the panel.</div>' : '') +
      (s.entries.length ? grouped(s, s.entries) : '<p class="placeholder">No readers yet.</p>');
    const done = s.entries.filter((r) => { const sh = MC.sheetOf(s, r.id, s.me.id); return sh && sh.status === 'turned_in'; });
    $('#turned-list').innerHTML = done.length ? grouped(s, done) : '<p class="placeholder">Nothing turned in yet.</p>';
    if (!sheet) sheet = MC.ScoreSheet($('#sheet'));
    // Follow the Head Judge: when a new reader is opened, the score sheet switches to them
    // (any unsaved draft on the previous reader is saved first by ScoreSheet.show).
    const open = s.entries.find((r) => r.judging_status === 'open'); const openId = open ? open.id : null;
    if (first) current = openId;
    else if (openId && openId !== lastOpen) { current = openId; MC.toast('Judging is now open for ' + open.student_name + ' (' + open.round + ').'); }
    lastOpen = openId;
    if (current && !s.entries.some((r) => r.id === current)) current = null;
    sheet.show(s, current);
    if (!piece && MC.PiecesPanel) piece = MC.PiecesPanel($('#piece'));
    if (piece) piece.show(s, current);
    if (first) { show = MC.tabs($(".tabs")); }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick]'); if (!b) return;
    current = b.dataset.pick; sheet.show(MC.state, current); if (piece) piece.show(MC.state, current); show('score'); window.scrollTo(0, 0);
  });
  MC.startConsole({ roles: ['judge'], onState: render });
})();
