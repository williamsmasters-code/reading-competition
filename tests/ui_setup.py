"""Setup tab (Items / Rounds / Districts), per-round reorder and Edit details (rounds + item per
round + district), in demo mode. Phone 390x844 and tablet 1024x768.
Screenshots: build-screenshots/setup-*.png"""
import json
from playwright.sync_api import sync_playwright
BASE = 'http://127.0.0.1:8766/reading-competition/'
OUT = '/workspace/reading_competition/build-screenshots/'
notes, probs = [], []
def ok(c, m): notes.append(('PASS ' if c else 'FAIL ') + m)
def st(pg): return json.loads(pg.evaluate("localStorage.getItem('mcrc_demo_state_v3')"))
def scores_sig(pg): return json.dumps(sorted([[x['entry_id'], x['judge_id'], x['criterion_id'], x['score'], x.get('comment', '')] for x in st(pg)['scores']]))
def ent(s, rid, rn): return next((e for e in s['entries'] if e['reader_id'] == rid and e['round_no'] == rn), None)
def eff_item(s, e):
    iid = e['item_id'] or next(r['default_item_id'] for r in s['rounds'] if r['number'] == e['round_no'])
    return next((i['title'] for i in s['items'] if i['id'] == iid), '')
def order(s, rn): return [e['reader_id'] for e in sorted([e for e in s['entries'] if e['round_no'] == rn], key=lambda e: e['position'])]
with sync_playwright() as p:
    b = p.chromium.launch()
    for sz, (w, h) in {'tablet': (1024, 768), 'phone': (390, 844)}.items():
        ctx = b.new_context(viewport={'width': w, 'height': h}); pg = ctx.new_page()
        pg.on('console', lambda m: m.type in ('error', 'warning') and probs.append((sz, m.type, m.text)))
        pg.on('pageerror', lambda e: probs.append((sz, 'pageerror', str(e))))
        def login(uid, dest):
            try: pg.evaluate("window.MC && MC.api && MC.api.signOut && MC.api.signOut()")
            except Exception: pass
            pg.goto(BASE + 'login.html?demo=1'); pg.click(f'button[data-id="{uid}"]'); pg.wait_for_url('**/' + dest); pg.wait_for_timeout(600)
        def tab(hid): pg.click(f'nav.tabs [role=tab][aria-controls="{hid}"]'); pg.wait_for_timeout(300)
        def modal_ok(): pg.locator('.modal button[type=submit]').last.evaluate('b => b.click()'); pg.wait_for_timeout(500)
        def modal_cancel(): pg.locator('.modal [data-cancel]').last.evaluate('b => b.click()'); pg.wait_for_timeout(400)
        def shot(name, full=True):
            pg.evaluate("document.querySelectorAll('.toast').forEach(t => t.hidden = true)")
            if full: pg.evaluate('window.scrollTo(0,0)')
            pg.wait_for_timeout(300); pg.screenshot(path=OUT + name + '.png', full_page=full)
        def aligned(tag):
            rows = pg.locator('#setup form.addrow2').all()
            good = True
            for f in rows:
                i = f.locator('input').bounding_box(); bt = f.locator('button').bounding_box(); card = f.locator('xpath=ancestor::section[1]').bounding_box()
                same = abs(i['y'] - bt['y']) < 1.5 and abs(i['height'] - bt['height']) < 1.5
                inside = bt['x'] + bt['width'] <= card['x'] + card['width'] + 0.5 and i['x'] >= card['x']
                good = good and same and inside
            ok(len(rows) == 2 and good, f'{sz}: {tag} add rows: input and + Add button share top and height, inside the card')
        pg.goto(BASE + 'index.html?demo=1&scenario=mid'); pg.wait_for_timeout(500)
        # ---------------- Head Judge ----------------
        login('u-head', 'head.html'); sig0 = scores_sig(pg)
        tab('setup')
        txt = pg.inner_text('#setup')
        ok('Just Harriet' in txt and 'Default: Round 1' in txt and 'Default: Round 2' in txt, f'{sz}: HJ sees items with each round\'s default')
        ok(pg.locator('#setup .round-h').count() == 2 and 'Round 1 running order' in txt and 'Round 2 running order' in txt, f'{sz}: Setup shows a running order per round')
        ok(pg.locator('#setup .rdlist .rsum').count() == 6, f'{sz}: each reader shows their rounds as chips')
        pg.fill('#new-item', 'The Coconut Thief'); pg.click('form[data-sform=add_item] button'); pg.wait_for_timeout(500)
        ok('The Coconut Thief' in pg.inner_text('#setup'), f'{sz}: HJ adds an item')
        ok(pg.inner_text('.stepper .n') == '2', f'{sz}: demo starts with 2 rounds')
        pg.click('[data-rcount="3"]'); pg.wait_for_timeout(500)
        s = st(pg)
        ok(pg.inner_text('.stepper .n') == '3' and len([e for e in s['entries'] if e['round_no'] == 3]) == 6, f'{sz}: adding Round 3 puts all 6 readers in it')
        pg.click('[data-rcount="2"]'); pg.wait_for_timeout(300)
        ok('6 readers come out of Round 3' in pg.inner_text('.modal'), f'{sz}: removing a round says its readers come out of it')
        modal_ok()
        ok(pg.inner_text('.stepper .n') == '2' and not any(e['round_no'] == 3 for e in st(pg)['entries']), f'{sz}: Round 3 removed with its entries')
        pg.fill('[data-rname="2"]', 'Final'); pg.press('[data-rname="2"]', 'Tab'); pg.wait_for_timeout(500)
        ok(any(r['number'] == 2 and r['name'] == 'Final' for r in st(pg)['rounds']), f'{sz}: HJ names round 2 "Final"')
        coco = [i for i in st(pg)['items'] if i['title'] == 'The Coconut Thief'][0]['id']
        pg.select_option('[data-rdefault="2"]', coco); pg.wait_for_timeout(500)
        ok(any(r['number'] == 2 and r['default_item_id'] == coco for r in st(pg)['rounds']), f'{sz}: HJ sets round 2 default item')
        pg.fill('#new-district', 'TWO'); pg.press('#new-district', 'Enter'); pg.wait_for_timeout(500)
        ok('TWO' in pg.inner_text('#h-districts >> xpath=..'), f'{sz}: HJ adds district (Enter key)')
        ok(pg.locator('[data-dremove]').first.is_disabled(), f'{sz}: district in use cannot be removed')
        aligned('HJ')
        shot(f'setup-head-{sz}')
        # ---- per-round reorder in the Running order tab ----
        tab('order')
        ok(pg.locator('#order-list .round-h').count() == 2, f'{sz}: running order is grouped by round')
        b1, b2 = order(st(pg), 1), order(st(pg), 2)
        pg.click('#order-list [data-mvdown="e1_3"]'); pg.wait_for_timeout(500)
        a1 = order(st(pg), 1)
        ok(a1[2] == b1[3] and a1[3] == b1[2], f'{sz}: ↓ moves reader 3 to place 4 in Round 1')
        ok(order(st(pg), 2) == b2, f'{sz}: Round 2 order is not touched')
        ok(pg.evaluate("document.activeElement && document.activeElement.dataset.mvdown") == 'e1_3', f'{sz}: focus stays on the moved reader\'s button')
        pg.click('#order-list [data-mvup="e1_3"]'); pg.wait_for_timeout(500)
        ok(order(st(pg), 1) == b1, f'{sz}: ↑ moves it back')
        ok(pg.locator('#order-list [data-mvup="e1_1"]').is_disabled() and pg.locator('#order-list [data-mvup="e2_1"]').is_disabled(), f'{sz}: first reader of each round has ↑ disabled')
        ok('Move Example Reader A in Round 1 up' in (pg.get_attribute('#order-list [data-mvup="e1_1"]', 'aria-label') or ''), f'{sz}: move buttons have spoken labels with the round')
        pg.click('#order-list [data-mvup="e2_2"]'); pg.wait_for_timeout(500)
        ok(order(st(pg), 2)[0] == 'r2' and order(st(pg), 1) == b1, f'{sz}: ↑ in Round 2 moves only Round 2')
        pg.click('#order-list [data-mvdown="e2_2"]'); pg.wait_for_timeout(500)
        pg.locator('#order-list .rrow').nth(2).scroll_into_view_if_needed()
        shot(f'setup-reorder-{sz}', full=False)
        # ---- Edit details: reader 1 (turned-in sheets in Round 1) ----
        pg.click('#order-list [data-rdetails="r1"] >> nth=0'); pg.wait_for_timeout(300)
        ok(pg.locator('.modal input[name=rr_1]').is_checked() and pg.locator('.modal input[name=rr_2]').is_checked(), f'{sz}: Edit details shows both rounds ticked')
        pg.select_option('.modal select[name=ri_1]', coco)
        pg.select_option('.modal select[name=district]', label='TWO')
        shot(f'setup-head-edit-details-{sz}', full=False)
        modal_ok()
        warn = pg.locator('.modal .warn').first.inner_text() if pg.locator('.modal .warn').count() else ''
        ok('already turned in' in warn and 'Round 1' in warn, f'{sz}: warning before changing the Round 1 Item for a reader with turned-in sheets')
        shot(f'setup-head-edit-details-warning-{sz}', full=False)
        modal_ok()
        s = st(pg); e11 = ent(s, 'r1', 1); e12 = ent(s, 'r1', 2)
        ok(e11['item_id'] == coco and e12['item_id'] is None and [r for r in s['readers'] if r['id'] == 'r1'][0]['district'] == 'TWO', f'{sz}: reader 1 has its own Round 1 item, Round 2 default, district TWO')
        ok(all(e['item_id'] is None for e in s['entries'] if e['reader_id'] != 'r1'), f'{sz}: other readers keep the round defaults')
        ok('Own item' in pg.inner_text('#order-list'), f'{sz}: running order marks the own item')
        # untick a round that has scores -> confirm; cancel keeps it
        pg.click('#order-list [data-rdetails="r1"] >> nth=0'); pg.wait_for_timeout(300)
        pg.uncheck('.modal input[name=rr_1]')
        ok(pg.locator('.modal select[name=ri_1]').is_disabled(), f'{sz}: unticking a round greys out its Item')
        modal_ok()
        w2 = pg.locator('.modal .warn').first.inner_text() if pg.locator('.modal .warn').count() else ''
        ok('saved score' in w2 and 'Round 1' in w2, f'{sz}: unticking a round with scores asks to confirm first')
        modal_cancel()
        ok(ent(st(pg), 'r1', 1) is not None and scores_sig(pg) == sig0, f'{sz}: cancel keeps the round and its scores')
        # untick all -> error inside the dialog
        pg.click('#order-list [data-rdetails="r4"] >> nth=0'); pg.wait_for_timeout(300)
        pg.uncheck('.modal input[name=rr_1]'); pg.uncheck('.modal input[name=rr_2]'); modal_ok()
        ok('Tick at least one round' in pg.inner_text('.modal [data-err]'), f'{sz}: a reader must stay in at least one round')
        # untick Round 2 for reader 4 (no scores there): leaves Round 2 only
        pg.check('.modal input[name=rr_1]'); modal_ok()
        s = st(pg)
        ok(ent(s, 'r4', 1) is not None and ent(s, 'r4', 2) is None, f'{sz}: reader 4 taken out of Round 2')
        pg.click('#order-list [data-rdetails="r4"] >> nth=0'); pg.wait_for_timeout(300)
        pg.check('.modal input[name=rr_2]'); modal_ok()
        ok(order(st(pg), 2)[-1] == 'r4', f'{sz}: re-ticking Round 2 puts reader 4 at the end of Round 2')
        # score sheet header
        tab('score'); pg.select_option('#hj-pick', 'e1_1'); pg.wait_for_timeout(400)
        hdr = pg.inner_text('#sheet .meta')
        ok('The Coconut Thief' in hdr and 'TWO' in hdr and 'Round 1' in hdr, f'{sz}: score sheet header shows the Round 1 item + district')
        pg.select_option('#hj-pick', 'e2_1'); pg.wait_for_timeout(400)
        hdr = pg.inner_text('#sheet .meta')
        ok('The Coconut Thief' in hdr and 'Final' in hdr, f'{sz}: Round 2 sheet header shows the round name and its default item')
        ok(scores_sig(pg) == sig0, f'{sz}: no score changed by any setup change')
        tab('setup')
        ok(not pg.locator('[data-rcount="1"]').is_disabled(), f'{sz}: Round 2 has no scores yet, so it could be removed')
        # once Round 2 has a score, it can't be removed
        pg.evaluate("MC.api.openEntry('e2_1', true).then(() => MC.api.saveScores('e2_1', [{criterion_id:'c1', score:4, comment:''}])).then(() => MC.refresh())"); pg.wait_for_timeout(700)
        ok(pg.locator('[data-rcount="1"]').is_disabled() and 'already has scores' in pg.inner_text('#setup'), f'{sz}: a round with scores cannot be removed (− disabled, note shown)')
        e = pg.evaluate("MC.api.setupChange('set_round_count', {count:1}).then(()=>'ok', e=>e.message)")
        ok('already has scores' in e, f'{sz}: demo API also refuses: {e}')
        # ---------------- Judge: no setup ----------------
        login('u-j1', 'judge.html')
        ok(pg.locator('[aria-controls=setup]').count() == 0 and pg.locator('[data-mvup]').count() == 0 and pg.locator('[data-rdetails]').count() == 0, f'{sz}: judge has no Setup tab or reorder controls')
        err = pg.evaluate("MC.api.setupChange('add_item', {title:'x'}).then(()=>'ok', e=>e.message)")
        ok('Only the Head Judge or the Site Admin' in err, f'{sz}: judge blocked from setup changes')
        err = pg.evaluate("MC.api.setReaderRounds('r1', null, [{round_no:1}], false).then(()=>'ok', e=>e.message)")
        ok('Only the Head Judge or the Site Admin' in err, f'{sz}: judge blocked from changing rounds')
        # ---------------- Site Admin ----------------
        login('u-admin', 'admin.html'); tab('setup')
        it = [i for i in st(pg)['items'] if i['title'] == 'Just Harriet'][0]['id']
        pg.click(f'[data-irename="{it}"]'); pg.fill('.modal input[name=v]', 'Just Harriet (2026)'); modal_ok()
        s = st(pg)
        ok(all(eff_item(s, e) == 'Just Harriet (2026)' for e in s['entries'] if e['round_no'] == 1 and not e['item_id']), f'{sz}: admin renames item, Round 1 readers follow')
        pg.fill('#new-district', 'THREE'); pg.click('form[data-sform=add_district] button'); pg.wait_for_timeout(400)
        d3 = [d for d in st(pg)['districts'] if d['name'] == 'THREE'][0]['id']
        pg.click(f'[data-dremove="{d3}"]'); modal_ok()
        ok(not any(d['name'] == 'THREE' for d in st(pg)['districts']), f'{sz}: admin removes an unused district')
        aligned('Admin')
        shot(f'setup-admin-{sz}')
        # admin readers tab: new readers tick their rounds (all ticked by default)
        tab('readers')
        ok(pg.locator('#rform-rounds input[type=checkbox]').count() == 2 and pg.locator('#rform-rounds input:checked').count() == 2 and 'Final' in pg.inner_text('#rform-rounds'), f'{sz}: admin reader form lists the rounds, all ticked')
        ok('Rounds & items' in pg.inner_text('#readers-table') and pg.locator('#readers-table [data-mvup]').count() == 0, f'{sz}: readers table shows Rounds & items (reordering is per round on Setup)')
        pg.fill('#rform input[name=student_name]', 'Example Reader G'); pg.uncheck('#rform input[name=rr_1]')
        pg.click('#rform-save'); pg.wait_for_timeout(500)
        s = st(pg); g = [r for r in s['readers'] if r['student_name'] == 'Example Reader G']
        ok(g and ent(s, g[0]['id'], 1) is None and ent(s, g[0]['id'], 2) is not None and order(s, 2)[-1] == g[0]['id'], f'{sz}: admin adds a reader in Round 2 only, at the end of Round 2')
        pg.fill('#rform input[name=student_name]', 'Example Reader H'); pg.click('#rform-save'); pg.wait_for_timeout(500)
        s = st(pg); hh = [r for r in s['readers'] if r['student_name'] == 'Example Reader H']
        ok(hh and ent(s, hh[0]['id'], 1) is not None and ent(s, hh[0]['id'], 2) is not None, f'{sz}: a new reader defaults to every round')
        pg.click(f'#readers-table [data-redit="{hh[0]["id"]}"]'); pg.wait_for_timeout(300)
        ok(pg.locator('#rform-roundsbox').is_hidden() and 'Edit details' in pg.inner_text('#rform-item'), f'{sz}: editing a reader points to Edit details for rounds')
        pg.select_option('#rform select[name=district_id]', label='TWO'); pg.click('#rform-save'); pg.wait_for_timeout(500)
        s = st(pg)
        ok([r for r in s['readers'] if r['id'] == hh[0]['id']][0]['district'] == 'TWO' and ent(s, hh[0]['id'], 2) is not None, f'{sz}: admin district change keeps the reader\'s rounds')
        pg.click(f'#readers-table [data-rdel="{g[0]["id"]}"]'); modal_ok()
        ok(not any(e['reader_id'] == g[0]['id'] for e in st(pg)['entries']), f'{sz}: removing a reader removes their round entries')
        ctx.close()
    b.close()
for n in notes: print(n)
print(sum(n.startswith('FAIL') for n in notes), 'failed;', len(probs), 'console problems')
for x in probs: print('PROB', x)
