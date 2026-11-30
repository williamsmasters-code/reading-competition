// Data layer. Same methods for the real Supabase backend and the in-browser DEMO backend.
// Pages call MC.api.* and never talk to Supabase directly.
(function () {
  'use strict';
  const MC = window.MC;
  const BUCKET = 'event-photos';
  const t5 = (t) => (t ? String(t).slice(0, 5) : null);
  const byPos = (a, b) => (a.position - b.position) || String(a.id).localeCompare(String(b.id));
  // Readers read in several rounds. Each reader_rounds row is an "entry" (one reader in one
  // round): it has its own judging status, its own place in that round's reading order and an
  // optional Item override. s.entries = the entries with the reader's details and the labels the
  // score sheet and the export show (round name, effective Item, district). Score sheets
  // (scores / sheets) belong to an entry (entry_id) and also carry reader_id for the ranking.
  function addEntries(s, raw) {
    const rounds = s.rounds || [], items = s.items || [], districts = s.districts || [];
    const label = (n) => { const r = rounds.find((x) => x.number === n); return (r && String(r.name || '').trim()) || 'Round ' + n; };
    const readers = new Map(s.readers.map((r) => [r.id, r]));
    s.readers.forEach((r) => { const d = districts.find((x) => x.id === r.district_id); r.district = d ? d.name : ''; });
    s.entries = (raw || []).filter((e) => readers.has(e.reader_id)).map((e) => {
      const r = readers.get(e.reader_id); const rd = rounds.find((x) => x.number === e.round_no) || {};
      const it = items.find((x) => x.id === (e.item_id || rd.default_item_id));
      return { id: e.id, reader_id: e.reader_id, round_no: e.round_no, item_id: e.item_id || null, position: e.position,
        judging_status: e.judging_status, opened_at: e.opened_at || null, closed_at: e.closed_at || null, created_at: e.created_at || '',
        student_name: r.student_name, school: r.school, reading_date: r.reading_date, district_id: r.district_id || null, district: r.district,
        round: label(e.round_no), item: it ? it.title : '', own_item: !!e.item_id };
    }).sort((a, b) => a.round_no - b.round_no || a.position - b.position || String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)));
    return s;
  }

  // =====================================================================
  // Supabase backend
  // =====================================================================
  function supaApi() {
    const sb = () => MC.client().then((c) => { if (!c) throw new Error('Could not reach the server. Check your internet connection and try again.'); return c; });
    const chk = (r) => { if (r.error) throw new Error(friendly(r.error)); return r.data; };
    const friendly = (e) => {
      const m = (e && (e.message || e.error_description)) || String(e);
      if (/Invalid login credentials/i.test(m)) return 'That username or email and password do not match. Ask the Site Admin if you need a new password.';
      if (/Failed to fetch|NetworkError|network/i.test(m)) return 'No connection to the server. Your work is kept on this device; try again in a moment.';
      if (/JWT|session|not authenticated/i.test(m)) return 'Your sign-in has expired. Please sign in again.';
      return m;
    };
    const rpc = async (fn, args) => chk(await (await sb()).rpc(fn, args || {}));

    const api = {
      demo: false,
      // login = a username or an email. Anything with "@" is an email. A username is turned into
      // the account's login email by the login_email() database function (09_usernames.sql);
      // if that function is not there yet, the hidden <username>@mcrc.local email is tried.
      async signIn(login, password) {
        const c = await sb();
        const email = await api.loginEmail(login);
        chk(await c.auth.signInWithPassword({ email, password }));
        const me = await api.me();
        if (!me || !me.role || !me.active) { await c.auth.signOut(); throw new Error('This account does not have access yet. Ask the Site Admin.'); }
        return me;
      },
      async loginEmail(login) {
        const v = String(login || '').trim();
        if (v.includes('@')) return v.toLowerCase();
        const u = MC.normUsername(v);
        if (!MC.USERNAME_RE.test(u)) throw new Error('That username or email and password do not match. Ask the Site Admin if you need a new password.');
        const c = await sb();
        const r = await c.rpc('login_email', { p_login: u });
        if (!r.error && r.data) return String(r.data);
        if (r.error && /Failed to fetch|NetworkError|network/i.test(r.error.message || '')) throw new Error(friendly(r.error));
        return u + '@' + MC.HIDDEN_EMAIL_DOMAIN; // unknown username: sign-in then fails with the usual message
      },
      async signOut() { const c = await sb(); await c.auth.signOut(); },
      async me() {
        const c = await sb();
        const { data } = await c.auth.getUser();
        if (!data || !data.user) return null;
        const p = chk(await c.from('profiles').select('*').eq('id', data.user.id).maybeSingle());
        return p ? Object.assign({ email: data.user.email }, p) : null;
      },
      async changePassword(pw) { const c = await sb(); chk(await c.auth.updateUser({ password: pw })); },
      // Supabase emails a confirmation link (to the new address, and to the old one too when
      // "Secure email change" is on). The email changes when the link is clicked; a database
      // trigger then copies it into profiles.email.
      async changeEmail(email) {
        const c = await sb();
        if (MC.isHiddenEmail(email)) throw new Error('Emails ending in @mcrc.local are reserved.');
        const back = new URL('login.html', location.href).href.split('#')[0].split('?')[0];
        const d = chk(await c.auth.updateUser({ email: String(email).trim().toLowerCase() }, { emailRedirectTo: back }));
        return { pending: !!(d && d.user && d.user.new_email) || (d && d.user && d.user.email !== String(email).trim().toLowerCase()) };
      },
      async session() { const c = await sb(); const { data } = await c.auth.getSession(); return data && data.session; },
      async loadAll() {
        const c = await sb();
        const me = await api.me();
        if (!me) return null;
        const isMgr = me.role === 'site_admin' || me.role === 'head_judge';
        const q = (t, sel, ord) => { let x = c.from(t).select(sel || '*'); if (ord) x = x.order(ord); return x; };
        const [profiles, panel, readers, criteria, scores, sheets, event, fin, reqs, photos, items, rounds, districts, entries] = await Promise.all([
          q('profiles', '*', 'full_name'), q('panel', '*', 'seat'), q('readers', '*', 'position'), q('criteria', '*', 'position'),
          q('scores'), q('sheets'), c.from('event_settings').select('*').eq('id', 1).maybeSingle(),
          c.from('finalization').select('*').eq('id', 1).maybeSingle(),
          isMgr ? q('revert_requests', '*', 'created_at') : Promise.resolve({ data: [] }),
          q('photos', '*', 'position'),
          q('items', '*', 'position'), q('rounds', '*', 'number'), q('districts', '*', 'position'), q('reader_rounds', '*', 'position')
        ]);
        [profiles, panel, readers, criteria, scores, sheets, event, fin, reqs, photos, items, rounds, districts, entries].forEach((r) => { if (r.error) throw new Error(friendly(r.error)); });
        // Reading pieces (11_reading_pieces.sql): text only when unlocked. Kept in memory only,
        // never in localStorage. null = not set up on the server yet (the panel stays hidden).
        const pc = await c.rpc('get_reading_pieces');
        const ev = event.data || { event_date: '2026-12-01', start_time: null };
        return addEntries({
          me, profiles: profiles.data, panel: panel.data, readers: readers.data, criteria: criteria.data,
          scores: scores.data, sheets: sheets.data,
          event: { event_date: ev.event_date, start_time: t5(ev.start_time) },
          final: fin.data || { status: 'open' }, requests: reqs.data || [],
          items: items.data || [], rounds: rounds.data || [], districts: districts.data || [],
          pieces: pc.error ? null : (pc.data || []),
          photos: photos.data.map((p) => Object.assign({ url: c.storage.from(BUCKET).getPublicUrl(p.storage_path).data.publicUrl }, p))
        }, entries.data);
      },
      async publicLanding() {
        const c = await sb();
        const d = chk(await c.rpc('public_landing'));
        d.photos = (d.photos || []).map((p) => ({ caption: p.caption, url: c.storage.from(BUCKET).getPublicUrl(p.path).data.publicUrl }));
        return d;
      },
      // entry = one reader in one round (reader_rounds.id), see 10_multi_round.sql
      saveScores: (entry, items) => rpc('save_entry_scores', { p_entry: entry, p_items: items }),
      turnIn: (entry) => rpc('turn_in_entry', { p_entry: entry }),
      reopenSheet: (entry, judge) => rpc('reopen_entry_sheet', { p_entry: entry, p_judge: judge }),
      openEntry: (entry, closeCurrent) => rpc('open_entry', { p_entry: entry, p_close_current: !!closeCurrent }),
      closeEntry: (entry) => rpc('close_entry', { p_entry: entry }),
      setStartTime: (t) => rpc('set_start_time', { p_time: t || null }),
      addToPanel: (judge) => rpc('add_to_panel', { p_judge: judge }),
      removeFromPanel: (judge) => rpc('remove_from_panel', { p_judge: judge }),
      substituteReader: (id, name, school, clear) => rpc('substitute_reader', { p_reader: id, p_name: name, p_school: school, p_clear_scores: !!clear }),
      finalize: () => rpc('finalize_results'),
      requestRevert: (reason) => rpc('request_revert', { p_reason: reason }),
      decideRevert: (id, approve, note) => rpc('decide_revert', { p_request: id, p_approve: !!approve, p_note: note || '' }),
      async saveReader(r) {
        const c = await sb();
        // Name / school / date are written directly (Site Admin). A new reader is put in every
        // round by the database; r.rounds ([{round_no, item_id}]) then trims that list. District
        // and rounds of an existing reader go through set_reader_rounds (Head Judge or Site Admin).
        const row = { student_name: r.student_name, school: r.school, reading_date: r.reading_date || null };
        if (r.id) {
          chk(await c.from('readers').update(row).eq('id', r.id).select('id'));
          if (r.rounds) await api.setReaderRounds(r.id, r.district_id || null, r.rounds, false);
          return [{ id: r.id }];
        }
        const max = chk(await c.from('readers').select('position').order('position', { ascending: false }).limit(1));
        Object.assign(row, { position: ((max[0] && max[0].position) || 0) + 1, district_id: r.district_id || null });
        const ins = chk(await c.from('readers').insert(row).select('id'));
        if (r.rounds && ins[0]) await api.setReaderRounds(ins[0].id, r.district_id || null, r.rounds, false);
        return ins;
      },
      setupChange: (action, args) => rpc('setup_change', { p_action: action, p_args: args || {} }),
      // Site Admin: the reading piece (plain text) for an Item, see 11_reading_pieces.sql
      setReadingPiece: (item, title, body, fileName) => rpc('set_reading_piece', { p_item: item, p_title: title || '', p_body: body, p_file_name: fileName || '' }),
      removeReadingPiece: (item) => rpc('remove_reading_piece', { p_item: item }),
      // rounds: [{round_no, item_id|null}] = the rounds this reader reads in (item_id null = round default)
      setReaderRounds: (id, district, rounds, clear) => rpc('set_reader_rounds', { p_reader: id, p_district: district || null, p_rounds: rounds, p_clear: !!clear }),
      moveEntry: (id, to) => rpc('move_entry', { p_entry: id, p_to: to }),
      async deleteReader(id) { const c = await sb(); chk(await c.from('readers').delete().eq('id', id)); },
      async swapPositions(table, a, b) { // a,b = {id, position}
        const c = await sb();
        chk(await c.from(table).update({ position: b.position }).eq('id', a.id));
        chk(await c.from(table).update({ position: a.position }).eq('id', b.id));
      },
      async addCriterion(text) {
        const c = await sb();
        const max = chk(await c.from('criteria').select('position').order('position', { ascending: false }).limit(1));
        chk(await c.from('criteria').insert({ text, position: ((max[0] && max[0].position) || 0) + 1 }));
      },
      async updateCriterion(id, text) { const c = await sb(); chk(await c.from('criteria').update({ text }).eq('id', id)); },
      async deleteCriterion(id) { const c = await sb(); chk(await c.from('criteria').delete().eq('id', id)); },
      async updateProfile(id, patch) { const c = await sb(); chk(await c.from('profiles').update(patch).eq('id', id)); },
      async adminUsers(action, payload) {
        const c = await sb();
        const { data, error } = await c.functions.invoke('admin-users', { body: Object.assign({ action }, payload) });
        if (error) {
          let msg = error.message || String(error);
          try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* ignore */ }
          if (/Failed to send|not found|404/i.test(msg)) msg = 'The account tool (admin-users Edge Function) is not switched on yet. See SETUP_STEPS.txt.';
          throw new Error(msg);
        }
        if (data && data.error) throw new Error(data.error);
        return data;
      },
      async uploadPhoto(blob, caption) {
        const c = await sb();
        const path = 'photos/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.jpg';
        chk(await c.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false }));
        const max = chk(await c.from('photos').select('position').order('position', { ascending: false }).limit(1));
        const ins = await c.from('photos').insert({ storage_path: path, caption: caption || '', position: ((max[0] && max[0].position) || 0) + 1 });
        if (ins.error) { await c.storage.from(BUCKET).remove([path]); throw new Error(friendly(ins.error)); }
      },
      async deletePhoto(p) {
        const c = await sb();
        chk(await c.storage.from(BUCKET).remove([p.storage_path]));
        chk(await c.from('photos').delete().eq('id', p.id));
      },
      // Live updates: Realtime postgres_changes (RLS-filtered) + a 30 s safety poll.
      subscribe(cb, onStatus) {
        let timer = null, ch = null, poll = null;
        const fire = () => { clearTimeout(timer); timer = setTimeout(cb, 350); };
        MC.client().then((c) => {
          if (!c) return;
          ch = c.channel('mcrc-live');
          ['readers', 'reader_rounds', 'scores', 'sheets', 'panel', 'criteria', 'event_settings', 'finalization', 'revert_requests', 'photos', 'profiles', 'items', 'rounds', 'districts']
            .forEach((t) => ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, fire));
          ch.subscribe((s) => { if (onStatus) onStatus(s === 'SUBSCRIBED'); });
        });
        poll = setInterval(() => { if (!document.hidden) cb(); }, 30000);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) cb(); });
        return () => { clearInterval(poll); if (ch) ch.unsubscribe(); };
      }
    };
    return api;
  }

  // =====================================================================
  // DEMO backend: in-browser, EXAMPLE data, kept in localStorage so the
  // demo consoles can be tried in several tabs at once (changes sync live).
  // Mirrors the database rules in supabase/03_rpcs.sql.
  // =====================================================================
  function demoApi() {
    const KEY = 'mcrc_demo_state_v3', UKEY = 'mcrc_demo_uid';
    const fail = (m) => { throw new Error(m); };
    const now = () => new Date().toISOString();
    const uid = () => 'x' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    const CRITERIA = ['Were all words read accurately?', 'Were phrases read effectively as complete units?', 'Was punctuation interpreted correctly?',
      'Were all words pronounced distinctly?', 'Were key words emphasized?', 'Was mood or feeling conveyed effectively?', 'Was volume used effectively?',
      'Was pitch used effectively?', 'Was the selection read at an appropriate rate for audience and purpose?',
      'Did the student appear relaxed, confident and able to recover quickly if a mistake was made?'];
    // Demo usernames. Example Judge E is username-only (hidden login email, shown as "none").
    const DEMO_USERNAMES = { 'u-head': 'example.head', 'u-j1': 'example.judge.a', 'u-j2': 'example.judge.b', 'u-j3': 'example.judge.c', 'u-j4': 'example.judge.d', 'u-j5': 'example.judge.e' };
    const COMMENTS = ['EXAMPLE: Clear and confident.', 'EXAMPLE: Lovely expression.', 'EXAMPLE: Watch the pace.', '', '', ''];

    // EXAMPLE placeholder pieces only. The real pieces are uploaded by the Site Admin on the live
    // site and are never in these files.
    function demoPieces() {
      const ph = (n) => ['EXAMPLE placeholder text. The real reading piece is uploaded by the Site Admin on the live site and is never stored in the website files.',
        'Sample reading text, paragraph two. Judges can follow along here while the reader reads aloud, to check accuracy, phrasing and punctuation.',
        'Sample reading text, paragraph three. The panel scrolls on its own, so the score sheet stays where it is.',
        'Sample reading text, paragraph four. ' + n + ' ends here.'].join('\n\n');
      return [{ item_id: 'i1', title: 'EXAMPLE piece for Just Harriet', body: ph('The first example piece'), file_name: 'example-1.docx', updated_at: now() },
        { item_id: 'i2', title: 'EXAMPLE piece: The Kite Festival', body: ph('The second example piece'), file_name: 'example-2.docx', updated_at: now() }];
    }
    function seed(scenario) {
      const P = (id, full_name, email, role) => ({ id, full_name, email, role, username: DEMO_USERNAMES[id] || null, active: true, created_at: now() });
      const profiles = [P('u-admin', 'Example Admin', 'example.admin@example.com', 'site_admin'), P('u-head', 'Example Head Judge', 'example.head.judge@example.com', 'head_judge'),
        P('u-j1', 'Example Judge A', 'example.judge.a@example.com', 'judge'), P('u-j2', 'Example Judge B', 'example.judge.b@example.com', 'judge'),
        P('u-j3', 'Example Judge C', 'example.judge.c@example.com', 'judge'), P('u-j4', 'Example Judge D', 'example.judge.d@example.com', 'judge'),
        P('u-j5', 'Example Judge E', 'example.judge.e@mcrc.local', 'judge')];
      const panel = [{ judge_id: 'u-head', seat: 0 }, { judge_id: 'u-j1', seat: 1 }, { judge_id: 'u-j2', seat: 2 }, { judge_id: 'u-j3', seat: 3 }, { judge_id: 'u-j4', seat: 4 }];
      const schools = [["Example Reader A", "Mt Pleasant Gov't", 4.2], ["Example Reader B", "Dover Gov't", 3.8], ["Example Reader C", "Hillsborough Gov't", 4.7],
        ["Example Reader D", "Harvey Vale Gov't", 3.7], ["Example Reader E", "St Thomas Aquinas Catholic", 3.1], ["Example Reader F", "Our Lady of the Rosary Catholic", 4.55]];
      const readers = schools.map((s, i) => ({ id: 'r' + (i + 1), position: i + 1, student_name: s[0], school: s[1], reading_date: '2026-12-01', district_id: 'd1', _q: s[2] }));
      const items = [{ id: 'i1', title: 'Just Harriet', position: 1 }, { id: 'i2', title: 'EXAMPLE: The Kite Festival', position: 2 }];
      const rounds = [{ number: 1, name: '', default_item_id: 'i1' }, { number: 2, name: '', default_item_id: 'i2' }];
      // every reader reads in every round: entry id e<round>_<reader>, e.g. e2_3 = reader 3 in round 2
      const entries = [];
      rounds.forEach((rd) => readers.forEach((r, i) => entries.push({ id: 'e' + rd.number + '_' + (i + 1), reader_id: r.id, round_no: rd.number, item_id: null, position: i + 1, judging_status: 'not_opened', created_at: now() })));
      const E = (round, ri) => entries.find((e) => e.round_no === round && e.reader_id === readers[ri].id);
      const districts = [{ id: 'd1', name: 'ONE', position: 1 }];
      const criteria = CRITERIA.map((t, i) => ({ id: 'c' + (i + 1), position: i + 1, text: t }));
      const scores = [], sheets = [];
      const val = (r, j, c, rn) => { const n = Math.sin((r + 1) * 12.9898 + (j + 1) * 78.233 + (c + 1) * 37.719 + rn * 4.1414) * 43758.5453; const f = n - Math.floor(n); return Math.max(1, Math.min(5, Math.round(readers[r]._q + (f - 0.5) * 1.6))); };
      const fill = (round, ri, ji, upto, status) => {
        const e = E(round, ri), j = panel[ji].judge_id;
        criteria.forEach((c, ci) => { if (ci < upto) scores.push({ entry_id: e.id, reader_id: e.reader_id, judge_id: j, criterion_id: c.id, score: val(ri, ji, ci, round), comment: COMMENTS[(ri + ji + ci + round) % COMMENTS.length], updated_at: now() }); });
        sheets.push({ entry_id: e.id, reader_id: e.reader_id, judge_id: j, status, turned_in_at: status === 'turned_in' ? now() : null, updated_at: now() });
      };
      let fin = { status: 'open', published_at: null, results: null };
      if (scenario === 'posted' || scenario === 'ready') {
        rounds.forEach((rd) => readers.forEach((r, ri) => { E(rd.number, ri).judging_status = 'closed'; panel.forEach((p, ji) => fill(rd.number, ri, ji, 10, 'turned_in')); }));
      } else { // mid-event: Round 1, readers 1-2 done, reader 3 reading now
        [0, 1].forEach((ri) => { E(1, ri).judging_status = 'closed'; panel.forEach((p, ji) => fill(1, ri, ji, 10, 'turned_in')); });
        E(1, 2).judging_status = 'open';
        fill(1, 2, 0, 10, 'draft'); fill(1, 2, 1, 10, 'draft'); fill(1, 2, 3, 10, 'draft'); fill(1, 2, 2, 8, 'draft');
      }
      readers.forEach((r) => { delete r._q; });
      const pieces = demoPieces();
      const st = { v: 3, pieces, scenario: scenario || 'mid', profiles, panel, readers, entries, criteria, scores, sheets, items, rounds, districts,
        event: { event_date: '2026-12-01', start_time: '09:00' }, final: fin, requests: [], photos: [], audit: [] };
      relabel(st);
      if (scenario === 'posted') publish(st, 'u-head');
      return st;
    }
    // Same as the district label trigger in 08_setup.sql.
    function relabel(s) {
      s.readers.forEach((r) => { const d = s.districts.find((x) => x.id === r.district_id); r.district = d ? d.name : ''; });
    }
    function publish(st, by) {
      const rk = MC.ranking(st.readers.filter((r) => st.entries.some((e) => e.reader_id === r.id)), st.panel, st.scores, st.criteria);
      st.final = { status: 'published', published_at: now(), published_by: by, results: rk.map((x) => ({ place: x.place, name: x.reader.student_name, school: x.reader.school, total: x.total })) };
    }
    const params = new URLSearchParams(location.search);
    let st;
    function load() {
      try { st = JSON.parse(localStorage.getItem(KEY)); } catch (e) { st = null; }
      if (!st || st.v !== 3) { st = seed('mid'); save(true); return; }
      if (!st.pieces) { st.pieces = demoPieces(); save(true); } // demo saved before reading pieces existed
      if (st.profiles.some((p) => p.username === undefined)) { // demo saved before usernames existed
        st.profiles.forEach((p) => { if (p.username === undefined) p.username = DEMO_USERNAMES[p.id] || null; if (p.id === 'u-j5' && p.username) p.email = p.username + '@mcrc.local'; });
        save(true);
      }
    }
    const listeners = new Set();
    function save(quiet) { relabel(st); localStorage.setItem(KEY, JSON.stringify(st)); if (!quiet) setTimeout(() => listeners.forEach((f) => f()), 0); }
    if (params.get('scenario')) { st = seed(params.get('scenario')); save(true); } else load();
    window.addEventListener('storage', (e) => { if (e.key === KEY) { load(); listeners.forEach((f) => f()); } });

    const meId = () => sessionStorage.getItem(UKEY);
    const me = () => st.profiles.find((p) => p.id === meId() && p.active && p.role) || null;
    const role = () => (me() ? me().role : null);
    const isAdmin = () => role() === 'site_admin', isHead = () => role() === 'head_judge';
    const onPanel = (id) => { const p = st.profiles.find((x) => x.id === id); return !!(p && p.active && st.panel.some((x) => x.judge_id === id)); };
    const published = () => st.final.status === 'published';
    const reader = (id) => st.readers.find((r) => r.id === id) || fail('That reader no longer exists.');
    const entry = (id) => st.entries.find((e) => e.id === id) || fail('That reader is no longer in this round.');
    const entryWritable = (id) => {
      const e = entry(id);
      if (e.judging_status === 'not_opened') fail('The Head Judge has not opened judging for this reader yet.');
      if (e.judging_status === 'closed') fail('Judging is closed for this reader. Ask the Head Judge to open judging again if you need to finish or change this sheet.');
      return e;
    };
    // Same unlock rule as _piece_unlocked() in 11_reading_pieces.sql
    const defItem = (n) => (st.rounds.find((r) => r.number === n) || {}).default_item_id || null;
    const pieceUnlocked = (item) => st.entries.some((e) => e.judging_status !== 'not_opened' && ((e.item_id || defItem(e.round_no)) === item || defItem(e.round_no) === item));
    function piecesFor(m) {
      if (!m || ['judge', 'head_judge', 'site_admin'].indexOf(m.role) === -1) return [];
      return st.items.slice().sort(byPos).map((i) => {
        const p = (st.pieces || []).find((x) => x.item_id === i.id); const un = pieceUnlocked(i.id);
        const rounds = Array.from(new Set(st.rounds.filter((r) => r.default_item_id === i.id).map((r) => r.number).concat(st.entries.filter((e) => e.item_id === i.id).map((e) => e.round_no)))).sort((a, b) => a - b);
        return { item_id: i.id, item_title: i.title, title: p && (un || m.role === 'site_admin') ? p.title : '', word_count: p ? p.body.split(/\s+/).filter(Boolean).length : 0,
          has_piece: !!p, unlocked: un, rounds, body: p && un ? p.body : null, updated_at: p ? p.updated_at : null };
      });
    }
    const rlabel = (n) => { const r = st.rounds.find((x) => x.number === n); return (r && String(r.name || '').trim()) || 'Round ' + n; };
    const entryLabel = (e) => ((st.readers.find((r) => r.id === e.reader_id) || {}).student_name || '') + ' (' + rlabel(e.round_no) + ')';
    const nextPos = (round) => Math.max(0, ...st.entries.filter((e) => e.round_no === round).map((e) => e.position)) + 1;
    const log = (action, detail) => st.audit.push({ actor: meId(), action, detail, at: now() });
    const clone = (x) => JSON.parse(JSON.stringify(x));

    const api = {
      demo: true,
      demoAccounts: () => st.profiles.filter((p) => p.role && p.active).map((p) => ({ id: p.id, name: p.full_name, role: p.role, email: p.email, seat: (st.panel.find((x) => x.judge_id === p.id) || {}).seat })),
      demoSignInAs(id) { sessionStorage.setItem(UKEY, id); return api.me(); },
      resetDemo() { localStorage.removeItem(KEY); },
      async signIn(login) {
        const v = String(login || '').trim().toLowerCase();
        const p = v.includes('@') ? st.profiles.find((x) => (x.email || '').toLowerCase() === v) : st.profiles.find((x) => x.username && x.username === v);
        if (!p || !p.active || !p.role) fail('That username or email and password do not match. In demo mode, pick one of the example accounts below.');
        sessionStorage.setItem(UKEY, p.id); return clone(p);
      },
      async signOut() { sessionStorage.removeItem(UKEY); },
      async me() { const m = me(); return m ? clone(m) : null; },
      async changePassword() { /* demo: nothing to do */ },
      async changeEmail(email) {
        const m = me(); const e = String(email).trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) fail('Type a valid email address.');
        if (MC.isHiddenEmail(e)) fail('Emails ending in @mcrc.local are reserved.');
        if (st.profiles.some((p) => p.id !== m.id && (p.email || '').toLowerCase() === e)) fail('Another account already uses that email.');
        st.profiles.find((p) => p.id === m.id).email = e; save(); return { pending: false };
      },
      async session() { return me() ? { demo: true } : null; },
      async loadAll() {
        const m = me(); if (!m) return null;
        const mgr = m.role === 'site_admin' || m.role === 'head_judge';
        const mine = (x) => mgr || x.judge_id === m.id;
        return addEntries(clone({
          me: m,
          profiles: m.role === 'site_admin' ? st.profiles : m.role === 'head_judge' ? st.profiles.filter((p) => p.id === m.id || p.role === 'judge' || p.role === 'head_judge') : [m],
          panel: st.panel.slice().sort((a, b) => a.seat - b.seat), readers: st.readers.slice().sort(byPos), criteria: st.criteria.slice().sort(byPos),
          scores: st.scores.filter(mine), sheets: st.sheets.filter(mine), event: st.event, final: st.final,
          requests: mgr ? st.requests : [], photos: st.photos,
          items: st.items.slice().sort(byPos), rounds: st.rounds.slice().sort((a, b) => a.number - b.number), districts: st.districts.slice().sort(byPos),
          pieces: piecesFor(m)
        }), clone(st.entries));
      },
      // ---- Reading pieces; mirrors 11_reading_pieces.sql ----
      async setReadingPiece(item, title, body, fileName) {
        if (!isAdmin()) fail('Only the Site Admin can upload reading pieces.');
        if (!st.items.some((x) => x.id === item)) fail('That item no longer exists.');
        const b = String(body || '').replace(/\r\n/g, '\n').trim(); if (!b) fail('The file has no text in it.');
        if (b.length > 100000) fail('The piece is too long (more than 100,000 characters).');
        st.pieces = st.pieces.filter((x) => x.item_id !== item);
        st.pieces.push({ item_id: item, title: String(title || '').trim().slice(0, 200), body: b, file_name: String(fileName || '').slice(0, 200), updated_at: now() });
        log('set_reading_piece', { item }); save(); return { ok: true, word_count: b.split(/\s+/).length };
      },
      async removeReadingPiece(item) {
        if (!isAdmin()) fail('Only the Site Admin can remove reading pieces.');
        if (!st.pieces.some((x) => x.item_id === item)) fail('There is no reading piece for that item.');
        st.pieces = st.pieces.filter((x) => x.item_id !== item); log('remove_reading_piece', { item }); save();
      },
      async publicLanding() {
        return clone({ event_date: st.event.event_date, start_time: st.event.start_time, published: published(), published_at: published() ? st.final.published_at : null,
          results: published() ? st.final.results : [], photos: st.photos.map((p) => ({ url: p.url, caption: p.caption })) });
      },
      // Mirrors _entry_write_check() in 12_closed_round_guard.sql: scores change only while judging is open.
      async saveScores(eid, items) {
        const m = me(); if (!m || !onPanel(m.id)) fail('Only judges on the panel can score.');
        if (published()) fail('Results have been posted, so scores are locked.');
        entryWritable(eid); const e = entry(eid);
        const sh = st.sheets.find((s) => s.entry_id === eid && s.judge_id === m.id);
        if (sh && sh.status === 'turned_in') fail('You have already turned in this sheet. Ask the Head Judge to reopen it.');
        items.forEach((it) => {
          if (!st.criteria.some((c) => c.id === it.criterion_id)) return;
          const sc = it.score == null || it.score === '' ? null : +it.score; if (sc != null && (sc < 1 || sc > 5)) fail('Scores must be 1 to 5.');
          let row = st.scores.find((s) => s.entry_id === eid && s.judge_id === m.id && s.criterion_id === it.criterion_id);
          if (!row) { row = { entry_id: eid, reader_id: e.reader_id, judge_id: m.id, criterion_id: it.criterion_id }; st.scores.push(row); }
          row.score = sc; row.comment = String(it.comment || '').slice(0, 1000); row.updated_at = now();
        });
        if (!sh) st.sheets.push({ entry_id: eid, reader_id: e.reader_id, judge_id: m.id, status: 'draft', updated_at: now() }); else sh.updated_at = now();
        save(); return { saved: items.length };
      },
      async turnIn(eid) {
        const m = me(); if (!m || !onPanel(m.id)) fail('Only judges on the panel can score.');
        if (published()) fail('Results have been posted, so scores are locked.');
        entryWritable(eid); const e = entry(eid);
        if (st.sheets.some((s) => s.entry_id === eid && s.judge_id === m.id && s.status === 'turned_in')) fail('You have already turned in this sheet.');
        const missing = st.criteria.filter((c) => !st.scores.some((s) => s.entry_id === eid && s.judge_id === m.id && s.criterion_id === c.id && s.score != null)).length;
        if (missing) fail('Please score every criterion before you finalize (' + missing + ' still unscored).');
        let sh = st.sheets.find((s) => s.entry_id === eid && s.judge_id === m.id);
        if (!sh) { sh = { entry_id: eid, reader_id: e.reader_id, judge_id: m.id }; st.sheets.push(sh); }
        sh.status = 'turned_in'; sh.turned_in_at = now(); log('turn_in_sheet', { entry: eid }); save();
      },
      async reopenSheet(eid, jid) {
        if (!(isHead() || isAdmin())) fail('Only the Head Judge can reopen a score sheet.');
        if (published()) fail('Results are posted. Ask the Site Admin to revert the finalization first.');
        const sh = st.sheets.find((s) => s.entry_id === eid && s.judge_id === jid && s.status === 'turned_in');
        if (!sh) fail('That sheet is not turned in, so there is nothing to reopen.');
        sh.status = 'draft'; sh.reopened_at = now(); log('reopen_sheet', { entry: eid, judge: jid }); save();
      },
      async openEntry(eid, closeCurrent) {
        if (!isHead()) fail('Only the Head Judge can open judging.');
        if (published()) fail('Results are posted, so judging is closed.');
        const e = entry(eid); const cur = st.entries.find((x) => x.judging_status === 'open' && x.id !== eid);
        if (cur) { if (!closeCurrent) fail('Judging is still open for ' + entryLabel(cur) + '. Close it first.'); cur.judging_status = 'closed'; cur.closed_at = now(); }
        e.judging_status = 'open'; e.opened_at = now(); log('open_reader', { entry: eid }); save();
      },
      async closeEntry(eid) {
        if (!isHead()) fail('Only the Head Judge can close judging.');
        const e = entry(eid); if (e.judging_status !== 'open') fail('That reader is not open.');
        e.judging_status = 'closed'; e.closed_at = now(); save();
      },
      async setStartTime(t) { if (!(isHead() || isAdmin())) fail('Only the Head Judge or Site Admin can set the start time.'); st.event.start_time = t || null; save(); },
      async addToPanel(jid) {
        if (!isAdmin()) fail('Only the Site Admin can add judges to the panel.');
        const p = st.profiles.find((x) => x.id === jid); if (!p || p.role !== 'judge') fail('Pick an account with the Judge role.');
        if (!p.active) fail('That account is deactivated.');
        if (st.panel.some((x) => x.judge_id === jid)) fail('That judge is already on the panel.');
        st.panel.push({ judge_id: jid, seat: Math.max(0, ...st.panel.map((x) => x.seat)) + 1 }); save();
      },
      async removeFromPanel(jid) {
        if (!isAdmin()) fail('Only the Site Admin can remove judges from the panel.');
        const p = st.profiles.find((x) => x.id === jid); if (p && p.role === 'head_judge') fail('The Head Judge is always on the panel and cannot be removed.');
        const n = st.panel.length; st.panel = st.panel.filter((x) => x.judge_id !== jid); if (st.panel.length === n) fail('That judge is not on the panel.'); save();
      },
      async substituteReader(rid, name, school, clear) {
        if (!isAdmin()) fail('Only the Site Admin can substitute a reader.');
        if (published()) fail('Results are posted. Revert the finalization before changing readers.');
        if (!String(name || '').trim()) fail('Type the new reader\'s name.');
        const n = st.scores.filter((s) => s.reader_id === rid).length;
        if (n && !clear) fail('This reader already has ' + n + ' scores. Confirm to clear them.');
        const r = reader(rid);
        st.scores = st.scores.filter((s) => s.reader_id !== rid); st.sheets = st.sheets.filter((s) => s.reader_id !== rid);
        r.student_name = name.trim(); if (school) r.school = school;
        st.entries.forEach((e) => { if (e.reader_id === rid) { e.judging_status = 'not_opened'; e.opened_at = null; e.closed_at = null; } }); save();
      },
      async finalize() {
        if (!isHead()) fail('Only the Head Judge can finalize and publish results.');
        if (published()) fail('Results are already posted.');
        if (!st.entries.length) fail('There are no readers.');
        const notClosed = st.entries.filter((e) => e.judging_status !== 'closed').length;
        if (notClosed) fail('Close judging for every reader in every round first (' + notClosed + ' not closed).');
        let missing = 0;
        st.entries.forEach((e) => st.panel.forEach((p) => {
          const sh = st.sheets.find((s) => s.entry_id === e.id && s.judge_id === p.judge_id && s.status === 'turned_in');
          const full = st.criteria.every((c) => st.scores.some((s) => s.entry_id === e.id && s.judge_id === p.judge_id && s.criterion_id === c.id && s.score != null));
          if (!sh || !full) missing++;
        }));
        if (missing) fail('Some score sheets are not turned in or not complete (' + missing + ' missing).');
        publish(st, meId()); log('finalize_results', {}); save(); return st.final.results;
      },
      async requestRevert(reason) {
        if (!isHead()) fail('Only the Head Judge can request a revert.');
        if (!published()) fail('Results are not posted, so there is nothing to revert.');
        if (!String(reason || '').trim()) fail('Please give a reason.');
        st.requests.push({ id: uid(), requested_by: meId(), reason: reason.trim(), status: 'pending', created_at: now() }); save();
      },
      async decideRevert(id, approve, note) {
        if (!isAdmin()) fail('Only the Site Admin can revert a finalization.');
        const r = st.requests.find((x) => x.id === id && x.status === 'pending'); if (!r) fail('That request was already handled.');
        r.status = approve ? 'approved' : 'declined'; r.decided_at = now(); r.decision_note = note || '';
        if (approve) { st.final = { status: 'open', results: null, published_at: null, reverted_at: now() }; st.requests.forEach((x) => { if (x.status === 'pending') { x.status = 'approved'; x.decision_note = 'Handled with another request'; } }); }
        save();
      },
      async saveReader(r) {
        if (!isAdmin()) fail('Only the Site Admin can change readers.');
        if (!String(r.student_name || '').trim()) fail('Type the student\'s name.');
        const row = { student_name: r.student_name.trim(), school: r.school || '', reading_date: r.reading_date || null };
        if (r.id) { Object.assign(reader(r.id), row); if (r.rounds) await api.setReaderRounds(r.id, r.district_id || null, r.rounds, false); save(); return; }
        const id = uid();
        st.readers.push(Object.assign({ id, position: Math.max(0, ...st.readers.map((x) => x.position)) + 1, district_id: r.district_id || null }, row));
        st.rounds.forEach((rd) => st.entries.push({ id: uid(), reader_id: id, round_no: rd.number, item_id: null, position: nextPos(rd.number), judging_status: 'not_opened', created_at: now() }));
        if (r.rounds) await api.setReaderRounds(id, r.district_id || null, r.rounds, false);
        save();
      },
      // ---- Competition setup (Head Judge or Site Admin); mirrors setup_change() in 08_setup.sql ----
      async setupChange(action, a) {
        if (!(isAdmin() || isHead())) fail('Only the Head Judge or the Site Admin can change the competition setup.');
        a = a || {};
        const rl = (n) => { const r = st.rounds.find((x) => x.number === n); return (r && String(r.name || '').trim()) || 'Round ' + n; };
        const txt = (k, max, what) => { const v = String(a[k] || '').trim(); if (!v || v.length > max) fail('Type the ' + what + ' (up to ' + max + ' characters).'); return v; };
        const next = (l) => Math.max(0, ...l.map((x) => x.position)) + 1;
        let id = null;
        if (action === 'add_item' || action === 'rename_item') {
          const v = txt('title', 200, 'item title');
          if (st.items.some((x) => x.title.toLowerCase() === v.toLowerCase() && x.id !== a.id)) fail('There is already an item called "' + v + '".');
          if (action === 'add_item') { id = uid(); st.items.push({ id, title: v, position: next(st.items) }); st.rounds.forEach((r) => { if (!r.default_item_id) r.default_item_id = id; }); }
          else (st.items.find((x) => x.id === a.id) || fail('That item no longer exists.')).title = v;
        } else if (action === 'remove_item') {
          const it = st.items.find((x) => x.id === a.id) || fail('That item no longer exists.');
          const n = new Set(st.entries.filter((e) => e.item_id === it.id).map((e) => e.reader_id)).size;
          if (n) fail('"' + it.title + '" is set for ' + n + ' reader(s). Change them to another item first.');
          const rd = st.rounds.find((r) => r.default_item_id === it.id);
          if (rd) fail('"' + it.title + '" is the default item for ' + rl(rd.number) + '. Pick another default first.');
          st.items = st.items.filter((x) => x !== it); st.pieces = (st.pieces || []).filter((x) => x.item_id !== it.id);
        } else if (action === 'set_round_count') {
          const n = +a.count; if (!(n >= 1 && n <= 20)) fail('Pick between 1 and 20 rounds.');
          const mx = Math.max(0, ...st.rounds.map((r) => r.number));
          if (n < mx) {
            const gone = st.entries.filter((e) => e.round_no > n);
            const scored = gone.filter((e) => st.scores.some((s) => s.entry_id === e.id) || st.sheets.some((s) => s.entry_id === e.id)).map((e) => e.round_no);
            if (scored.length) fail(rl(Math.min(...scored)) + " already has scores, so it can't be removed.");
            const open = gone.find((e) => e.judging_status === 'open'); if (open) fail('Judging is open in ' + rl(open.round_no) + '. Close it first.');
            st.entries = st.entries.filter((e) => e.round_no <= n); st.rounds = st.rounds.filter((r) => r.number <= n);
          } else if (n > mx) {
            const last = st.rounds.slice().sort((x, y) => y.number - x.number)[0];
            const rs = st.readers.slice().sort(byPos);
            for (let i = mx + 1; i <= n; i++) {
              st.rounds.push({ number: i, name: '', default_item_id: last ? last.default_item_id : null });
              rs.forEach((r, k) => st.entries.push({ id: uid(), reader_id: r.id, round_no: i, item_id: null, position: k + 1, judging_status: 'not_opened', created_at: now() }));
            }
          }
        } else if (action === 'set_round') {
          const r = st.rounds.find((x) => x.number === +a.number) || fail('That round does not exist.');
          if ('name' in a) { const v = String(a.name || '').trim(); if (v.length > 40) fail('Keep the round name to 40 characters.'); r.name = v; }
          if ('default_item_id' in a) { if (a.default_item_id && !st.items.some((x) => x.id === a.default_item_id)) fail('That item no longer exists.'); r.default_item_id = a.default_item_id || null; }
        } else if (action === 'add_district' || action === 'rename_district') {
          const v = txt('name', 40, 'district name');
          if (st.districts.some((x) => x.name.toLowerCase() === v.toLowerCase() && x.id !== a.id)) fail('There is already a district called "' + v + '".');
          if (action === 'add_district') { id = uid(); st.districts.push({ id, name: v, position: next(st.districts) }); }
          else (st.districts.find((x) => x.id === a.id) || fail('That district no longer exists.')).name = v;
        } else if (action === 'remove_district') {
          const d = st.districts.find((x) => x.id === a.id) || fail('That district no longer exists.');
          const n = st.readers.filter((r) => r.district_id === d.id).length;
          if (n) fail(d.name + ' has ' + n + ' reader(s). Move them to another district first.');
          st.districts = st.districts.filter((x) => x !== d);
        } else fail('Unknown setup change.');
        log('setup_' + action, a); save(); return { ok: true, id };
      },
      // Mirrors set_reader_rounds() in 10_multi_round.sql.
      async setReaderRounds(rid, district, rounds, clear) {
        if (!(isAdmin() || isHead())) fail('Only the Head Judge or the Site Admin can change the competition setup.');
        const r = reader(rid);
        if (district && !st.districts.some((x) => x.id === district)) fail('That district no longer exists.');
        (rounds || []).forEach((x) => {
          if (!st.rounds.some((rd) => rd.number === +x.round_no)) fail('That round does not exist.');
          if (x.item_id && !st.items.some((i) => i.id === x.item_id)) fail('That item no longer exists.');
        });
        const keep = (rounds || []).map((x) => +x.round_no);
        if (!keep.length) fail('Tick at least one round for ' + r.student_name + '.');
        const gone = st.entries.filter((e) => e.reader_id === rid && !keep.includes(e.round_no));
        const open = gone.filter((e) => e.judging_status === 'open');
        if (open.length) fail('Judging is open for ' + r.student_name + ' in ' + open.map((e) => rlabel(e.round_no)).join(', ') + '. Close it first.');
        const ids = new Set(gone.map((e) => e.id));
        let n = st.scores.filter((s) => ids.has(s.entry_id)).length; if (!n) n = st.sheets.filter((s) => ids.has(s.entry_id)).length;
        const lbl = Array.from(new Set(gone.filter((e) => st.scores.some((s) => s.entry_id === e.id) || st.sheets.some((s) => s.entry_id === e.id)).map((e) => e.round_no))).sort().map(rlabel).join(', ');
        if (n && published()) fail('Results are posted. Revert the finalization before taking ' + r.student_name + ' out of ' + lbl + '.');
        if (n && !clear) fail(r.student_name + ' already has ' + n + ' saved score(s) in ' + lbl + '. Confirm to clear them.');
        st.entries = st.entries.filter((e) => !ids.has(e.id)); st.scores = st.scores.filter((s) => !ids.has(s.entry_id)); st.sheets = st.sheets.filter((s) => !ids.has(s.entry_id));
        let added = 0;
        rounds.forEach((x) => {
          const e = st.entries.find((y) => y.reader_id === rid && y.round_no === +x.round_no);
          if (e) e.item_id = x.item_id || null;
          else { st.entries.push({ id: uid(), reader_id: rid, round_no: +x.round_no, item_id: x.item_id || null, position: nextPos(+x.round_no), judging_status: 'not_opened', created_at: now() }); added++; }
        });
        r.district_id = district || null;
        log('set_reader_rounds', { reader: rid, rounds }); save(); return { added, removed: ids.size };
      },
      async moveEntry(eid, to) {
        if (!(isAdmin() || isHead())) fail('Only the Head Judge or the Site Admin can change the competition setup.');
        const e = entry(eid);
        const rest = st.entries.filter((x) => x.round_no === e.round_no && x !== e).sort(byPos);
        to = Math.max(1, Math.min(+to || 1, rest.length + 1));
        rest.splice(to - 1, 0, e); rest.forEach((x, i) => { x.position = i + 1; });
        log('move_entry', { entry: eid, to }); save();
      },
      async deleteReader(id) {
        if (!isAdmin()) fail('Only the Site Admin can remove readers.');
        st.readers = st.readers.filter((r) => r.id !== id); st.entries = st.entries.filter((e) => e.reader_id !== id);
        st.scores = st.scores.filter((s) => s.reader_id !== id); st.sheets = st.sheets.filter((s) => s.reader_id !== id); save();
      },
      async swapPositions(table, a, b) {
        if (!isAdmin()) fail('Only the Site Admin can reorder.');
        const list = table === 'readers' ? st.readers : st.criteria;
        const A = list.find((x) => x.id === a.id), B = list.find((x) => x.id === b.id); const p = A.position; A.position = B.position; B.position = p; save();
      },
      async addCriterion(text) { if (!isAdmin()) fail('Only the Site Admin can change the score sheet.'); st.criteria.push({ id: uid(), text, position: Math.max(0, ...st.criteria.map((c) => c.position)) + 1 }); save(); },
      async updateCriterion(id, text) { if (!isAdmin()) fail('Only the Site Admin can change the score sheet.'); st.criteria.find((c) => c.id === id).text = text; save(); },
      async deleteCriterion(id) { if (!isAdmin()) fail('Only the Site Admin can change the score sheet.'); st.criteria = st.criteria.filter((c) => c.id !== id); st.scores = st.scores.filter((s) => s.criterion_id !== id); save(); },
      async updateProfile(id, patch) {
        if (!isAdmin()) fail('Only the Site Admin can change accounts.');
        const p = st.profiles.find((x) => x.id === id);
        if (id === meId() && ((patch.role && patch.role !== p.role) || patch.active === false)) fail('You cannot change your own role or deactivate your own account.');
        if (patch.role && patch.role !== p.role && patch.role !== 'judge' && st.profiles.some((x) => x.role === patch.role && x.id !== id)) fail(patch.role === 'site_admin' ? 'There is already a Site Admin.' : 'There is already a Head Judge. Change their role first.');
        Object.assign(p, patch);
        if (p.role === 'head_judge') { st.panel = st.panel.filter((x) => x.seat !== 0 && x.judge_id !== id); st.panel.push({ judge_id: id, seat: 0 }); }
        else if (p.role !== 'judge') st.panel = st.panel.filter((x) => x.judge_id !== id);
        else { const s = st.panel.find((x) => x.judge_id === id); if (s && s.seat === 0) st.panel = st.panel.filter((x) => x.judge_id !== id); }
        save();
      },
      async adminUsers(action, b) {
        if (!isAdmin()) fail('Only the Site Admin can manage accounts.');
        // Mirrors supabase/functions/admin-users/index.ts (usernames, hidden <username>@mcrc.local emails).
        const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/, USERNAME_MSG = 'Usernames use 3 to 30 lowercase letters, numbers, dots, dashes or underscores (no spaces).';
        const hidden = (u) => u + '@' + MC.HIDDEN_EMAIL_DOMAIN;
        const emailTaken = (e, not) => st.profiles.some((x) => x.id !== not && (x.email || '').toLowerCase() === e);
        const userTaken = (u, not) => st.profiles.some((x) => x.id !== not && x.username === u);
        if (action === 'create_user') {
          const u = MC.normUsername(b.username); let e = String(b.email || '').trim().toLowerCase();
          if (!u && !e) fail('Type a username or an email (or both).');
          if (u && !MC.USERNAME_RE.test(u)) fail(USERNAME_MSG);
          if (e && !EMAIL_RE.test(e)) fail('Type a valid email address.');
          if (e && MC.isHiddenEmail(e)) fail('Emails ending in @mcrc.local are reserved. Leave the email empty instead.');
          if ((b.password || '').length < 8) fail('The password must be at least 8 characters.');
          if (b.role !== 'judge' && st.profiles.some((p) => p.role === b.role)) fail(b.role === 'site_admin' ? 'There is already a Site Admin.' : 'There is already a Head Judge.');
          if (u && (userTaken(u) || emailTaken(hidden(u)))) fail('That username is already taken. Pick another one.');
          if (e && emailTaken(e)) fail('Another account already uses that email.');
          const real = !!e; if (!e) e = hidden(u);
          const id = uid(); st.profiles.push({ id, full_name: b.full_name, email: e, username: u || null, role: b.role, active: true, created_at: now() });
          if (b.role === 'head_judge') st.panel.push({ judge_id: id, seat: 0 });
          if (b.role === 'judge' && b.add_to_panel) st.panel.push({ judge_id: id, seat: Math.max(0, ...st.panel.map((x) => x.seat)) + 1 });
          save(); return { ok: true, id, email_sent: real && b.send_email !== false };
        }
        const p = st.profiles.find((x) => x.id === b.user_id) || fail('Unknown account.');
        if (action === 'update_email') {
          let e = String(b.email || '').trim().toLowerCase();
          if (!e) { if (!p.username) fail('This account has no username, so it needs an email to sign in. Set a username first.'); e = hidden(p.username); }
          else {
            if (!EMAIL_RE.test(e)) fail('Type a valid email address.');
            if (MC.isHiddenEmail(e)) fail('Emails ending in @mcrc.local are reserved. Leave the email empty instead.');
          }
          if (emailTaken(e, p.id)) fail('Another account already uses that email.');
          p.email = e; save(); return { ok: true };
        }
        if (action === 'set_username') {
          const u = MC.normUsername(b.username);
          if (u && !MC.USERNAME_RE.test(u)) fail(USERNAME_MSG);
          if ((p.username || '') === u) return { ok: true };
          const hid = MC.isHiddenEmail(p.email);
          if (!u && hid) fail('This account has no email, so it needs a username to sign in. Give it an email first.');
          if (u && (userTaken(u, p.id) || emailTaken(hidden(u), p.id))) fail('That username is already taken. Pick another one.');
          p.username = u || null; if (hid) p.email = hidden(u); save(); return { ok: true };
        }
        if (action === 'reset_password') { if ((b.password || '').length < 8) fail('The password must be at least 8 characters.'); return { ok: true, email_sent: !MC.isHiddenEmail(p.email) && b.send_email !== false }; }
        if (action === 'set_active') { if (p.id === meId()) fail('You cannot deactivate your own account.'); p.active = !!b.active; save(); return { ok: true }; }
        if (action === 'delete_user') {
          if (p.id === meId()) fail('You cannot delete your own account.');
          if (p.role === 'head_judge') fail('Give the Head Judge role to someone else before deleting this account.');
          st.profiles = st.profiles.filter((x) => x.id !== p.id); st.panel = st.panel.filter((x) => x.judge_id !== p.id);
          st.scores = st.scores.filter((x) => x.judge_id !== p.id); st.sheets = st.sheets.filter((x) => x.judge_id !== p.id); save(); return { ok: true };
        }
        fail('Unknown action.');
      },
      async uploadPhoto(blob, caption) {
        if (!isAdmin()) fail('Only the Site Admin can add photos.');
        const url = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
        st.photos.push({ id: uid(), storage_path: 'photos/demo.jpg', caption: caption || '', position: st.photos.length + 1, url });
        try { save(); } catch (e) { st.photos.pop(); fail('The demo can only hold a few photos on this device.'); }
      },
      async deletePhoto(p) { if (!isAdmin()) fail('Only the Site Admin can remove photos.'); st.photos = st.photos.filter((x) => x.id !== p.id); save(); },
      subscribe(cb, onStatus) { listeners.add(cb); if (onStatus) setTimeout(() => onStatus(true), 0); return () => listeners.delete(cb); }
    };
    return api;
  }

  MC.api = MC.demo ? demoApi() : supaApi();
})();
