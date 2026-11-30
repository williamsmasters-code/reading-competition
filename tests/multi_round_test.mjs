// Multi-round (supabase/10_multi_round.sql) on PGlite: migrates a database shaped like the live
// one (2 rounds: R1 Narrative, R2 News Item, 6 readers in Round 1) and then checks entries,
// per-round order, one-open-at-a-time, guards on unticking / removing rounds, and that the
// ranking adds up every round and every judge.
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
for (const f of ['01_schema', '02_rls', '03_rpcs', '04_realtime', '05_storage', '07_email_sync', '08_setup', '09_usernames', 'seed_readers']) await run(f);
const mk = async (email, role, name) => (await q(`insert into auth.users (email, raw_user_meta_data, raw_app_meta_data) values ($1,$2,$3) returning id`, [email, { full_name: name }, role ? { role } : {}]))[0].id;
const A = await mk('admin@x.test', 'site_admin', 'Admin'), H = await mk('head@x.test', 'head_judge', 'Head');
const J1 = await mk('j1@x.test', 'judge', 'Judge One'), J2 = await mk('j2@x.test', 'judge', 'Judge Two');
await as(A, async () => { await q('select add_to_panel($1)', [J1]); await q('select add_to_panel($1)', [J2]); });

// ---- shape it like the live database (before 10) ----
let NARR, NEWS;
await as(A, async () => {
  NARR = (await q("select setup_change('add_item', '{\"title\":\"Narrative\"}') v"))[0].v.id;
  NEWS = (await q("select setup_change('add_item', '{\"title\":\"News Item\"}') v"))[0].v.id;
  await q("select setup_change('set_round_count', '{\"count\":2}')");
  await q("select setup_change('set_round', $1)", [{ number: 1, default_item_id: NARR }]);
  await q("select setup_change('set_round', $1)", [{ number: 2, default_item_id: NEWS }]);
});
const RID = (await q('select id from readers order by position')).map((r) => r.id);
const C = (await q('select id from criteria order by position')).map((r) => r.id);
const items = (v, c = '') => JSON.stringify(C.map((id, i) => ({ criterion_id: id, score: Array.isArray(v) ? v[i] ?? null : v, comment: c })));
ok(RID.length === 6 && (await q('select count(*)::int n from readers where round_no=1'))[0].n === 6, 'before 10: 6 readers, all in Round 1 (like live)');
// a draft score from before the upgrade must follow the reader into their Round 1 entry
await as(H, async () => { await q('select open_reader($1)', [RID[0]]); });
await as(J1, async () => { await q('select save_scores($1,$2)', [RID[0], items([4, 4])]); });

await run('10_multi_round'); await run('10_multi_round'); await run('12_closed_round_guard');
ok(true, '10_multi_round.sql ran twice (idempotent)');
const E = async (round) => (await q('select rr.id, rr.reader_id, rr.position, rr.judging_status, rr.item_id from reader_rounds rr where round_no=$1 order by position', [round]));
let e1 = await E(1), e2 = await E(2);
ok(e1.length === 6 && e2.length === 6, 'every reader is in both rounds (12 entries)');
ok(e1.map((x) => x.reader_id).join() === RID.join() && e2.map((x) => x.reader_id).join() === RID.join(), 'each round keeps the readers\' running order');
ok(e1.every((x) => !x.item_id) && e2.every((x) => !x.item_id), 'no own items: R1 uses Narrative, R2 uses News Item');
ok(e1[0].judging_status === 'open' && e2.every((x) => x.judging_status === 'not_opened'), 'open reader stays open in Round 1; Round 2 starts not opened');
const sc = await q('select entry_id, reader_id from scores');
ok(sc.length > 0 && sc.every((x) => x.entry_id === e1[0].id && x.reader_id === RID[0]), 'old draft scores moved to the reader\'s Round 1 entry');
ok((await q('select count(*)::int n from sheets where entry_id=$1', [e1[0].id]))[0].n === 1, 'old sheet moved to the Round 1 entry');
for (const f of ['save_scores(uuid,jsonb)', 'turn_in_sheet(uuid)', 'reopen_sheet(uuid,uuid)', 'open_reader(uuid,boolean)', 'close_reader(uuid)', 'set_reader_details(uuid,integer,uuid,uuid)']) {
  ok((await q('select to_regprocedure($1) is null v', ['public.' + f]))[0].v, 'old RPC dropped: ' + f);
}

// ---- one open at a time, across rounds ----
await as(H, async () => {
  const x = await err(() => q('select open_entry($1)', [e2[0].id]));
  ok(x && /still open/.test(x), 'cannot open a Round 2 entry while a Round 1 entry is open: ' + x);
  await q('select open_entry($1, true)', [e2[0].id]);
  ok((await q("select count(*)::int n from reader_rounds where judging_status='open'"))[0].n === 1, 'only one entry open at a time');
  await q('select close_entry($1)', [e2[0].id]);
});
await as(J1, async () => {
  ok(!!(await err(() => q('select save_entry_scores($1,$2)', [e2[1].id, items(3)]))), 'judge cannot score a Round 2 entry that is not opened');
  ok((await q('select count(*)::int n from reader_rounds'))[0].n === 12, 'judges can read the entries list');
  ok(!!(await err(() => q('select set_reader_rounds($1,null,$2)', [RID[0], JSON.stringify([{ round_no: 1 }])]))), 'a judge cannot change a reader\'s rounds');
});

// ---- per-round running order ----
await as(H, async () => { await q('select move_entry($1, 1)', [e2[5].id]); });
e2 = await E(2); e1 = await E(1);
ok(e2[0].reader_id === RID[5] && e2[1].reader_id === RID[0], 'move_entry moves a reader to the top of Round 2');
ok(e1.map((x) => x.reader_id).join() === RID.join(), 'Round 1 order is untouched');

// ---- Edit details: rounds + item per round ----
await as(A, async () => {
  const x = await err(() => q('select set_reader_rounds($1,null,$2)', [RID[3], '[]']));
  ok(x && /at least one round/.test(x), 'a reader must be in at least one round: ' + x);
  const r = (await q('select set_reader_rounds($1,null,$2) v', [RID[3], JSON.stringify([{ round_no: 1, item_id: NEWS }])]))[0].v;
  ok(r.removed === 1 && r.added === 0, 'unticking Round 2 (no scores) removes that entry');
  const own = await q('select item_id from reader_rounds where reader_id=$1 and round_no=1', [RID[3]]);
  ok(own.length === 1 && own[0].item_id === NEWS, 'per-round Item override saved for Round 1');
  const y = await err(() => q("select setup_change('remove_item', $1)", [{ id: NEWS }]));
  ok(!!y, 'an item used as a reader\'s own item (or a default) cannot be removed: ' + y);
  const r2 = (await q('select set_reader_rounds($1,null,$2) v', [RID[3], JSON.stringify([{ round_no: 1, item_id: null }, { round_no: 2 }])]))[0].v;
  ok(r2.added === 1, 'ticking Round 2 again adds the reader back');
  const last = await E(2); ok(last[last.length - 1].reader_id === RID[3], 'a re-added reader goes to the end of that round\'s order');
});

// ---- a new reader goes into every round ----
let NEWR;
await as(A, async () => { NEWR = (await q("insert into readers (position, student_name, school) values (7,'New Reader','Dover Gov''t') returning id"))[0].id; });
const nr = await q('select round_no, position, (select max(position) from reader_rounds x where x.round_no=rr.round_no) mx from reader_rounds rr where reader_id=$1 order by round_no', [NEWR]);
ok(nr.length === 2 && nr.every((x) => x.position === x.mx), 'a new reader is added to every round, at the end of each order');
await as(A, async () => { await q('delete from readers where id=$1', [NEWR]); });
ok((await q('select count(*)::int n from reader_rounds where reader_id=$1', [NEWR]))[0].n === 0, 'removing a reader removes their entries');

// ---- scores in Round 2 guard unticking it and removing the round ----
e1 = await E(1); e2 = await E(2);
const e2r0 = e2.find((x) => x.reader_id === RID[0]);
await as(H, async () => { await q('select open_entry($1, true)', [e2r0.id]); });
await as(J1, async () => { await q('select save_entry_scores($1,$2)', [e2r0.id, items(5)]); });
await as(H, async () => { await q('select close_entry($1)', [e2r0.id]); });
await as(A, async () => {
  const x = await err(() => q('select set_reader_rounds($1,null,$2)', [RID[0], JSON.stringify([{ round_no: 1 }])]));
  ok(x && /Confirm to clear/.test(x) && /Round 2/.test(x), 'unticking a round that has scores asks to confirm: ' + x);
  const y = await err(() => q("select setup_change('set_round_count', '{\"count\":1}')"));
  ok(y && /already has scores/.test(y), 'a round with scores cannot be removed: ' + y);
  await q("select setup_change('set_round_count', '{\"count\":3}')");
  ok((await E(3)).length === 6, 'adding Round 3 puts every reader in it');
  ok((await q('select default_item_id from rounds where number=3'))[0].default_item_id === NEWS, 'Round 3 starts with the last round\'s default item');
  await q("select setup_change('set_round_count', '{\"count\":2}')");
  ok((await q('select count(*)::int n from reader_rounds where round_no=3'))[0].n === 0, 'removing an unscored round removes its entries');
  const r = (await q('select set_reader_rounds($1,null,$2,true) v', [RID[0], JSON.stringify([{ round_no: 1 }, { round_no: 2 }])]))[0].v;
  ok(r.removed === 0, 'keeping both rounds with p_clear changes nothing');
});
ok((await q('select count(*)::int n from scores where entry_id=$1', [e2r0.id]))[0].n === 10, 'Round 2 scores are kept when the round stays ticked');

// ---- finalize needs every entry closed and every sheet turned in; ranking adds all rounds ----
const all = [H, J1, J2];
e1 = await E(1); e2 = await E(2);
const entries = e1.concat(e2);
// 12: each entry is scored and turned in while it is open (the Head Judge opens them in turn)
for (const e of e1) {
  await as(H, async () => { await q('select open_entry($1, true)', [e.id]); });
  for (const [ji, j] of all.entries()) await as(j, async () => {
    const ri = RID.indexOf(e.reader_id);
    await q('select save_entry_scores($1,$2)', [e.id, items(C.map((_, ci) => 1 + ((ri + ci + ji) % 5)))]);
    await q('select turn_in_entry($1)', [e.id]);
  });
}
await as(H, async () => { await q('select close_entry($1)', [e1[e1.length - 1].id]); });
await as(H, async () => {
  const x = await err(() => q('select finalize_results()'));
  ok(x && /every round/.test(x), 'finalize blocked while Round 2 is not closed: ' + x);
  for (const e of e2) await q('select open_entry($1, true)', [e.id]);
  await q('select close_entry($1)', [e2[e2.length - 1].id]);
  const y = await err(() => q('select finalize_results()'));
  ok(y && /not turned in/.test(y), 'finalize blocked until every judge turns in every Round 2 sheet: ' + y);
});
for (const e of e2) {
  await as(H, async () => { await q('select open_entry($1, true)', [e.id]); });
  for (const [ji, j] of all.entries()) await as(j, async () => {
    const ri = RID.indexOf(e.reader_id);
    await q('select save_entry_scores($1,$2)', [e.id, items(C.map((_, ci) => 1 + ((ri * 2 + ci + ji + 1) % 5)))]);
    await q('select turn_in_entry($1)', [e.id]);
  });
}
await as(H, async () => { await q('select close_entry($1)', [e2[e2.length - 1].id]); });
await as(H, async () => {
  const snap = (await q('select finalize_results() v'))[0].v;
  ok(snap.length === 6, 'finalized: 6 ranked readers (one place per reader, not per round)');
  const exp = await q('select reader_id, sum(score)::int t from scores s join panel p using (judge_id) group by reader_id');
  const nameOf = Object.fromEntries((await q('select id, student_name from readers')).map((r) => [r.id, r.student_name]));
  ok(snap.every((x) => { const r = exp.find((y) => nameOf[y.reader_id] === x.name); return r && r.t === x.total; }), 'each Total = all rounds + all panel judges added up');
  const r1only = (await q('select sum(score)::int t from scores s join reader_rounds rr on rr.id=s.entry_id where rr.round_no=1 and s.reader_id=$1', [RID[0]]))[0].t;
  ok(snap.find((x) => x.name === nameOf[RID[0]]).total > r1only, 'Round 2 scores count toward the Total');
  ok(!!(await err(() => q('select reopen_entry_sheet($1,$2)', [e1[0].id, J1]))), 'sheets locked after publishing');
});
await as(A, async () => {
  const x = await err(() => q('select set_reader_rounds($1,null,$2,true)', [RID[1], JSON.stringify([{ round_no: 1 }])]));
  ok(x && /Results are posted/.test(x), 'cannot clear a round\'s scores while results are posted: ' + x);
});
await as('00000000-0000-0000-0000-000000000000', async () => { ok(!!(await err(() => q('select * from reader_rounds'))) || (await q('select * from reader_rounds')).length === 0, 'non-staff cannot read entries'); });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
