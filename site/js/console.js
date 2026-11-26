// Shared console shell for admin.html, head.html and judge.html:
// role guard, top bar, live status, loading + re-rendering on every live change.
(function () {
  'use strict';
  const MC = window.MC;
  const { $, esc, api, fmtDate, fmtTime, homeFor, roleLabel, panelLabel } = MC;

  MC.startConsole = async function (o) { // {roles:[...], title, onState(state, first)}
    let me = null;
    try { me = await api.me(); } catch (e) { console.warn(e); }
    if (!me || !me.role || !me.active) { location.replace('login.html'); return; }
    if (!o.roles.includes(me.role)) { location.replace(homeFor(me.role)); return; }
    // Username-only accounts (hidden <username>@mcrc.local email) have no email to change here;
    // the Site Admin can add one for them under Users & roles.
    const noEmail = MC.isHiddenEmail(me.email);
    $('#who').innerHTML = 'Signed in as <strong>' + esc(me.full_name || me.username || MC.realEmail(me.email)) + '</strong> · ' + (noEmail ? '' : '<button type="button" class="linkish" id="embtn">Change email</button> · ') + '<button type="button" class="linkish" id="pwbtn">Change password</button> · <button type="button" class="linkish" id="logout">Log out</button>';
    $('#logout').onclick = async () => { await api.signOut(); location.href = 'index.html'; };
    if (!noEmail) $('#embtn').onclick = async () => {
      const v = await MC.dialog({ title: 'Change my login email', html: '<p class="small">Now: <strong>' + esc(me.email) + '</strong></p>' + (api.demo ? '' : '<p class="small">We will email a confirmation link. Your login email changes only after you click it (Supabase may also ask you to confirm from your current address).</p>'),
        fields: [{ name: 'email', label: 'New email', type: 'email', required: true, autocomplete: 'email' }], ok: 'Change email' });
      if (!v) return;
      try {
        const r = await api.changeEmail(v.email);
        if (r && r.pending) MC.toast('Check ' + v.email.trim() + ' for a confirmation link. Until you click it, keep signing in with ' + me.email + '.');
        else { MC.toast('Login email changed to ' + v.email.trim().toLowerCase() + '.'); me.email = v.email.trim().toLowerCase(); }
        MC.refresh();
      } catch (e) { MC.toast(e.message, true); }
    };
    $('#pwbtn').onclick = async () => {
      const v = await MC.dialog({ title: 'Change my password', fields: [{ name: 'pw', label: 'New password (at least 8 characters)', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' }], ok: 'Save password' });
      if (!v) return;
      try { await api.changePassword(v.pw); MC.toast('Password changed.'); } catch (e) { MC.toast(e.message, true); }
    };
    let state = null, busy = false, again = false, live = false;
    const status = (s) => {
      const ev = s.event, fin = s.final;
      const open = s.entries.find((r) => r.judging_status === 'open');
      $('#statusline').innerHTML = '<strong>Competition day:</strong> ' + esc(fmtDate(ev.event_date)) + (ev.start_time ? ' · Starts ' + esc(fmtTime(ev.start_time)) : '') +
        (fin.status === 'published' ? ' · <span class="chip f">Results posted</span>' : open ? ' · <span class="live">Judging open: ' + esc(open.student_name) + ' · ' + esc(open.round) + '</span>' : ' · <span class="live off">No reader open</span>') +
        ' · <span class="small" id="liveflag">' + (live ? '● Live updates on' : '○ Connecting…') + '</span>';
    };
    const refresh = async (first) => {
      if (busy) { again = true; return; }
      busy = true;
      try {
        const s = await api.loadAll();
        if (!s) { location.replace('login.html'); return; }
        state = s; MC.state = s; status(s);
        // keep keyboard focus on the same control when a live update redraws the page
        const ae = document.activeElement; let sel = null;
        if (ae && ae !== document.body && ae.tagName === 'BUTTON') { const k = Object.keys(ae.dataset)[0]; if (k) sel = `button[data-${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}="${CSS.escape(ae.dataset[k])}"]`; }
        o.onState(s, first);
        if (sel && !document.contains(ae)) { const n = Array.from(document.querySelectorAll(sel)).find((x) => x.offsetParent !== null && !x.disabled) || Array.from(document.querySelectorAll(sel)).find((x) => x.offsetParent !== null); if (n) n.focus(); }
      } catch (e) { console.warn(e); MC.toast(e.message, true); }
      finally { busy = false; if (again) { again = false; refresh(false); } }
    };
    MC.refresh = () => refresh(false);
    await refresh(true);
    if (MC.flushAllPending && state && (me.role === 'judge' || me.role === 'head_judge')) MC.flushAllPending(state).then(() => refresh(false)).catch(() => {});
    api.subscribe(() => refresh(false), (ok) => { live = ok; const f = $('#liveflag'); if (f) f.textContent = ok ? '● Live updates on' : '○ Reconnecting…'; });
  };

  // helpers used by several consoles
  MC.panelRows = (s) => s.panel.slice().sort((a, b) => a.seat - b.seat).map((p) => {
    const pr = s.profiles.find((x) => x.id === p.judge_id) || {};
    return { judge_id: p.judge_id, seat: p.seat, label: panelLabel(p), name: pr.full_name || '(name hidden)', profile: pr };
  });
  // Score sheets belong to an entry (one reader in one round): see api.js addEntries().
  MC.sheetOf = (s, entryId, judgeId) => s.sheets.find((x) => x.entry_id === entryId && x.judge_id === judgeId) || null;
  MC.sheetTotal = (s, entryId, judgeId) => {
    const crit = new Set(s.criteria.map((c) => c.id)); let t = 0, n = 0;
    s.scores.forEach((x) => { if (x.entry_id === entryId && x.judge_id === judgeId && crit.has(x.criterion_id) && x.score != null) { t += x.score; n++; } });
    return { total: t, scored: n };
  };
  // A reader's total in one round (all panel judges) and over all rounds (= the ranking Total).
  MC.entryTotal = (s, entryId) => s.panel.reduce((a, p) => a + MC.sheetTotal(s, entryId, p.judge_id).total, 0);
  MC.roundsOf = (s) => (s.rounds || []).map((r) => ({ number: r.number, label: (String(r.name || '').trim()) || 'Round ' + r.number, entries: s.entries.filter((e) => e.round_no === r.number) }));
  MC.entryName = (e) => e.student_name + ' · ' + e.round;
  MC.statusChip = (st) => st === 'open' ? '<span class="op o">Open</span>' : st === 'closed' ? '<span class="op c">Closed</span>' : '<span class="op w">Not opened</span>';
  MC.withBusy = async (btn, fn) => {
    if (btn) btn.disabled = true;
    try { return await fn(); } catch (e) { MC.toast(e.message, true); return undefined; } finally { if (btn) btn.disabled = false; }
  };
  // shared "All judges' scores" tables (Head Judge + Site Admin): one table per round with each
  // judge's sheet total and the round total, then the overall totals (all rounds, all judges).
  MC.scoresTable = function (s) {
    const P = MC.panelRows(s);
    const rk = MC.ranking(s.readers, s.panel, s.scores, s.criteria);
    const R = MC.roundsOf(s);
    const perRound = R.map((rd) => {
      const rows = rd.entries.map((e) => {
        const cells = P.map((p) => {
          const sh = MC.sheetOf(s, e.id, p.judge_id); const t = MC.sheetTotal(s, e.id, p.judge_id);
          if (!t.scored && !sh) return '<td class="pend">—</td>';
          const chip = sh && sh.status === 'turned_in' ? '<span class="chip f">Turned in</span>' : '<span class="chip d">Draft' + (t.scored < s.criteria.length ? ' ' + t.scored + '/' + s.criteria.length : '') + '</span>';
          return `<td><button type="button" class="cellbtn" data-detail="${esc(e.id)}|${esc(p.judge_id)}" aria-label="${esc(p.label)} scores for ${esc(e.student_name)}, ${esc(e.round)}: ${t.total}">${t.total}</button><br>${chip}</td>`;
        }).join('');
        const any = s.scores.some((x) => x.entry_id === e.id);
        return `<tr><td><strong>${esc(e.student_name)}</strong><br><span class="small">${esc(e.school)} · ${esc(e.item || 'No item')}</span></td><td>${MC.statusChip(e.judging_status)}</td>${cells}<td class="tot">${any ? MC.entryTotal(s, e.id) : '—'}</td></tr>`;
      }).join('');
      return `<h3 class="round-h">${esc(rd.label)}</h3><div class="scroll"><table class="t scores"><caption class="sr">${esc(rd.label)}: every judge's total for every reader</caption><thead><tr><th scope="col">Reader</th><th scope="col">Judging</th>${P.map((p) => `<th scope="col">${esc(p.label)}<br><span style="font-weight:600">${esc(p.name)}</span></th>`).join('')}<th scope="col" class="tot">${esc(rd.label)} total</th></tr></thead><tbody>${rows || `<tr><td colspan="${P.length + 3}">No readers in this round.</td></tr>`}</tbody></table></div>`;
    }).join('');
    const overall = rk.filter((x) => s.entries.some((e) => e.reader_id === x.reader.id)).map((x) => {
      const cells = R.map((rd) => { const e = rd.entries.find((y) => y.reader_id === x.reader.id); return `<td>${e ? (s.scores.some((y) => y.entry_id === e.id) ? MC.entryTotal(s, e.id) : '—') : '<span class="small">Not in this round</span>'}</td>`; }).join('');
      return `<tr><td><strong>${esc(x.reader.student_name)}</strong><br><span class="small">${esc(x.reader.school)}</span></td>${cells}<td class="tot">${s.scores.some((y) => y.reader_id === x.reader.id) ? x.total : '—'}</td></tr>`;
    }).join('');
    return perRound + `<h3 class="round-h">Overall (all rounds added up)</h3><div class="scroll"><table class="t scores overall"><caption class="sr">Each reader's round totals and overall Total</caption><thead><tr><th scope="col">Reader</th>${R.map((rd) => `<th scope="col">${esc(rd.label)}</th>`).join('')}<th scope="col" class="tot">Total</th></tr></thead><tbody>${overall || `<tr><td colspan="${R.length + 2}">No readers yet.</td></tr>`}</tbody></table></div>`;
  };
  // detail modal: one judge's criteria scores + comments for one reader in one round
  MC.showDetail = function (s, entryId, judgeId) {
    const e = s.entries.find((x) => x.id === entryId); const p = MC.panelRows(s).find((x) => x.judge_id === judgeId) || { label: 'Judge', name: '' };
    const t = MC.sheetTotal(s, entryId, judgeId); const sh = MC.sheetOf(s, entryId, judgeId);
    const rows = s.criteria.map((c, i) => { const sc = s.scores.find((x) => x.entry_id === entryId && x.judge_id === judgeId && x.criterion_id === c.id) || {};
      return `<tr><td>${i + 1}</td><td>${esc(c.text)}</td><td class="tot">${sc.score == null ? '—' : sc.score}</td><td>${esc(sc.comment || '')}</td></tr>`; }).join('');
    MC.dialog({ title: (e ? e.student_name + ' · ' + e.round : 'Reader') + ' · ' + p.label, cancel: false, ok: 'Close',
      html: `<p class="small">${esc(p.name)} · ${e ? esc(e.item || 'No item') + ' · ' : ''}${sh && sh.status === 'turned_in' ? 'Turned in' : 'Draft'} · Total <strong>${t.total}</strong></p><div class="scroll"><table class="t"><thead><tr><th>#</th><th>Item</th><th>Score</th><th>Comments</th></tr></thead><tbody>${rows}</tbody></table></div>` });
  };
  MC.roleLabel = roleLabel;
})();
