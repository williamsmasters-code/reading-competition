// 12_closed_round_guard.sql on PGlite: once the Head Judge CLOSES judging for a reader in a round,
// nobody can save scores or finalize that sheet (judges, the Head Judge scoring as a judge),
// even if 10_multi_round.sql is re-run and puts the old function bodies back (table triggers).
// Reopen paths still work: reopen_entry_sheet at any time, then Open judging again to edit.
// Reproduces the live report: a judge scored + finalized a closed Round 1 entry with no draft.
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const S = '../supabase/';
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  PASS', m); } else { fail++; console.log('  FAIL', m); } };
async function as(uid, fn) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${uid}',false);`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false);`); }
}
const q = async (sql, p) => (await db.query(sql, p)).rows;
const err = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };
const run = async (f) => db.exec(fs.readFileSync(S + f + '.sql', 'utf8'));

await db.exec(fs.readFileSync('supabase_shim.sql', 'utf8'));
for (const f of ['01_schema', '02_rls', '03_rpcs', '04_realtime', '05_storage', '07_email_sync', '08_setup', '09_usernames', 'seed_readers', '10_multi_round', '11_reading_pieces']) await run(f);
await run('12_closed_round_guard'); await run('12_closed_round_guard');
ok(true, '12_closed_round_guard.sql ran twice (idempotent)');
const chk = (await q(`select position('_entry_write_check' in pg_get_functiondef('public.save_entry_scores(uuid,jsonb)'::regprocedure)) > 0 a,
  position('_entry_write_check' in pg_get_functiondef('public.turn_in_entry(uuid)'::regprocedure)) > 0 b,
  (select count(*)::int from pg_trigger where tgname in ('t_scores_open_guard','t_sheets_open_guard')) t`))[0];
ok(chk.a && chk.b && chk.t === 2, 'save_entry_scores + turn_in_entry check the status; both table triggers exist');

const mk = async (email, role, name) => (await q(`insert into auth.users (email, raw_user_meta_data, raw_app_meta_data) values ($1,$2,$3) returning id`, [email, { full_name: name }, role ? { role } : {}]))[0].id;
const A = await mk('admin@x.test', 'site_admin', 'Admin'), H = await mk('head@x.test', 'head_judge', 'Head');
const J1 = await mk('j1@x.test', 'judge', 'Judge One'), J2 = await mk('j2@x.test', 'judge', 'Judge Two'), K = await mk('kacy@x.test', 'judge', 'Kacy-like Judge');
await as(A, async () => { for (const j of [J1, J2, K]) await q('select add_to_panel($1)', [j]); });
const R = (await q('select rr.id from reader_rounds rr join readers r on r.id=rr.reader_id where rr.round_no=1 order by rr.position, r.position')).map((r) => r.id);
const RID = (await q('select id from readers order by position')).map((r) => r.id);
const C = (await q('select id from criteria order by position')).map((r) => r.id);
const items = (v, c = '') => JSON.stringify(C.map((id, i) => ({ criterion_id: id, score: Array.isArray(v) ? v[i] ?? null : v, comment: c })));
const nScores = async (e, j) => (await q('select count(*)::int n, coalesce(sum(score),0)::int t from scores where entry_id=$1 and judge_id=$2', [e, j]))[0];
const sheetOf = async (e, j) => (await q('select status from sheets where entry_id=$1 and judge_id=$2', [e, j]))[0]?.status || null;
const CLOSED = /Judging is closed for this reader/;

// ---- not opened: still refused (unchanged message) ----
await as(J1, async () => {
  const x = await err(() => q('select save_entry_scores($1,$2)', [R[0], items(3)]));
  ok(x && /has not opened judging/.test(x), 'not opened: save refused ' + x);
});

// ---- open: judges draft and one turns in ----
await as(H, async () => { await q('select open_entry($1)', [R[0]]); });
await as(J1, async () => { await q('select save_entry_scores($1,$2)', [R[0], items([4, 4, 4])]); });     // partial draft
await as(J2, async () => { await q('select save_entry_scores($1,$2)', [R[0], items(5)]); });           // all 10 scored, not turned in
await as(H, async () => { await q('select save_entry_scores($1,$2)', [R[0], items(3)]); await q('select turn_in_entry($1)', [R[0]]); });
ok((await nScores(R[0], J1)).n === 10 && (await sheetOf(R[0], H)) === 'turned_in', 'while open: drafts save and the Head Judge turned in');

// ---- close: every write and finalize is refused ----
await as(H, async () => { await q('select close_entry($1)', [R[0]]); });
const before = JSON.stringify(await q('select entry_id, judge_id, criterion_id, score, comment from scores order by 1,2,3'));
await as(J1, async () => {
  const x = await err(() => q('select save_entry_scores($1,$2)', [R[0], items(5)]));
  ok(x && CLOSED.test(x), 'closed: judge cannot change a draft: ' + x);
});
await as(J2, async () => {
  const x = await err(() => q('select turn_in_entry($1)', [R[0]]));
  ok(x && CLOSED.test(x), 'closed: judge with every criterion scored still cannot finalize: ' + x);
  ok((await sheetOf(R[0], J2)) === 'draft', 'closed: that sheet stays a draft');
});
// the live report: a judge with NO draft scores all 10 and finalizes after the reader was closed
await as(K, async () => {
  const x = await err(() => q('select save_entry_scores($1,$2)', [R[0], items(5)]));
  const y = await err(() => q('select turn_in_entry($1)', [R[0]]));
  ok(x && CLOSED.test(x) && y && CLOSED.test(y), 'closed: the reported case (score all 10 then finalize) is refused twice');
  ok((await nScores(R[0], K)).n === 0 && (await sheetOf(R[0], K)) === null, 'closed: no scores and no sheet were written for that judge');
});
await as(H, async () => {
  const x = await err(() => q("select save_entry_scores($1,$2)", [R[1], items(4)]));
  ok(x && /has not opened/.test(x), 'Head Judge scoring as a judge: not-opened reader refused');
  await q('select open_entry($1)', [R[1]]); await q('select close_entry($1)', [R[1]]);
  const y = await err(() => q('select save_entry_scores($1,$2)', [R[1], items(4)]));
  ok(y && CLOSED.test(y), 'Head Judge is bound by the same rule when scoring as a judge: ' + y);
});
await as(A, async () => {
  const x = await err(() => q('select save_entry_scores($1,$2)', [R[0], items(4)]));
  ok(x && /Only judges on the panel/.test(x), 'Site Admin (not a panel judge) cannot score at all: ' + x);
});
ok(before === JSON.stringify(await q('select entry_id, judge_id, criterion_id, score, comment from scores order by 1,2,3')), 'closed: not one score changed by the refused attempts');

// ---- open_entry(close_current): moving on to the next reader locks the previous one ----
await as(H, async () => { await q('select open_entry($1)', [R[2]]); await q('select open_entry($1, true)', [R[3]]); });
await as(J1, async () => {
  const x = await err(() => q('select save_entry_scores($1,$2)', [R[2], items(2)]));
  ok(x && CLOSED.test(x), 'opening the next reader closes the previous one for scoring too: ' + x);
  await q('select save_entry_scores($1,$2)', [R[3], items(2)]);
  ok((await nScores(R[3], J1)).n === 10, 'the newly opened reader can be scored');
});
await as(H, async () => { await q('select close_entry($1)', [R[3]]); });

// ---- direct table writes stay blocked ----
await as(J1, async () => {
  ok(!!(await err(() => q('update scores set score=1 where entry_id=$1', [R[0]]))) || (await nScores(R[0], J1)).t === 12, 'judge cannot update scores directly');
  ok(!!(await err(() => q('delete from scores where entry_id=$1', [R[0]]))) || (await nScores(R[0], J1)).n === 10, 'judge cannot delete scores directly');
  ok(!!(await err(() => q("update sheets set status='turned_in' where entry_id=$1", [R[0]]))), 'judge cannot finalize by updating sheets directly');
});

// ---- second line of defence: re-running 10 puts the old bodies back; the triggers still refuse ----
await run('10_multi_round');
ok(!(await q(`select position('_entry_write_check' in pg_get_functiondef('public.save_entry_scores(uuid,jsonb)'::regprocedure)) > 0 v`))[0].v, 'after a re-run of 10, save_entry_scores is the old body again');
await as(J2, async () => {
  const x = await err(() => q('select save_entry_scores($1,$2)', [R[0], items(1)]));
  const y = await err(() => q('select turn_in_entry($1)', [R[0]]));
  ok(x && CLOSED.test(x), 'trigger still refuses a score write on a closed entry: ' + x);
  ok(y && CLOSED.test(y), 'trigger still refuses finalizing a closed entry: ' + y);
});
await run('12_closed_round_guard');

// ---- reopen paths ----
await as(H, async () => { await q('select open_entry($1)', [R[4]]); });
await as(J2, async () => { await q('select save_entry_scores($1,$2)', [R[4], items(4)]); await q('select turn_in_entry($1)', [R[4]]); });
await as(H, async () => {
  await q('select close_entry($1)', [R[4]]);
  await q('select reopen_entry_sheet($1,$2)', [R[4], J2]);
  ok((await sheetOf(R[4], J2)) === 'draft', 'Head Judge can reopen a turned-in sheet even when judging is closed');
});
await as(J2, async () => {
  const x = await err(() => q('select save_entry_scores($1,$2)', [R[4], items(3)]));
  ok(x && CLOSED.test(x), 'reopened sheet on a closed reader: still read-only until judging is opened again');
});
await as(H, async () => { await q('select open_entry($1)', [R[4]]); });
await as(J2, async () => {
  await q('select save_entry_scores($1,$2)', [R[4], items(3)]); await q('select turn_in_entry($1)', [R[4]]);
  ok((await nScores(R[4], J2)).t === 30 && (await sheetOf(R[4], J2)) === 'turned_in', 'after Open judging again the judge re-scored and turned in');
  const x = await err(() => q('select turn_in_entry($1)', [R[4]]));
  ok(x && /already turned in/.test(x), 'turning in twice is refused');
});
await as(H, async () => {
  await q('select close_entry($1)', [R[4]]);
  await q('select open_entry($1)', [R[0]]);                  // Head Judge opens the first reader again
});
await as(J2, async () => { await q('select turn_in_entry($1)', [R[0]]); ok((await sheetOf(R[0], J2)) === 'turned_in', 'opened again: the judge who was locked out can now finalize'); });
await as(H, async () => { await q('select close_entry($1)', [R[0]]); });

// ---- Head Judge / Site Admin tools that clear scores still work on closed entries ----
await as(A, async () => {
  const n = (await q('select count(*)::int n from scores where reader_id=$1', [RID[0]]))[0].n;
  await q('select substitute_reader($1,$2,$3,true)', [RID[0], 'Sub Reader', 'Dover Gov\'t']);
  ok(n > 0 && (await q('select count(*)::int n from scores where reader_id=$1', [RID[0]]))[0].n === 0, 'Site Admin substitute_reader (confirm) still clears scores of a closed reader');
});
await as(A, async () => { await q("select setup_change('set_round_count', '{\"count\":2}')"); });
await as(H, async () => {
  ok((await nScores(R[3], J1)).n === 10, 'reader 4 has a closed Round 1 entry with scores');
  const r = (await q('select set_reader_rounds($1,null,$2,true) v', [RID[3], JSON.stringify([{ round_no: 2 }])]))[0].v;
  ok(r.removed === 1 && (await q('select count(*)::int n from scores where entry_id=$1', [R[3]]))[0].n === 0, 'Head Judge Edit details (untick a round, confirm) still clears a closed entry\'s scores');
});
// ---- maintenance with no signed-in user (SQL editor, reset_demo.sql) is not blocked ----
const x = await err(() => q('update scores set comment=$2 where entry_id=$1', [R[4], 'maintenance']));
const fixed = (await q("select count(*)::int n from scores where entry_id=$1 and comment='maintenance'", [R[4]]))[0].n;
ok(!x && fixed === 10, 'SQL editor / maintenance (no signed-in user) can still fix data on a closed entry: ' + (x || fixed));
ok(!(await err(() => q('delete from scores'))) && !(await err(() => q('delete from sheets'))), 'reset_demo-style deletes still work');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
