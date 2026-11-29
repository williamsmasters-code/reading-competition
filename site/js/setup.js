// Competition setup (Setup tab) shared by the Head Judge and Site Admin consoles:
// Items (readings), Rounds (how many, optional names, a default Item each), Districts,
// and the running order per round with each reader's rounds, Item per round and District
// ("Edit details"). The database rules are in supabase/08_setup.sql and 10_multi_round.sql.
// An "entry" (s.entries) is one reader in one round; scores and sheets belong to an entry.
(function () {
  'use strict';
  const MC = window.MC;
  const { $, esc, api } = MC;
  const S = () => MC.state;
  const roundLabel = (s, n) => { const r = (s.rounds || []).find((x) => x.number === n); return (r && String(r.name || '').trim()) || 'Round ' + n; };
  const itemTitle = (s, id) => { const i = (s.items || []).find((x) => x.id === id); return i ? i.title : ''; };
  const effItem = (s, e) => e.item_id || ((s.rounds || []).find((x) => x.number === e.round_no) || {}).default_item_id || null;
  const turnedIn = (s, eid) => s.sheets.filter((x) => x.entry_id === eid && x.status === 'turned_in').length;
  const hasScores = (s, eid) => s.scores.some((x) => x.entry_id === eid) || s.sheets.some((x) => x.entry_id === eid);
  const entriesOf = (s, rid) => (s.entries || []).filter((e) => e.reader_id === rid);
  const readersUsing = (s, pred) => new Set((s.entries || []).filter(pred).map((e) => e.reader_id)).size;
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  MC.roundLabel = roundLabel;

  const run = (btn, fn, msg) => MC.withBusy(btn, async () => { await fn(); if (msg) MC.toast(msg); await MC.refresh(); });

  // ----- running order rows (one per entry, within its round) with reorder + Edit details -----
  MC.orderControls = function (s, e, i) {
    const n = s.entries.filter((x) => x.round_no === e.round_no).length;
    const who = esc(e.student_name) + ' in ' + esc(e.round);
    return `<span class="movebtns" role="group" aria-label="Move ${who}">
      <button type="button" class="mini mv" data-mvup="${esc(e.id)}" aria-label="Move ${who} up (now ${i + 1} of ${n})" ${i === 0 ? 'disabled' : ''}>↑</button><button type="button" class="mini mv" data-mvdown="${esc(e.id)}" aria-label="Move ${who} down (now ${i + 1} of ${n})" ${i === n - 1 ? 'disabled' : ''}>↓</button></span>
      <button type="button" class="mini" data-rdetails="${esc(e.reader_id)}">Edit details</button>`;
  };
  // A reader's rounds + item per round as chips (struck-through = not in that round), then district.
  MC.readerRoundChips = (s, r) => `<span class="rsum">${(s.rounds || []).map((rd) => {
    const e = (s.entries || []).find((x) => x.reader_id === r.id && x.round_no === rd.number);
    return e ? `<span class="chip r">${esc(roundLabel(s, rd.number))}: ${esc(e.item || 'No item')}${e.own_item ? ' (own)' : ''}</span>` : `<span class="chip r no">${esc(roundLabel(s, rd.number))}</span>`;
  }).join('')}</span>`;
  MC.readerDetailsLine = (s, r) => MC.readerRoundChips(s, r) + ` <span class="use">${esc(r.district || 'No district')}</span>`;
  MC.entryDetailsLine = (s, e) => `${esc(e.item || 'No item')}${e.own_item ? ' <span class="chip d">Own item</span>' : ''} · ${esc(e.district || 'No district')}`;

  function itemsCard(s) {
    const rows = s.items.map((it) => {
      const used = readersUsing(s, (e) => effItem(s, e) === it.id);
      const own = readersUsing(s, (e) => e.item_id === it.id);
      const defs = s.rounds.filter((r) => r.default_item_id === it.id).map((r) => roundLabel(s, r.number));
      const why = defs.length ? 'It is the default for ' + defs.join(', ') + '.' : own ? 'It is set for ' + plural(own, 'reader') + '.' : '';
      return `<li><div class="li-main"><span class="nm">${esc(it.title)}</span>${defs.map((d) => ` <span class="def">Default: ${esc(d)}</span>`).join('')}<br><span class="use">${used ? 'Used by ' + plural(used, 'reader') : 'Not used yet'}</span></div>
        <div class="li-acts"><button type="button" class="mini" data-irename="${esc(it.id)}">Rename</button><button type="button" class="mini danger" data-iremove="${esc(it.id)}" ${why ? 'disabled aria-disabled="true" title="' + esc(why) + '"' : ''}>Remove</button></div></li>`;
    }).join('');
    return `<section class="card setup-card" aria-labelledby="h-items"><h2 id="h-items">📚 Items (readings)</h2>
      <p class="small">What the readers read. Each round has a default item (pick it under Rounds). To give one reader a different item, use <strong>Edit details</strong> on that reader. Renaming an item updates every reader who uses it.</p>
      <ul class="slist">${rows || '<li class="empty">No items yet. Add the first one below.</li>'}</ul>
      <form class="addrow2" data-sform="add_item"><label class="sr" for="new-item">New item</label><input id="new-item" name="v" maxlength="200" placeholder="New item, e.g. a poem title" required autocomplete="off"><button class="btn" type="submit">+ Add</button></form></section>`;
  }
  function roundsCard(s) {
    const n = s.rounds.length;
    // The last round can be removed unless someone has scored in it or judging is open in it.
    const lastEs = s.entries.filter((e) => e.round_no === n);
    const lastBusy = lastEs.some((e) => hasScores(s, e.id)) ? 'scores' : lastEs.some((e) => e.judging_status === 'open') ? 'open' : '';
    const opts = (sel) => `<option value="">No item</option>` + s.items.map((it) => `<option value="${esc(it.id)}"${it.id === sel ? ' selected' : ''}>${esc(it.title)}</option>`).join('');
    const rows = s.rounds.map((r) => {
      const cnt = s.entries.filter((x) => x.round_no === r.number).length;
      return `<li class="round-row"><div class="li-main"><span class="nm">Round ${r.number}</span><br><span class="use">${plural(cnt, 'reader')}</span></div>
        <div class="round-fields">
          <label>Name (optional)<input data-rname="${r.number}" maxlength="40" value="${esc(r.name || '')}" placeholder="Round ${r.number}" autocomplete="off"></label>
          <label>Default item<select data-rdefault="${r.number}">${opts(r.default_item_id)}</select></label>
        </div></li>`;
    }).join('');
    return `<section class="card setup-card" aria-labelledby="h-rounds"><h2 id="h-rounds">🔢 Rounds</h2>
      <p class="small">How many rounds the competition has. Every reader reads in every round unless you take them out with <strong>Edit details</strong>; a new round adds every reader to it. A name is optional; without one it shows as "Round 1", "Round 2"… on the score sheet and in the export (cell J3).</p>
      <div class="stepper" role="group" aria-label="Number of rounds"><button type="button" class="stepbtn" data-rcount="${n - 1}" aria-label="Fewer rounds" ${n <= 1 || lastBusy ? 'disabled' : ''}>−</button><span class="n" aria-live="polite">${n}</span><button type="button" class="stepbtn" data-rcount="${n + 1}" aria-label="More rounds" ${n >= 20 ? 'disabled' : ''}>+</button><span class="small">${n === 1 ? 'round' : 'rounds'}</span></div>
      ${n > 1 && lastBusy ? `<p class="note">${esc(roundLabel(s, n))} can't be removed because ${lastBusy === 'scores' ? 'it already has scores' : 'judging is open in it'}.</p>` : ''}
      <ul class="slist">${rows}</ul></section>`;
  }
  function districtsCard(s) {
    const rows = s.districts.map((d) => {
      const used = s.readers.filter((r) => r.district_id === d.id).length;
      return `<li><div class="li-main"><span class="nm">${esc(d.name)}</span><br><span class="use">${used ? 'Used by ' + plural(used, 'reader') : 'Not used yet'}</span></div>
        <div class="li-acts"><button type="button" class="mini" data-drename="${esc(d.id)}">Rename</button><button type="button" class="mini danger" data-dremove="${esc(d.id)}" ${used ? 'disabled aria-disabled="true" title="' + esc(d.name) + ' has readers"' : ''}>Remove</button></div></li>`;
    }).join('');
    return `<section class="card setup-card" aria-labelledby="h-districts"><h2 id="h-districts">🗺️ Districts</h2>
      <p class="small">Add, rename or remove districts. A district can't be removed while readers are in it.</p>
      <ul class="slist">${rows || '<li class="empty">No districts yet.</li>'}</ul>
      <form class="addrow2" data-sform="add_district"><label class="sr" for="new-district">New district</label><input id="new-district" name="v" maxlength="40" placeholder="New district" required autocomplete="off"><button class="btn" type="submit">+ Add</button></form>
      <p class="small">${plural(s.districts.length, 'district')}</p></section>`;
  }
  function orderCard(s, isAdmin) {
    const readers = s.readers.map((r) => `<li class="orow"><div class="li-main"><strong>${esc(r.student_name)}</strong> <span class="use">${esc(r.school || '')}</span><br>${MC.readerDetailsLine(s, r)}</div><div class="li-acts"><button type="button" class="mini" data-rdetails="${esc(r.id)}">Edit details</button></div></li>`).join('');
    const rounds = MC.roundsOf(s).map((rd) => `<h3 class="round-h">${esc(rd.label)} running order</h3><ol class="slist olist">${rd.entries.map((e, i) => `<li class="orow"><span class="ord" aria-hidden="true">${i + 1}</span><div class="li-main"><strong>${esc(e.student_name)}</strong> ${MC.statusChip(e.judging_status)}<br><span class="use">${MC.entryDetailsLine(s, e)}</span></div><div class="li-acts">${MC.orderControls(s, e, i)}</div></li>`).join('') || '<li class="empty">No readers in this round.</li>'}</ol>`).join('');
    return `<section class="card" aria-labelledby="h-sorder"><h2 id="h-sorder">Readers, rounds &amp; running order</h2>
      <p class="small">Each reader shows the rounds they are in and what they read in each. Tap <strong>Edit details</strong> to change their rounds, district or items. ${isAdmin ? 'Add or remove readers on the Readers tab.' : 'Only the Site Admin adds or removes readers.'}</p>
      <ul class="slist olist rdlist">${readers || '<li class="empty">No readers yet.</li>'}</ul>
      <p class="small" style="margin-top:.8rem">Each round has its own running order. All of ${esc(roundLabel(s, 1))} goes before ${esc(roundLabel(s, 2))}, and so on. Use ↑ ↓ to change the order within a round.</p>
      ${rounds}</section>`;
  }

  MC.renderSetup = function (s, root, isAdmin) {
    const keep = document.activeElement && root.contains(document.activeElement) ? document.activeElement : null;
    const keepSel = keep && (keep.id || (keep.dataset.rname && 'rname' + keep.dataset.rname));
    const vals = {}; root.querySelectorAll('.addrow2 input').forEach((x) => { vals[x.id] = x.value; });
    const editing = keep && keep.dataset.rname ? { n: keep.dataset.rname, v: keep.value } : null;
    root.innerHTML = `<section class="card" aria-labelledby="h-setup"><h2 id="h-setup">Competition setup</h2>
      <p class="small">These lists fill in the score sheet header (Item, Round, District) and the Excel export. The Head Judge and the Site Admin can both change them at any time, even during the competition. Nothing here resets the competition or changes any scores. Ranking stays one overall ranking.</p></section>
      <div class="grid3">${itemsCard(s)}${roundsCard(s)}${districtsCard(s)}</div>${MC.piecesCard ? MC.piecesCard(s, isAdmin) : ''}${orderCard(s, isAdmin)}`;
    root.querySelectorAll('.addrow2 input').forEach((x) => { if (vals[x.id]) x.value = vals[x.id]; });
    if (editing) { const el = root.querySelector(`[data-rname="${editing.n}"]`); if (el) { el.value = editing.v; el.focus(); } }
    else if (keepSel) { const el = root.querySelector('#' + keepSel); if (el) el.focus(); }
  };

  // ----- Edit details dialog: the rounds a reader is in, the Item in each round, and District -----
  MC.editReaderDetails = async function (s, rid, btn) {
    const r = s.readers.find((x) => x.id === rid); if (!r) return;
    const mine = entriesOf(s, rid);
    const lines = s.rounds.map((rd) => {
      const e = mine.find((x) => x.round_no === rd.number); const on = !!e;
      const def = itemTitle(s, rd.default_item_id) || 'no item';
      const opts = `<option value="">Use the round's default (${esc(def)})</option>` + s.items.map((it) => `<option value="${esc(it.id)}"${e && e.item_id === it.id ? ' selected' : ''}>${esc(it.title)}</option>`).join('');
      const scored = e && hasScores(s, e.id);
      return `<div class="rline${on ? '' : ' off'}" data-rline="${rd.number}"><label class="chk"><input type="checkbox" name="rr_${rd.number}" ${on ? 'checked' : ''}> ${esc(roundLabel(s, rd.number))}</label><span class="st">${e ? MC.statusChip(e.judging_status) : '<span class="op w">Not in this round</span>'}${scored ? ' <span class="chip d">Has scores</span>' : ''}</span><select name="ri_${rd.number}" aria-label="Item for ${esc(roundLabel(s, rd.number))}" ${on ? '' : 'disabled'}>${opts}</select></div>`;
    }).join('');
    let form = null; const picked = () => s.rounds.filter((rd) => form.elements.namedItem('rr_' + rd.number).checked).map((rd) => ({ round_no: rd.number, item_id: form.elements.namedItem('ri_' + rd.number).value || null }));
    const v = await MC.dialog({
      title: 'Edit details: ' + r.student_name, ok: 'Save details',
      html: `<p class="small">Tick each round ${esc(r.student_name)} reads in, and pick what they read in it. Scores stay with the reader; nothing is reset.</p><p style="font-weight:900;margin-top:.6rem">Rounds &amp; items</p><div class="rlines">${lines}</div>`,
      fields: [
        { name: 'district', label: 'District', type: 'select', value: r.district_id || '', options: [{ value: '', label: 'No district' }].concat(s.districts.map((d) => ({ value: d.id, label: d.name }))) }
      ],
      onOpen: (f) => {
        form = f;
        f.querySelectorAll('.rline input[type=checkbox]').forEach((cb) => cb.addEventListener('change', () => {
          const line = cb.closest('.rline'); line.classList.toggle('off', !cb.checked); line.querySelector('select').disabled = !cb.checked;
        }));
      },
      validate: () => picked().length ? null : 'Tick at least one round for ' + r.student_name + '.'
    });
    if (!v) return;
    const rounds = picked(); const district = v.district || null;
    const keep = new Set(rounds.map((x) => x.round_no));
    const dropped = mine.filter((e) => !keep.has(e.round_no) && hasScores(s, e.id));
    const itemChanged = mine.filter((e) => { const x = rounds.find((y) => y.round_no === e.round_no); return x && turnedIn(s, e.id) && (x.item_id || null) !== (e.item_id || null) && effItem(s, Object.assign({}, e, { item_id: x.item_id })) !== effItem(s, e); });
    let clear = false;
    if (dropped.length) {
      const n = dropped.reduce((a, e) => a + s.scores.filter((x) => x.entry_id === e.id).length, 0);
      const yes = await MC.confirmBox('Take ' + r.student_name + ' out of ' + dropped.map((e) => e.round).join(', ') + '?', `<p class="warn">${esc(r.student_name)} already has ${plural(n, 'saved score')} in ${esc(dropped.map((e) => e.round).join(', '))}. Taking them out of ${dropped.length === 1 ? 'that round' : 'those rounds'} clears those scores and score sheets for good.</p>`, 'Clear and save', true);
      if (!yes) return; clear = true;
    }
    if (itemChanged.length) {
      const yes = await MC.confirmBox('Change ' + r.student_name + "'s item?", `<p class="warn">Judges already turned in score sheets for ${esc(r.student_name)} in ${esc(itemChanged.map((e) => e.round).join(', '))}. Changing the Item changes what those sheets and the export show.</p><p>The scores themselves are kept exactly as they are.</p>`, 'Change anyway', true);
      if (!yes) return;
    }
    await MC.withBusy(btn, async () => {
      try { await api.setReaderRounds(rid, district, rounds, clear); }
      catch (e) {
        if (clear || !/Confirm to clear/i.test(e.message)) throw e;
        if (!(await MC.confirmBox('Clear saved scores?', `<p class="warn">${esc(e.message)}</p>`, 'Clear and save', true))) return;
        await api.setReaderRounds(rid, district, rounds, true);
      }
      MC.toast('Details saved for ' + r.student_name + '.'); await MC.refresh();
    });
  };
  MC.moveEntryBy = async function (s, eid, dir, btn) {
    const e = s.entries.find((x) => x.id === eid); if (!e) return;
    const list = s.entries.filter((x) => x.round_no === e.round_no);
    const i = list.indexOf(e); const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    await MC.withBusy(btn, async () => { await api.moveEntry(eid, j + 1); await MC.refresh(); });
    const vis = (sel) => Array.from(document.querySelectorAll(sel)).find((x) => x.offsetParent !== null && !x.disabled);
    const again = vis(`[data-${dir < 0 ? 'mvup' : 'mvdown'}="${eid}"]`) || vis(`[data-${dir < 0 ? 'mvdown' : 'mvup'}="${eid}"]`);
    if (again) again.focus();
    MC.toast(e.student_name + ' is now number ' + (j + 1) + ' in ' + e.round + '.');
  };

  // ----- events -----
  document.addEventListener('click', async (e) => {
    const s = S(); if (!s || !s.items) return;
    const t = e.target.closest('button'); if (!t || t.disabled) return;
    const d = t.dataset;
    if (d.mvup) return MC.moveEntryBy(s, d.mvup, -1, t);
    if (d.mvdown) return MC.moveEntryBy(s, d.mvdown, 1, t);
    if (d.rdetails) return MC.editReaderDetails(s, d.rdetails, t);
    if (d.rcount) {
      const n = +d.rcount;
      const cnt = s.entries.filter((x) => x.round_no === s.rounds.length).length;
      if (n < s.rounds.length && !(await MC.confirmBox('Remove ' + roundLabel(s, s.rounds.length) + '?', `<p>${cnt ? plural(cnt, 'reader') + ' come out of ' + esc(roundLabel(s, s.rounds.length)) + '. Nobody has scored in it yet, so no scores are lost.' : 'It has no readers, so nothing else changes.'}</p>`, 'Remove round'))) return;
      return run(t, () => api.setupChange('set_round_count', { count: n }), 'The competition now has ' + plural(n, 'round') + '.' + (n > s.rounds.length && s.readers.length ? ' Every reader is in Round ' + n + '; take anyone out with Edit details.' : ''));
    }
    if (d.irename || d.drename) {
      const isItem = !!d.irename; const id = d.irename || d.drename;
      const cur = isItem ? s.items.find((x) => x.id === id).title : s.districts.find((x) => x.id === id).name;
      const v = await MC.dialog({ title: 'Rename ' + (isItem ? 'item' : 'district'), ok: 'Save', html: '<p class="small">Every reader using it shows the new name. Scores are not affected.</p>', fields: [{ name: 'v', label: isItem ? 'Item title' : 'District name', value: cur, required: true, maxlength: isItem ? 200 : 40, autocomplete: 'off' }] });
      if (!v || v.v === cur) return;
      return run(t, () => api.setupChange(isItem ? 'rename_item' : 'rename_district', isItem ? { id, title: v.v } : { id, name: v.v }), 'Renamed to "' + v.v + '".');
    }
    if (d.iremove || d.dremove) {
      const isItem = !!d.iremove; const id = d.iremove || d.dremove;
      const nm = isItem ? s.items.find((x) => x.id === id).title : s.districts.find((x) => x.id === id).name;
      if (!(await MC.confirmBox('Remove "' + nm + '"?', '<p>No reader uses it, so nothing else changes.</p>', 'Remove', true))) return;
      return run(t, () => api.setupChange(isItem ? 'remove_item' : 'remove_district', { id }), '"' + nm + '" removed.');
    }
  });
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-sform]'); if (!f) return;
    e.preventDefault();
    const v = f.v.value.trim(); if (!v) { MC.toast('Type a name first.', true); f.v.focus(); return; }
    const action = f.dataset.sform;
    await MC.withBusy(f.querySelector('button'), async () => {
      await api.setupChange(action, action === 'add_item' ? { title: v } : { name: v });
      f.v.value = ''; MC.toast('"' + v + '" added.'); await MC.refresh();
      const again = document.querySelector(`form[data-sform="${action}"] input`); if (again) again.focus();
    });
  });
  document.addEventListener('change', async (e) => {
    const s = S(); if (!s || !s.rounds) return;
    const el = e.target;
    if (el.dataset.rname) {
      const n = +el.dataset.rname; const v = el.value.trim();
      const cur = (s.rounds.find((x) => x.number === n) || {}).name || '';
      if (v === cur) return;
      await MC.withBusy(el, async () => { await api.setupChange('set_round', { number: n, name: v }); MC.toast(v ? 'Round ' + n + ' is now called "' + v + '".' : 'Round ' + n + ' shows as "Round ' + n + '".'); await MC.refresh(); });
    } else if (el.dataset.rdefault) {
      const n = +el.dataset.rdefault; const id = el.value || null;
      const affected = s.entries.filter((e) => e.round_no === n && !e.item_id);
      const sheets = affected.reduce((a, e) => a + turnedIn(s, e.id), 0);
      if (sheets && !(await MC.confirmBox('Change the default item for ' + roundLabel(s, n) + '?', `<p class="warn">${plural(affected.length, 'reader')} in ${esc(roundLabel(s, n))} use the default item, and ${plural(sheets, 'score sheet')} for them are already turned in. Their sheets and the export will show "${esc(itemTitle(s, id) || 'no item')}".</p><p>The scores themselves are kept exactly as they are. Readers with their own item are not changed.</p>`, 'Change anyway', true))) {
        el.value = (s.rounds.find((x) => x.number === n) || {}).default_item_id || ''; return;
      }
      await MC.withBusy(el, async () => { await api.setupChange('set_round', { number: n, default_item_id: id }); MC.toast(roundLabel(s, n) + ' default item: ' + (itemTitle(s, id) || 'none') + '.'); await MC.refresh(); });
    }
  });
})();
