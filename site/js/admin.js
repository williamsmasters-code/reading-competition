// Site Admin console: accounts, judges panel, readers, criteria, live scores, start time,
// finalization (export + revert requests) and event photos.
(function () {
  'use strict';
  const MC = window.MC;
  const { $, esc, api, fmtDate, fmtStamp, roleLabel, realEmail } = MC;
  const S = () => MC.state;
  const ok = (m) => MC.toast(m);
  const run = (btn, fn, msg) => MC.withBusy(btn, async () => { await fn(); if (msg) ok(msg); await MC.refresh(); });

  // ---------- overview ----------
  function renderOverview(s) {
    const P = s.panel;
    // fully scored = every panel judge turned in a sheet for the reader in every round they read in
    const full = s.readers.filter((r) => { const es = s.entries.filter((e) => e.reader_id === r.id); return P.length && es.length && es.every((e) => P.every((p) => { const sh = MC.sheetOf(s, e.id, p.judge_id); return sh && sh.status === 'turned_in'; })); }).length;
    $('#stats').innerHTML = `<div class="stat"><b>${s.profiles.filter((p) => p.role && p.active).length}</b><span>Accounts set up</span></div>
      <div class="stat"><b>${s.readers.length}</b><span>Readers</span></div>
      <div class="stat"><b>${full} / ${s.readers.length}</b><span>Readers fully scored</span></div>
      <div class="stat"><b>${s.final.status === 'published' ? 'Posted' : 'Not posted'}</b><span>Public results</span></div>`;
    $('#ev-date').textContent = fmtDate(s.event.event_date);
    if (document.activeElement !== $('#ev-time')) $('#ev-time').value = s.event.start_time || '';
  }
  // ---------- users ----------
  function seatOf(s, id) { const p = s.panel.find((x) => x.judge_id === id); return p ? p.seat : null; }
  function renderUsers(s) {
    const order = { site_admin: 0, head_judge: 1, judge: 2 };
    const list = s.profiles.slice().sort((a, b) => (order[a.role] ?? 3) - (order[b.role] ?? 3) || (seatOf(s, a.id) ?? 99) - (seatOf(s, b.id) ?? 99) || a.full_name.localeCompare(b.full_name));
    $('#users-table').innerHTML = `<div class="scroll"><table class="t"><thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>${list.map((p) => {
      const seat = seatOf(s, p.id);
      const rl = p.role === 'judge' ? (seat ? 'Judge ' + seat : 'Judge') : roleLabel(p.role);
      return `<tr><td><strong>${esc(p.full_name || '(no name)')}</strong>${p.id === s.me.id ? ' <span class="chip f">You</span>' : ''}<br><span class="small">Username: ${p.username ? `<strong class="uid">${esc(p.username)}</strong>` : 'none'}</span><br><span class="small">Email: ${realEmail(p.email) ? esc(p.email) : 'none'}</span></td>
        <td><span class="role ${esc(p.role || 'none')}">${esc(rl)}</span>${p.role === 'judge' && !seat ? '<br><span class="chip d">Not on panel</span>' : ''}</td>
        <td><span class="dot${p.active ? ' on' : ''}"></span>${p.active ? 'Active' : 'Deactivated'}</td>
        <td><button class="mini" data-uedit="${esc(p.id)}">Edit</button><button class="mini" data-uemail="${esc(p.id)}">Change email</button><button class="mini" data-upw="${esc(p.id)}">Reset password</button>${p.id === s.me.id ? '' : `<button class="mini" data-uact="${esc(p.id)}">${p.active ? 'Deactivate' : 'Activate'}</button><button class="mini danger" data-udel="${esc(p.id)}">Delete</button>`}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  }
  const roleOptions = (cur) => [{ value: 'judge', label: 'Judge' }, { value: 'head_judge', label: 'Head Judge' }, { value: 'site_admin', label: 'Site Admin' }, { value: '', label: 'No access' }].map((o) => o).filter((o) => o.value !== '' || cur !== undefined);
  const USERNAME_HINT = '3 to 30 lowercase letters, numbers, dots, dashes or underscores. No spaces.';
  const USERNAME_MSG = 'Usernames use 3 to 30 lowercase letters, numbers, dots, dashes or underscores (no spaces).';
  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  // "Send login email" only makes sense with a real email: switch it off and grey it out otherwise.
  const linkMailBox = (form, emailOf) => {
    const box = form.elements.namedItem('send_email'); if (!box) return;
    const lbl = box.closest('label'); let wanted = box.checked;
    const sync = () => { const has = !!emailOf(); box.disabled = !has; box.checked = has && wanted; lbl.classList.toggle('off', !has); lbl.title = has ? '' : 'No email: nothing to send. Tell the person their username and password yourself.'; };
    box.addEventListener('change', () => { if (!box.disabled) wanted = box.checked; });
    const e = form.elements.namedItem('email'); if (e) e.addEventListener('input', sync);
    sync();
  };
  async function addUser() {
    const v = await MC.dialog({ title: 'Add a user', ok: 'Create account', html: MAIL_NOTE('starting'), fields: [
      { name: 'full_name', label: 'Full name', required: true, maxlength: 100 },
      { name: 'username', label: 'Username (what they type to sign in)', maxlength: 30, autocomplete: 'off', placeholder: 'e.g. delon', hint: USERNAME_HINT },
      { name: 'email', label: 'Email (optional when there is a username)', type: 'email', autocomplete: 'off' },
      { name: 'role', label: 'Role', type: 'select', value: 'judge', options: roleOptions() },
      { name: 'password', label: 'Starting password (at least 8 characters)', type: 'text', required: true, minlength: 8, autocomplete: 'off' },
      { name: 'send_email', label: 'Send login email (only when there is an email: site link, login email, role, optional "Choose your own password" link)', type: 'checkbox', value: true },
      { name: 'panel', label: 'Also add to the judges panel (Judges only)', type: 'checkbox', value: true }],
      onOpen: (form) => {
        const u = form.elements.namedItem('username'); u.setAttribute('autocapitalize', 'none'); u.setAttribute('spellcheck', 'false');
        u.addEventListener('input', () => { const n = u.value.toLowerCase(); if (n !== u.value) u.value = n; });
        linkMailBox(form, () => EMAIL_RE.test(form.elements.namedItem('email').value.trim()));
      },
      validate: (x) => {
        x.username = MC.normUsername(x.username);
        if (!x.username && !x.email) return ['Type a username or an email (or both).', 'username'];
        if (x.username && !MC.USERNAME_RE.test(x.username)) return [USERNAME_MSG, 'username'];
        if (x.email && !EMAIL_RE.test(x.email)) return ['Type a valid email address.', 'email'];
        if (x.email && MC.isHiddenEmail(x.email)) return ['Emails ending in @mcrc.local are reserved. Leave the email empty instead.', 'email'];
        return null;
      } });
    if (!v) return;
    await MC.withBusy(null, async () => {
      const r = await api.adminUsers('create_user', { full_name: v.full_name, username: MC.normUsername(v.username), email: v.email, role: v.role, password: v.password, add_to_panel: v.role === 'judge' && v.panel, send_email: !!v.email && v.send_email });
      await mailResult(r, 'Account created for ' + v.full_name + (v.username ? ' (username ' + MC.normUsername(v.username) + ')' : '') + '.', v.email); await MC.refresh();
    });
  }
  // Shared wording for the Add user and Reset password dialogs.
  const MAIL_NOTE = (kind) => `<p class="small">The ${kind === 'starting' ? 'starting' : 'new'} password works straight away and keeps working until the person changes it. Tell them the password yourself (in person or by phone); it is <strong>never</strong> put in the email.</p>
    <p class="small">With a <strong>username</strong> the person signs in with the username and password; no email is needed. "Send login email" sends one email from Supabase with the site link, their login email, their role and an optional link to choose their own password. Supabase's free email only sends about 2 emails an hour, so if the limit is reached, untick it and just tell them.</p>`;
  async function mailResult(r, done, email) {
    if (r && r.warning) {
      await MC.dialog({ title: 'Saved, but no email was sent', cancel: false, ok: 'OK', html: '<p class="warn">' + esc(r.warning) + '</p>' });
      MC.toast(done);
    } else MC.toast(done + (r && r.email_sent ? ' Login email sent to ' + email + '.' + (api.demo ? ' (Demo: no real email.)' : '') : ''));
  }
  async function editUser(id) {
    const s = S(); const p = s.profiles.find((x) => x.id === id);
    const hid = MC.isHiddenEmail(p.email);
    const v = await MC.dialog({ title: 'Edit ' + (p.full_name || p.username || realEmail(p.email)), ok: 'Save', html: (p.id === s.me.id ? '<p class="small">You can\'t change your own role.</p>' : '<p class="small">Only one Site Admin and one Head Judge are allowed. To swap the Head Judge, first change the current Head Judge to Judge.</p>') +
      '<p class="small">Email: <strong>' + (realEmail(p.email) ? esc(p.email) : 'none') + '</strong> (use "Change email" to change it). ' + (hid ? 'This account signs in with its username only, so the username can be changed but not removed.' : 'A new or changed username works for sign-in at once; tell the person.') + '</p>', fields: [
      { name: 'full_name', label: 'Full name', value: p.full_name, required: true, maxlength: 100 },
      { name: 'username', label: hid ? 'Username' : 'Username (optional)', value: p.username || '', maxlength: 30, autocomplete: 'off', hint: USERNAME_HINT },
      { name: 'role', label: 'Role', type: 'select', value: p.role || '', options: roleOptions(p.role) }],
      onOpen: (form) => { const u = form.elements.namedItem('username'); u.setAttribute('autocapitalize', 'none'); u.setAttribute('spellcheck', 'false'); },
      validate: (x) => { x.username = MC.normUsername(x.username); if (x.username && !MC.USERNAME_RE.test(x.username)) return [USERNAME_MSG, 'username']; if (!x.username && hid) return ['This account has no email, so it needs a username to sign in.', 'username']; return null; } });
    if (!v) return;
    const patch = { full_name: v.full_name }; if (p.id !== s.me.id && (v.role || null) !== p.role) patch.role = v.role || null;
    const u = MC.normUsername(v.username);
    await run(null, async () => {
      if (u !== (p.username || '')) await api.adminUsers('set_username', { user_id: p.id, username: u });
      await api.updateProfile(id, patch);
    }, 'Saved.');
  }
  // ---------- panel ----------
  function renderPanel(s) {
    const P = MC.panelRows(s);
    $('#panel-list').innerHTML = P.map((p) => `<article class="jrow"><div class="who"><strong>${esc(p.label)}</strong>${p.seat === 0 ? ' <span class="chip f">Required</span>' : ''}<span class="small">${esc(p.name)}</span></div>${p.seat === 0 ? '<span class="locked">Can\'t be removed</span>' : `<button type="button" class="mini danger" data-premove="${esc(p.judge_id)}">Remove</button>`}</article>`).join('');
    const free = s.profiles.filter((x) => x.role === 'judge' && x.active && !s.panel.some((p) => p.judge_id === x.id));
    $('#panel-pick').innerHTML = free.length ? '<option value="">Select a judge account…</option>' + free.map((x) => `<option value="${esc(x.id)}">${esc(x.full_name)} (${esc(x.username || realEmail(x.email) || 'no login name')})</option>`).join('') : '<option value="">No judge accounts waiting. Add one under Users &amp; roles.</option>';
  }
  // ---------- readers ----------
  function renderReaders(s) {
    $('#readers-note').innerHTML = `${s.readers.length} reader${s.readers.length === 1 ? '' : 's'}. The first readers were loaded from <strong>Judge1 Readers.xlsx</strong>. Use the form below to add one, or the buttons to edit, substitute or remove.`;
    $('#readers-table').innerHTML = `<div class="scroll"><table class="t"><thead><tr><th>#</th><th>Reader</th><th>School</th><th>Rounds &amp; items · District</th><th>Judging</th><th></th></tr></thead><tbody>${s.readers.map((r, i) => `<tr>
      <td>${i + 1}</td>
      <td><strong>${esc(r.student_name)}</strong></td><td>${esc(r.school)}</td><td class="small">${MC.readerDetailsLine(s, r)}<br>${esc(fmtDate(r.reading_date))}</td><td class="small">${s.entries.filter((e) => e.reader_id === r.id).map((e) => esc(e.round) + ' ' + MC.statusChip(e.judging_status)).join('<br>') || 'In no round'}</td>
      <td><button class="mini" data-redit="${esc(r.id)}">Edit</button><button class="mini" data-rdetails="${esc(r.id)}">Edit details</button><button class="mini" data-rsub="${esc(r.id)}">Substitute</button><button class="mini danger" data-rdel="${esc(r.id)}">Remove</button></td></tr>`).join('') || '<tr><td colspan="6">No readers yet.</td></tr>'}</tbody></table></div>`;
    const schools = Array.from(new Set(s.readers.map((r) => r.school).filter(Boolean).concat(["St Thomas Aquinas Catholic", "Dover Gov't", "Mt Pleasant Gov't", "Hillsborough Gov't", "Our Lady of the Rosary Catholic", "Harvey Vale Gov't"])));
    $('#schools').innerHTML = schools.map((x) => `<option value="${esc(x)}">`).join('');
    fillReaderSelects(s);
  }
  // New readers: tick the rounds they read in (all ticked by default; Item = each round's default).
  // An existing reader's rounds and items are changed with Edit details.
  function fillReaderSelects(s) {
    const f = $('#rform'); const d = f.district_id.value;
    const was = {}; f.querySelectorAll('[name^="rr_"]').forEach((x) => { was[x.name] = x.checked; });
    $('#rform-rounds').innerHTML = s.rounds.map((x) => { const def = s.items.find((i) => i.id === x.default_item_id);
      return `<label class="chk"><input type="checkbox" name="rr_${x.number}" ${was['rr_' + x.number] === false ? '' : 'checked'}> ${esc(MC.roundLabel(s, x.number))} <span class="small">(${esc(def ? def.title : 'no item')})</span></label>`; }).join('');
    f.district_id.innerHTML = '<option value="">No district</option>' + s.districts.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
    if (d && s.districts.some((x) => x.id === d)) f.district_id.value = d;
    showFormItem();
  }
  function showFormItem() {
    const s = S(); if (!s) return; const f = $('#rform');
    const editing = !!f.id.value;
    $('#rform-roundsbox').hidden = editing;
    $('#rform-item').innerHTML = editing ? 'To change the rounds this reader is in, or their Item in a round, use <strong>Edit details</strong>.'
      : 'Each round uses its default Item (set on the Setup tab). Give one reader a different Item in a round with <strong>Edit details</strong> after saving.';
  }
  function resetReaderForm() {
    const f = $('#rform'); f.reset(); f.id.value = ''; $('#rform-title').textContent = 'Add a reader'; $('#rform-save').textContent = 'Save reader';
    const s = S(); const last = s && s.readers[s.readers.length - 1];
    f.reading_date.value = String((last && last.reading_date) || (s ? s.event.event_date : '')).slice(0, 10);
    if (s) { fillReaderSelects(s); f.querySelectorAll('[name^="rr_"]').forEach((x) => { x.checked = true; }); f.district_id.value = (last && last.district_id) || ''; showFormItem(); }
  }
  // ---------- criteria ----------
  function renderCriteria(s) {
    const n = s.criteria.length;
    $('#crit-note').textContent = `Each criterion is scored 1 to 5. There are ${n} criteria. A reader's Total is the sum of all judges on the panel. Use ↑ ↓ to reorder.`;
    $('#crit-list').innerHTML = s.criteria.map((c, i) => `<li class="critrow"><span class="cn" aria-hidden="true">${i + 1}</span><span class="ct">${esc(c.text)}</span>
      <span><button class="mini" data-cup="${esc(c.id)}" aria-label="Move criterion ${i + 1} up" ${i === 0 ? 'disabled' : ''}>↑</button><button class="mini" data-cdown="${esc(c.id)}" aria-label="Move criterion ${i + 1} down" ${i === n - 1 ? 'disabled' : ''}>↓</button><button class="mini" data-cedit="${esc(c.id)}" aria-label="Edit criterion ${i + 1}">Edit</button><button class="mini danger" data-cdel="${esc(c.id)}" aria-label="Remove criterion ${i + 1}">Remove</button></span></li>`).join('');
    $('#crit-warn').hidden = !s.scores.length;
  }
  // ---------- live + final ----------
  function renderLive(s) {
    const P = MC.panelRows(s);
    const E = s.entries;
    $('#live-table').innerHTML = MC.scoresTable(s) + `<p class="small" style="margin-top:.6rem">Turned in for every reader in every round: ${P.map((p) => { const n = E.filter((r) => { const sh = MC.sheetOf(s, r.id, p.judge_id); return sh && sh.status === 'turned_in'; }).length; return `<span class="chip ${n === E.length && n ? 'f' : 'd'}">${esc(p.label)} ${n}/${E.length}</span>`; }).join(' ')}</p>`;
  }
  function renderFinal(s) {
    const pub = s.final.status === 'published';
    const reqs = s.requests.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const head = (id) => (s.profiles.find((p) => p.id === id) || {}).full_name || 'Head Judge';
    const pending = reqs.filter((r) => r.status === 'pending'), done = reqs.filter((r) => r.status !== 'pending');
    $('#final-body').innerHTML = `<p><strong>Public results:</strong> ${pub ? 'Posted ' + esc(fmtStamp(s.final.published_at)) + ' · <a href="index.html#results">see the landing page</a>' : 'Not posted yet. The Head Judge posts them once every judge has turned in every sheet.'}</p>
      ${MC.exportBlock(pub)}
      <h3>Revert requests from the Head Judge</h3>
      ${pending.length ? pending.map((r) => `<div class="req"><p><strong>Request</strong> · ${esc(head(r.requested_by))} · ${esc(fmtStamp(r.created_at))}</p><p style="margin:.4rem 0">“${esc(r.reason)}”</p>
        <button class="btn danger" data-rvok="${esc(r.id)}">Revert finalization</button> <button class="btn ghost" data-rvno="${esc(r.id)}">Decline</button>
        <p class="small" style="margin-top:.5rem">Reverting takes the results off the public page and lets the Head Judge reopen scoring.</p></div>`).join('') : '<p class="small">No requests waiting.</p>'}
      ${done.length ? '<h3>Earlier requests</h3>' + done.map((r) => `<p class="small">${esc(fmtStamp(r.created_at))} · <span class="chip ${r.status === 'approved' ? 'f' : 'n'}">${r.status === 'approved' ? 'Reverted' : 'Declined'}</span> “${esc(r.reason)}”${r.decision_note ? ' · Note: ' + esc(r.decision_note) : ''}</p>`).join('') : ''}`;
    if (pub) MC.wireExport($('#final-body'), s);
  }
  // ---------- photos ----------
  function renderPhotos(s) {
    $('#photo-list').innerHTML = s.photos.length ? s.photos.map((p) => `<figure><img src="${esc(p.url)}" alt="${esc(p.caption || 'Event photo')}" loading="lazy"><figcaption>${esc(p.caption || '')}</figcaption><button class="mini danger del" data-phdel="${esc(p.id)}">Remove</button></figure>`).join('') : '<p class="placeholder">No photos yet, so the gallery is hidden on the landing page.</p>';
  }
  function resizeImage(file, max) {
    return new Promise((res, rej) => {
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); c.toBlob((b) => b ? res(b) : rej(new Error('Could not read that photo.')), 'image/jpeg', 0.85); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not read that photo. Try a JPEG or PNG.')); };
      img.src = url;
    });
  }

  function render(s, first) {
    renderOverview(s); renderUsers(s); renderPanel(s); renderReaders(s); renderCriteria(s); renderLive(s); renderFinal(s); renderPhotos(s);
    MC.renderSetup(s, $('#setup'), true);
    if (!first) return;
    MC.tabs($('.tabs'));
    resetReaderForm();
    $('#ev-form').onsubmit = (e) => { e.preventDefault(); const t = $('#ev-time').value; run(e.submitter, () => api.setStartTime(t || null), t ? 'Start time saved.' : 'Start time cleared.'); };
    $('#ev-clear').onclick = (e) => { $('#ev-time').value = ''; run(e.target, () => api.setStartTime(null), 'Start time cleared. The landing page shows the date only.'); };
    $('#add-user').onclick = addUser;
    $('#panel-form').onsubmit = (e) => { e.preventDefault(); const id = $('#panel-pick').value; if (!id) { MC.toast('Pick a judge account first.', true); return; } run(e.submitter, () => api.addToPanel(id), 'Judge added to the panel.'); };
    $('#rform').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target; const v = Object.fromEntries(new FormData(f).entries());
      if (!v.student_name.trim()) { MC.toast('Type the student\'s name.', true); f.student_name.focus(); return; }
      const s = S();
      if (v.id) {
        // Rounds stay as they are (Edit details changes them); a district change re-sends the current rounds.
        const r = s.readers.find((x) => x.id === v.id);
        if (r && (v.district_id || null) !== (r.district_id || null)) v.rounds = s.entries.filter((e) => e.reader_id === r.id).map((e) => ({ round_no: e.round_no, item_id: e.item_id || null }));
      } else {
        v.rounds = s.rounds.filter((x) => f.elements.namedItem('rr_' + x.number) && f.elements.namedItem('rr_' + x.number).checked).map((x) => ({ round_no: x.number, item_id: null }));
        if (!v.rounds.length) { MC.toast('Tick at least one round for this reader.', true); return; }
      }
      Object.keys(v).forEach((k) => { if (k.startsWith('rr_')) delete v[k]; });
      await MC.withBusy(e.submitter, async () => { await api.saveReader(v); ok(v.id ? 'Reader updated.' : 'Reader added.'); resetReaderForm(); await MC.refresh(); });
    };
    $('#rform-cancel').onclick = resetReaderForm;
    $('#crit-form').onsubmit = async (e) => {
      e.preventDefault(); const t = e.target.text.value.trim(); if (!t) return;
      if (S().scores.length && !(await MC.confirmBox('Add a criterion now?', '<p>Judges have already saved scores. Every score sheet gets this new item, sheets already turned in will be missing it, and the possible totals go up. The Head Judge would need to reopen turned-in sheets.</p>', 'Add criterion', true))) return;
      await run(e.submitter, () => api.addCriterion(t), 'Criterion added.'); e.target.reset();
    };
    $('#photo-form').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target; const file = f.file.files[0]; if (!file) { MC.toast('Choose a photo first.', true); return; }
      await MC.withBusy(e.submitter, async () => { const blob = await resizeImage(file, api.demo ? 800 : 1600); await api.uploadPhoto(blob, f.caption.value.trim()); ok('Photo added. It shows on the landing page now.'); f.reset(); await MC.refresh(); });
    };
  }

  document.addEventListener('click', async (e) => {
    const s = S(); if (!s) return;
    const t = e.target.closest('button'); if (!t || t.disabled) return;
    const d = t.dataset;
    if (d.detail) { const [rid, jid] = d.detail.split('|'); MC.showDetail(s, rid, jid); return; }
    if (d.uedit) return editUser(d.uedit);
    if (d.uemail) {
      const p = s.profiles.find((x) => x.id === d.uemail);
      const cur = realEmail(p.email);
      const v = await MC.dialog({ title: 'Change login email for ' + (p.full_name || p.username || cur), ok: 'Save email', html: '<p class="small">Now: <strong>' + (cur ? esc(cur) : 'none') + '</strong>. The change is immediate (no confirmation email), so check the spelling. Their password stays the same.' + (p.username ? ' They can still sign in with their username <strong class="uid">' + esc(p.username) + '</strong>.' : ' Tell the person to sign in with the new email.') + '</p>',
        fields: [{ name: 'email', label: p.username ? 'New email (leave empty for no email)' : 'New email', type: 'email', autocomplete: 'off', value: cur }],
        validate: (x) => { if (x.email && !EMAIL_RE.test(x.email)) return ['Type a valid email address.', 'email']; if (x.email && MC.isHiddenEmail(x.email)) return ['Emails ending in @mcrc.local are reserved. Leave the email empty instead.', 'email']; if (!x.email && !p.username) return ['This account has no username, so it needs an email. Set a username first (Edit).', 'email']; return null; } });
      if (v) await run(t, () => api.adminUsers('update_email', { user_id: p.id, email: v.email }), v && v.email ? 'Email changed.' : 'Email removed. They sign in with their username.');
      return;
    }
    if (d.upw) {
      const p = s.profiles.find((x) => x.id === d.upw);
      const v = await MC.dialog({ title: 'Reset password for ' + (p.full_name || p.username || realEmail(p.email)), ok: 'Set new password', fields: [
        { name: 'pw', label: 'New password (at least 8 characters)', required: true, minlength: 8, autocomplete: 'off' },
        realEmail(p.email) ? { name: 'send_email', label: 'Send login email to ' + p.email + ' (optional "Choose your own password" link)', type: 'checkbox', value: true } : null].filter(Boolean),
        html: MAIL_NOTE('new') + (realEmail(p.email) ? '' : '<p class="small"><strong>This account has no email</strong>, so no login email can be sent. Tell them the new password yourself' + (p.username ? '; they sign in with username <strong class="uid">' + esc(p.username) + '</strong>' : '') + '.</p>') });
      if (v) await MC.withBusy(t, async () => { const r = await api.adminUsers('reset_password', { user_id: p.id, password: v.pw, send_email: !!realEmail(p.email) && v.send_email }); await mailResult(r, 'Password reset. The new password works now.', p.email); await MC.refresh(); });
      return;
    }
    if (d.uact) {
      const p = s.profiles.find((x) => x.id === d.uact);
      if (p.active && !(await MC.confirmBox('Deactivate ' + p.full_name + '?', '<p>They will not be able to see or score anything until you activate the account again.' + (s.panel.some((x) => x.judge_id === p.id) ? ' They stay on the panel list, but cannot score.' : '') + '</p>', 'Deactivate', true))) return;
      await run(t, () => api.updateProfile(p.id, { active: !p.active }), p.active ? 'Account deactivated.' : 'Account activated.');
      return;
    }
    if (d.udel) {
      const p = s.profiles.find((x) => x.id === d.udel); const n = s.scores.filter((x) => x.judge_id === p.id).length;
      if (!(await MC.confirmBox('Delete ' + p.full_name + '?', `<p>This deletes the login for good${n ? ` <strong>and their ${n} saved scores</strong>` : ''}. To just stop access, use Deactivate instead.</p>`, 'Delete account', true))) return;
      await run(t, () => api.adminUsers('delete_user', { user_id: p.id }), 'Account deleted.');
      return;
    }
    if (d.premove) {
      const P = MC.panelRows(s); const p = P.find((x) => x.judge_id === d.premove);
      if (!(await MC.confirmBox('Remove ' + p.label + '?', `<p>Removing <strong>${esc(p.name)}</strong> takes their scores out of every reader's Total. The possible total changes because the number of judges on the panel changes. Their saved scores are kept, and come back if you add them again.</p>`, 'Remove ' + p.label, true))) return;
      await run(t, () => api.removeFromPanel(p.judge_id), p.label + ' removed from the panel.');
      return;
    }
    if (d.redit) {
      const r = s.readers.find((x) => x.id === d.redit); const f = $('#rform');
      f.id.value = r.id; f.student_name.value = r.student_name; f.school.value = r.school; f.reading_date.value = String(r.reading_date || '').slice(0, 10); f.district_id.value = r.district_id || ''; showFormItem();
      $('#rform-title').textContent = 'Edit ' + r.student_name; $('#rform-save').textContent = 'Save changes'; f.student_name.focus(); f.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (d.rsub) {
      const r = s.readers.find((x) => x.id === d.rsub); const n = s.scores.filter((x) => x.reader_id === r.id).length;
      const v = await MC.dialog({ title: 'Substitute ' + r.student_name, ok: 'Substitute', html: `<p class="small">The new reader takes ${esc(r.student_name)}'s place in the running order of every round they are in, with the same Item in each round.${n ? ` <strong>${r.student_name} already has ${n} saved scores; these will be cleared.</strong>` : ''}</p>`, danger: !!n,
        fields: [{ name: 'name', label: 'New student name', required: true, maxlength: 120 }, { name: 'school', label: 'School', value: r.school, maxlength: 120 }] });
      if (!v) return;
      await run(t, () => api.substituteReader(r.id, v.name, v.school, n > 0), 'Reader substituted.');
      return;
    }
    if (d.rdel) {
      const r = s.readers.find((x) => x.id === d.rdel); const n = s.scores.filter((x) => x.reader_id === r.id).length;
      if (!(await MC.confirmBox('Remove ' + r.student_name + '?', `<p>${n ? `<strong>${r.student_name} already has ${n} saved scores. They will be deleted too.</strong> ` : ''}This can't be undone.</p>`, 'Remove reader', true))) return;
      await run(t, () => api.deleteReader(r.id), 'Reader removed.');
      return;
    }
    const move = async (list, id, dir, table) => { const i = list.findIndex((x) => x.id === id); const j = i + dir; if (j < 0 || j >= list.length) return; await run(t, () => api.swapPositions(table, list[i], list[j])); };
    if (d.cup) return move(s.criteria, d.cup, -1, 'criteria');
    if (d.cdown) return move(s.criteria, d.cdown, 1, 'criteria');
    if (d.cedit) {
      const c = s.criteria.find((x) => x.id === d.cedit);
      const v = await MC.dialog({ title: 'Edit criterion', ok: 'Save', fields: [{ name: 'text', label: 'Criterion', type: 'textarea', value: c.text, required: true, maxlength: 300 }] });
      if (v) await run(t, () => api.updateCriterion(c.id, v.text), 'Criterion saved.');
      return;
    }
    if (d.cdel) {
      const c = s.criteria.find((x) => x.id === d.cdel); const n = s.scores.filter((x) => x.criterion_id === c.id).length;
      if (!(await MC.confirmBox('Remove this criterion?', `<p>“${esc(c.text)}”</p>${n ? `<p class="warn">Judges have already saved ${n} scores for it. Those scores will be deleted and the totals will change.</p>` : ''}`, 'Remove criterion', true))) return;
      await run(t, () => api.deleteCriterion(c.id), 'Criterion removed.');
      return;
    }
    if (d.rvok || d.rvno) {
      const approve = !!d.rvok;
      const v = await MC.dialog({ title: approve ? 'Revert the finalization?' : 'Decline this request?', ok: approve ? 'Revert finalization' : 'Decline', danger: approve,
        html: approve ? '<p>The results come off the public landing page now, and the Head Judge can reopen score sheets and publish again.</p>' : '<p>The results stay posted.</p>',
        fields: [{ name: 'note', label: 'Note to the Head Judge (optional)', maxlength: 500 }] });
      if (!v) return;
      await run(t, () => api.decideRevert(d.rvok || d.rvno, approve, v.note), approve ? 'Finalization reverted. Results are off the public page.' : 'Request declined.');
      return;
    }
    if (d.phdel) {
      const p = s.photos.find((x) => x.id === d.phdel);
      if (!(await MC.confirmBox('Remove this photo?', '<p>It disappears from the landing page.</p>', 'Remove photo', true))) return;
      await run(t, () => api.deletePhoto(p), 'Photo removed.');
    }
  });
  MC.startConsole({ roles: ['site_admin'], onState: render });
})();
