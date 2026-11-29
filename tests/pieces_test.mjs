// Reading pieces (supabase/11_reading_pieces.sql) on PGlite: nobody reads the table directly,
// anon gets nothing, the text comes back only to Judge / Head Judge / Site Admin and only after
// the Head Judge has opened judging in a round that reads that Item; Site Admin-only upload.
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const S = '../supabase/';
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  PASS', m); } else { fail++; console.log('  FAIL', m); } };
async function as(uid, fn, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${uid || ''}',false);`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const q = async (sql, p) => (await db.query(sql, p)).rows;
const err = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };
const run = async (f) => db.exec(fs.readFileSync(S + f + '.sql', 'utf8'));
await db.exec(fs.readFileSync('supabase_shim.sql', 'utf8'));
for (const f of ['01_schema', '02_rls', '03_rpcs', '04_realtime', '05_storage', '07_email_sync', '08_setup', '09_usernames', 'seed_readers', '10_multi_round']) await run(f);
const mk = async (email, role, name) => (await q(`insert into auth.users (email, raw_user_meta_data, raw_app_meta_data) values ($1,$2,$3) returning id`, [email, { full_name: name }, role ? { role } : {}]))[0].id;
const A = await mk('admin@x.test', 'site_admin', 'Admin'), H = await mk('head@x.test', 'head_judge', 'Head');
const J1 = await mk('j1@x.test', 'judge', 'Judge One'), NOROLE = await mk('nobody@x.test', null, 'No Role');
let NARR, NEWS, POEM;
await as(A, async () => {
  await q('select add_to_panel($1)', [J1]);
  NARR = (await q("select setup_change('add_item', '{\"title\":\"Narrative\"}') v"))[0].v.id;
  NEWS = (await q("select setup_change('add_item', '{\"title\":\"News Item\"}') v"))[0].v.id;
  POEM = (await q("select setup_change('add_item', '{\"title\":\"Poem\"}') v"))[0].v.id;
  await q("select setup_change('set_round_count', '{\"count\":2}')");
  await q("select setup_change('set_round', $1)", [{ number: 1, default_item_id: NARR }]);
  await q("select setup_change('set_round', $1)", [{ number: 2, default_item_id: NEWS }]);
});
await run('11_reading_pieces'); await run('11_reading_pieces');
ok(true, '11_reading_pieces.sql ran twice (idempotent)');
const SECRET1 = 'TEST-ONLY narrative words one two three', SECRET2 = 'TEST-ONLY news words';

// ---- upload: Site Admin only ----
for (const [who, uid] of [['judge', J1], ['head judge', H], ['no-role account', NOROLE]]) {
  ok(!!(await as(uid, () => err(() => q('select set_reading_piece($1,$2,$3)', [NARR, 'x', 'y'])))), who + ' cannot upload a piece');
}
ok(!!(await as(null, () => err(() => q('select set_reading_piece($1,$2,$3)', [NARR, 'x', 'y'])), 'anon')), 'anon cannot upload a piece');
await as(A, async () => {
  const r = (await q('select set_reading_piece($1,$2,$3,$4) v', [NARR, 'Example Narrative', SECRET1 + '\r\n\r\nmore', 'n.docx']))[0].v;
  ok(r.word_count === 7, 'admin upload returns the word count: ' + r.word_count);
  await q('select set_reading_piece($1,$2,$3)', [NEWS, 'Example News', SECRET2]);
  ok(!!(await err(() => q('select set_reading_piece($1,$2,$3)', [POEM, 't', '   ']))), 'an empty piece is refused');
});
ok((await q('select count(*)::int n from reading_pieces'))[0].n === 2, 'two pieces stored');
ok((await q("select count(*)::int n from audit_log where detail::text like '%TEST-ONLY%'"))[0].n === 0, 'the audit log never holds the text');

// ---- nobody reads the table directly ----
for (const [who, uid] of [['judge', J1], ['head judge', H], ['site admin', A]]) {
  const e = await as(uid, () => err(() => q('select * from reading_pieces')));
  ok(!!e, who + ' cannot select from reading_pieces directly');
}
ok(!!(await as(null, () => err(() => q('select * from reading_pieces')), 'anon')), 'anon cannot select from reading_pieces');
ok(!!(await as(null, () => err(() => q('select get_reading_pieces()')), 'anon')), 'anon cannot call get_reading_pieces');
ok(!!(await as(NOROLE, () => err(() => q('select get_reading_pieces()')))), 'an account with no role cannot call get_reading_pieces');
ok(!(await q("select count(*)::int n from pg_publication_tables where tablename='reading_pieces'"))[0].n, 'reading_pieces is not broadcast by Realtime');

const get = (uid) => as(uid, async () => (await q('select get_reading_pieces() v'))[0].v);
const by = (rows, id) => rows.find((r) => r.item_id === id);
// ---- before judging opens: locked for everyone, titles only ----
for (const [who, uid] of [['judge', J1], ['head judge', H], ['site admin', A]]) {
  const r = await get(uid);
  ok(r.length === 4 && r.every((x) => x.body === null && !x.unlocked), who + ': before judging opens every piece is locked and has no text');
  ok(by(r, NARR).has_piece && by(r, NARR).word_count === 7 && !by(r, POEM).has_piece, who + ': sees word count and uploaded yes/no');
  ok(by(r, NARR).title === (uid === A ? 'Example Narrative' : ''), who + (uid === A ? ': Site Admin sees the piece title (for the upload card)' : ': the piece title is hidden until it unlocks'));
  ok(JSON.stringify(by(r, NARR).rounds) === '[1]' && JSON.stringify(by(r, NEWS).rounds) === '[2]', who + ': each piece names its round');
}
// ---- open Round 1 reader 1: Narrative unlocks, News stays locked ----
const E = async (round) => (await q('select id, reader_id from reader_rounds where round_no=$1 order by position', [round]));
const e1 = await E(1), e2 = await E(2);
await as(H, () => q('select open_entry($1)', [e1[0].id]));
for (const [who, uid] of [['judge', J1], ['head judge', H], ['site admin', A]]) {
  const r = await get(uid);
  ok(by(r, NARR).title === 'Example Narrative', who + ': title shows once unlocked');
  ok(by(r, NARR).unlocked && by(r, NARR).body.startsWith('TEST-ONLY narrative') && by(r, NARR).body.includes('\n\nmore'), who + ': Round 1 open -> Narrative text is shown (line breaks kept)');
  ok(!by(r, NEWS).unlocked && by(r, NEWS).body === null, who + ': Round 2 not opened -> News Item still locked');
}
await as(H, () => q('select close_entry($1)', [e1[0].id]));
ok(by(await get(J1), NARR).unlocked, 'Narrative stays unlocked after that reader is closed');
// ---- own item: reader 2 reads Poem in Round 2 ----
await as(A, () => q('select set_reader_rounds($1,null,$2)', [e2[1].reader_id, JSON.stringify([{ round_no: 1 }, { round_no: 2, item_id: POEM }])]));
await as(A, () => q('select set_reading_piece($1,$2,$3)', [POEM, 'Example Poem', 'TEST-ONLY poem']));
let r = await get(J1);
ok(JSON.stringify(by(r, POEM).rounds) === '[2]' && !by(r, POEM).unlocked, 'own-item Poem is listed for Round 2 and still locked');
await as(H, () => q('select open_entry($1)', [e2[0].id]));
r = await get(J1);
ok(by(r, NEWS).unlocked && by(r, NEWS).body === SECRET2, 'Round 2 opened -> News Item (the round default) unlocks');
ok(!by(r, POEM).unlocked, 'Poem stays locked until the reader who reads it is opened');
const poemEntry = (await q('select id from reader_rounds where round_no=2 and item_id=$1', [POEM]))[0].id;
await as(H, () => q('select open_entry($1, true)', [poemEntry]));
ok(by(await get(J1), POEM).body === 'TEST-ONLY poem', 'opening the own-item reader unlocks the Poem');
// ---- inactive judge / removed role gets nothing ----
await q('update profiles set active=false where id=$1', [J1]);
ok(!!(await as(J1, () => err(() => q('select get_reading_pieces()')))), 'a deactivated judge gets nothing');
await q('update profiles set active=true where id=$1', [J1]);
// ---- remove: admin only ----
ok(!!(await as(H, () => err(() => q('select remove_reading_piece($1)', [POEM])))), 'head judge cannot remove a piece');
await as(A, () => q('select remove_reading_piece($1)', [POEM]));
ok(!by(await get(J1), POEM).has_piece, 'admin removed the Poem piece');
// ---- removing an Item removes its piece (cascade) ----
await as(A, () => q('select set_reader_rounds($1,null,$2)', [e2[1].reader_id, JSON.stringify([{ round_no: 1 }, { round_no: 2 }])]));
await as(A, () => q('select set_reading_piece($1,$2,$3)', [POEM, 'Example Poem', 'TEST-ONLY poem']));
await as(A, () => q("select setup_change('remove_item', $1)", [{ id: POEM }]));
ok((await q('select count(*)::int n from reading_pieces where item_id=$1', [POEM]))[0].n === 0, 'removing an Item removes its piece');
// ---- reset (like reset_demo.sql): entries back to not opened -> locked again ----
await q("update reader_rounds set judging_status='not_opened', opened_at=null, closed_at=null");
ok((await get(J1)).every((x) => !x.unlocked && x.body === null), 'after a reset to not opened, every piece is locked again');
// ---- public landing never carries a piece ----
const pl = await as(null, () => q('select public_landing() v'), 'anon');
ok(!JSON.stringify(pl).includes('TEST-ONLY'), 'public_landing() has no piece text');
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
