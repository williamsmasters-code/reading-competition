"""Multi-round in demo mode: judge reader list (one row per reader per round, the round's Item on
the row and in the sheet header), Head Judge running order per round with open/close across rounds,
all-scores tables per round + overall, and the Round 1 -> Round 2 flow to a posted ranking that
adds up every round. Screenshots: build-screenshots/rounds-*.png"""
import json
from playwright.sync_api import sync_playwright
BASE = 'http://127.0.0.1:8766/reading-competition/'
OUT = '/workspace/reading_competition/build-screenshots/'
notes, probs = [], []
def ok(c, m): notes.append(('PASS ' if c else 'FAIL ') + m)
def st(pg): return json.loads(pg.evaluate("localStorage.getItem('mcrc_demo_state_v3')"))
SIZES = {'laptop': (1366, 800, 1), 'phone': (390, 844, 2)}
with sync_playwright() as p:
    b = p.chromium.launch()
    for sz, (w, h, dpr) in SIZES.items():
        ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=dpr); pg = ctx.new_page()
        pg.on('console', lambda m: m.type in ('error', 'warning') and '404' not in m.text and probs.append((sz, m.type, m.text)))
        pg.on('pageerror', lambda e: probs.append((sz, 'pageerror', str(e))))
        def login(uid, dest):
            try: pg.evaluate("window.MC && MC.api && MC.api.signOut && MC.api.signOut()")
            except Exception: pass
            pg.goto(BASE + 'login.html?demo=1'); pg.click(f'button[data-id="{uid}"]'); pg.wait_for_url('**/' + dest); pg.wait_for_timeout(600)
        def tab(hid): pg.click(f'nav.tabs [role=tab][aria-controls="{hid}"]'); pg.wait_for_timeout(300)
        def modal_ok(): pg.locator('.modal button[type=submit]').last.evaluate('b => b.click()'); pg.wait_for_timeout(500)
        def shot(name, full=True):
            pg.evaluate("document.querySelectorAll('.toast').forEach(t => t.hidden = true)")
            if full: pg.evaluate('window.scrollTo(0,0)')
            pg.wait_for_timeout(300); pg.screenshot(path=OUT + name + '.png', full_page=full)
        pg.goto(BASE + 'index.html?demo=1&scenario=mid'); pg.wait_for_timeout(500)
        # ---------------- Head Judge: give reader B their own Round 2 item, show the dialog ----------------
        login('u-head', 'head.html')
        tab('setup')
        pg.click('#setup .rdlist [data-rdetails="r2"]'); pg.wait_for_timeout(300)
        pg.select_option('.modal select[name=ri_2]', 'i1')
        shot(f'rounds-edit-details-{sz}', full=False)
        modal_ok()
        s = st(pg)
        ok(next(e for e in s['entries'] if e['id'] == 'e2_2')['item_id'] == 'i1', f'{sz}: reader B reads Just Harriet in Round 2 (own item)')
        ok('Round 2: Just Harriet (own)' in pg.inner_text('#setup .rdlist'), f'{sz}: reader chips show the own Round 2 item')
        # ---------------- Head Judge running order ----------------
        tab('order')
        heads = pg.locator('#order-list .round-h').all_inner_texts()
        ok(heads == ['Round 1', 'Round 2'], f'{sz}: running order has a list per round, Round 1 first: {heads}')
        ok(pg.locator('#order-list [data-open], #order-list [data-close]').count() == 12, f'{sz}: 12 open/close buttons (6 readers x 2 rounds)')
        if sz == 'laptop': shot('rounds-headjudge-order-laptop')
        # open Round 2 reader 1 while Round 1 reader 3 is open -> confirm close-and-open
        pg.click('#order-list [data-open="e2_1"]'); pg.wait_for_timeout(300)
        mt = pg.inner_text('.modal')
        ok('Example Reader C' in mt and 'Round 1' in mt and 'Round 2' in mt, f'{sz}: switching rounds asks to close the current reader first (names both rounds)')
        modal_ok()
        s = st(pg)
        ok([e['id'] for e in s['entries'] if e['judging_status'] == 'open'] == ['e2_1'] and next(e for e in s['entries'] if e['id'] == 'e1_3')['judging_status'] == 'closed', f'{sz}: only Round 2 reader 1 is open now')
        ok('Example Reader A · Round 2' in pg.inner_text('#statusline'), f'{sz}: status line names the open reader and round')
        # ---------------- Judge list ----------------
        login('u-j1', 'judge.html')
        lst = pg.inner_text('#readers-list')
        ok(pg.locator('#readers-list .round-h').count() == 2 and pg.locator('#readers-list .rrow').count() == 12, f'{sz}: judge sees one row per reader per round, grouped by round')
        ok('Round 2 · EXAMPLE: The Kite Festival' in lst and 'Round 2 · Just Harriet' in lst, f'{sz}: each row shows that round\'s Item (own item for reader B)')
        ok(pg.locator('#readers-list .rrow.now').count() == 1 and 'Example Reader A' in pg.inner_text('#readers-list .rrow.now'), f'{sz}: the open Round 2 reader is highlighted')
        if sz == 'laptop': shot('rounds-judge-list-laptop')
        pg.click('#readers-list [data-pick="e2_1"]'); pg.wait_for_timeout(500)
        hdr = pg.inner_text('#sheet .meta')
        ok('EXAMPLE: The Kite Festival' in hdr and 'Round 2' in hdr, f'{sz}: score sheet header shows Round 2 and its Item')
        pg.evaluate("MC.api.saveScores('e2_1', MC.state.criteria.map(c => ({criterion_id: c.id, score: 5, comment: ''}))).then(() => MC.refresh())"); pg.wait_for_timeout(500)
        # Round 1 sheet of the same reader is separate
        s = st(pg)
        ok(len([x for x in s['scores'] if x['entry_id'] == 'e2_1' and x['judge_id'] == 'u-j1']) == 10 and len([x for x in s['scores'] if x['entry_id'] == 'e1_1' and x['judge_id'] == 'u-j1']) == 10, f'{sz}: Round 1 and Round 2 scores are kept apart for the same reader')
        if sz == 'phone': shot('rounds-judge-list-phone')
        # ---------------- all scores (per round + overall) ----------------
        login('u-head', 'head.html'); tab('all')
        t = pg.inner_text('#all-table')
        ok('Round 1 total' in t and 'Round 2 total' in t and 'Overall (all rounds added up)' in t, f'{sz}: all judges\' scores: a table per round plus the overall totals')
        pg.click('#all-table [data-detail^="e2_1|u-j1"]'); pg.wait_for_timeout(300)
        ok('Round 2' in pg.inner_text('.modal') and 'EXAMPLE: The Kite Festival' in pg.inner_text('.modal'), f'{sz}: detail popup names the round and its Item')
        modal_ok()
        if sz == 'laptop': shot('rounds-headjudge-all-scores-laptop')
        # ---------------- finalize: needs every reader in every round ----------------
        pg.goto(BASE + 'index.html?demo=1&scenario=ready'); pg.wait_for_timeout(300)
        login('u-head', 'head.html'); tab('final')
        ok(not pg.locator('#btn-finalize').is_disabled() and 'every reader in every round' in pg.inner_text('#final-body'), f'{sz}: ready scenario: checklist covers every round, finalize enabled')
        pg.evaluate("MC.api.openEntry('e2_6', true).then(() => MC.refresh())"); pg.wait_for_timeout(500)
        ok(pg.locator('#btn-finalize').is_disabled(), f'{sz}: reopening judging for one Round 2 reader blocks finalize')
        e = pg.evaluate("MC.api.finalize().then(()=>'ok', e=>e.message)")
        ok('every round' in e, f'{sz}: demo finalize refuses: {e}')
        pg.evaluate("MC.api.closeEntry('e2_6').then(() => MC.refresh())"); pg.wait_for_timeout(500)
        pg.click('#btn-finalize'); pg.wait_for_timeout(300); modal_ok(); pg.wait_for_timeout(500)
        s = st(pg)
        on = {x['judge_id'] for x in s['panel']}
        tot = {}
        for x in s['scores']:
            if x['judge_id'] in on and x['score'] is not None: tot[x['reader_id']] = tot.get(x['reader_id'], 0) + x['score']
        names = {r['id']: r['student_name'] for r in s['readers']}
        res = s['final']['results']
        ok(s['final']['status'] == 'published' and len(res) == 6 and all(tot[[k for k, v in names.items() if v == r['name']][0]] == r['total'] for r in res), f'{sz}: posted ranking: 6 readers, each Total = both rounds + all judges')
        r1 = sum(x['score'] for x in s['scores'] if x['entry_id'] == 'e1_1' and x['judge_id'] in on)
        ok(next(r['total'] for r in res if r['name'] == 'Example Reader A') > r1, f'{sz}: Round 2 counts toward the Total')
        pg.goto(BASE + 'index.html?demo=1'); pg.wait_for_timeout(800)
        pub = pg.inner_text('#results') if pg.locator('#results').count() else ''
        ok('Example Reader' in pub and 'Round 1' not in pub and 'Round 2' not in pub, f'{sz}: public page shows the overall ranking only (no per-round results)')
        ctx.close()
    b.close()
for n in notes: print(n)
print(sum(n.startswith('FAIL') for n in notes), 'failed;', len(probs), 'console problems')
for x in probs: print('PROB', x)
