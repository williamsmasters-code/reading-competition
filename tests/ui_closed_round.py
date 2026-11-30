"""Closed round guard (12_closed_round_guard.sql) in demo mode, laptop + phone:
a judge viewing an open reader gets locked live when the Head Judge closes judging (other tab),
the sheet says 'Judging is closed for this reader', score buttons and Finalize are gone, the API
refuses save + finalize, unsaved changes stay on the device and are sent when judging is opened
again; the Head Judge is warned before closing with sheets not turned in, and reopening a sheet
on a closed reader says to open judging again. Screenshots: build-screenshots/closed-*.png"""
import json
from playwright.sync_api import sync_playwright
BASE = 'http://127.0.0.1:8766/reading-competition/'
OUT = '/workspace/reading_competition/build-screenshots/'
notes, probs = [], []
def ok(c, m): notes.append(('PASS ' if c else 'FAIL ') + m)
SIZES = {'laptop': (1366, 800, 1), 'phone': (390, 844, 2)}
with sync_playwright() as p:
    b = p.chromium.launch()
    for sz, (w, h, dpr) in SIZES.items():
        ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=dpr)
        jp, hp = ctx.new_page(), ctx.new_page()
        for pg in (jp, hp):
            pg.on('console', lambda m: m.type in ('error', 'warning') and '404' not in m.text and probs.append((sz, m.type, m.text)))
            pg.on('pageerror', lambda e: probs.append((sz, 'pageerror', str(e))))
        def login(pg, uid, dest):
            pg.goto(BASE + 'login.html?demo=1'); pg.click(f'button[data-id="{uid}"]'); pg.wait_for_url('**/' + dest); pg.wait_for_timeout(600)
        def tab(pg, hid): pg.click(f'nav.tabs [role=tab][aria-controls="{hid}"]'); pg.wait_for_timeout(300)
        def modal_ok(pg): pg.locator('.modal button[type=submit]').last.evaluate('b => b.click()'); pg.wait_for_timeout(500)
        def shot(pg, name):
            pg.evaluate("document.querySelectorAll('.toast').forEach(t => t.hidden = true)"); pg.wait_for_timeout(200); pg.screenshot(path=OUT + name + '.png', full_page=False)
        jp.goto(BASE + 'index.html?demo=1&scenario=mid'); jp.wait_for_timeout(500)
        # Judge B (8 of 10 scored on Reader C, Round 1, open now) is scoring
        login(jp, 'u-j2', 'judge.html'); tab(jp, 'score')
        ok('Example Reader C' in jp.inner_text('#sheet .meta') and jp.locator('#sheet [data-act=final]').count() == 1, f'{sz}: judge B is on the open reader with Finalize available')
        jp.locator('#sheet .crit').nth(8).locator('.score-btn[data-score="4"]').click(); jp.wait_for_timeout(1200)
        st = json.loads(jp.evaluate("localStorage.getItem('mcrc_demo_state_v3')"))
        ok(sum(1 for x in st['scores'] if x['entry_id'] == 'e1_3' and x['judge_id'] == 'u-j2') == 9, f'{sz}: while open a score saves (9 of 10 now)')
        # Head Judge closes judging in another tab: warned first, names who has not turned in
        login(hp, 'u-head', 'head.html'); tab(hp, 'order')
        hp.click('#order-list [data-close="e1_3"]'); hp.wait_for_timeout(400)
        mt = hp.inner_text('.modal')
        ok('Not turned in yet' in mt and 'Example Judge B' in mt and 'Example Judge D' in mt, f'{sz}: Head Judge is warned before closing, with the judges who have not turned in')
        if sz == 'laptop': shot(hp, 'closed-headjudge-close-warning-laptop')
        modal_ok(hp); hp.wait_for_timeout(800)
        # the judge's open sheet locks live (no reload)
        jp.wait_for_timeout(1200)
        txt = jp.inner_text('#sheet')
        ok('Judging is closed for this reader' in txt, f'{sz}: judge sheet shows "Judging is closed for this reader" live')
        ok(jp.locator('#sheet [data-act=final]').count() == 0 and jp.locator('#sheet [data-act=save]').count() == 0, f'{sz}: Finalize and Save draft are gone')
        ok(jp.locator('#sheet .score-btn:not([disabled])').count() == 0 and jp.locator('#sheet .comment-in:not([readonly])').count() == 0, f'{sz}: score buttons disabled and comments read-only')
        ok('Judging closed' in jp.inner_text('#sheet .total-bar'), f'{sz}: total bar chip says Judging closed')
        if sz == 'laptop': shot(jp, 'closed-judge-sheet-locked-laptop')
        # a stale tab / device calling the API directly is refused
        e1 = jp.evaluate("MC.api.saveScores('e1_3', [{criterion_id: 'c10', score: 5, comment: ''}]).then(() => 'saved', e => e.message)")
        e2 = jp.evaluate("MC.api.turnIn('e1_3').then(() => 'turned in', e => e.message)")
        ok('Judging is closed for this reader' in e1, f'{sz}: save refused on a closed reader: {e1}')
        ok('Judging is closed for this reader' in e2, f'{sz}: finalize refused on a closed reader: {e2}')
        # reader list
        tab(jp, 'readers')
        row = jp.locator('#readers-list .rrow', has_text='Example Reader C').first
        ok('Closed · not turned in · 9/10' in row.inner_text() and row.locator('[data-pick]').inner_text().strip() == 'View', f'{sz}: reader list row: Closed · not turned in · 9/10, View')
        # unsaved change made on a stale device stays and is sent after the Head Judge opens judging again
        jp.evaluate("localStorage.setItem('mcrc_pending_u-j2_e1_3', JSON.stringify({c10: {score: 3, comment: 'late'}}))")
        jp.reload(); jp.wait_for_timeout(1200); tab(jp, 'readers'); jp.locator('#readers-list .rrow', has_text='Example Reader C').first.locator('[data-pick]').click(); jp.wait_for_timeout(600)
        ok(jp.evaluate("localStorage.getItem('mcrc_pending_u-j2_e1_3')") is not None, f'{sz}: change made after close is kept on the device (not thrown away)')
        ok('did not reach the server' in jp.inner_text('#sheet [data-closed]'), f'{sz}: the closed message says the change is kept and will be sent if judging is opened again')
        # Head Judge tag + reopen sheet on a closed reader
        tab(hp, 'score')
        ok('Example Reader C · Round 1 (closed)' in hp.inner_text('#hj-pick') or 'Example Reader C · Round 1 (turned in)' in hp.inner_text('#hj-pick'), f'{sz}: Head Judge picker tags the closed reader')
        tab(hp, 'order'); hp.click('#order-list [data-open="e1_3"]'); hp.wait_for_timeout(300); modal_ok(hp); hp.wait_for_timeout(1500)
        jp.wait_for_timeout(1500)
        st = json.loads(jp.evaluate("localStorage.getItem('mcrc_demo_state_v3')"))
        ok(any(x for x in st['scores'] if x['entry_id'] == 'e1_3' and x['judge_id'] == 'u-j2' and x['criterion_id'] == 'c10' and x['score'] == 3), f'{sz}: after Open judging again the kept change was sent')
        ok(jp.locator('#sheet [data-act=final]').count() == 1, f'{sz}: Finalize is back once judging is open again')
        jp.locator('#sheet .crit').nth(9).locator('.score-btn[data-score="5"]').click(); jp.wait_for_timeout(800)
        jp.click('#sheet [data-act=final]'); jp.wait_for_timeout(300); modal_ok(jp); jp.wait_for_timeout(800)
        st = json.loads(jp.evaluate("localStorage.getItem('mcrc_demo_state_v3')"))
        ok(any(x for x in st['sheets'] if x['entry_id'] == 'e1_3' and x['judge_id'] == 'u-j2' and x['status'] == 'turned_in'), f'{sz}: judge B finalized while open')
        hp.reload(); hp.wait_for_timeout(1000); tab(hp, 'order')
        hp.click('#order-list [data-close="e1_3"]'); hp.wait_for_timeout(400)
        if hp.locator('.modal').count(): modal_ok(hp)
        hp.wait_for_timeout(600)
        tab(hp, 'all'); hp.wait_for_timeout(300)
        btn = hp.locator('[data-reopen="e1_3|u-j2"]')
        ok(btn.count() == 1, f'{sz}: Head Judge has a Reopen button for judge B on the closed reader')
        btn.click(); hp.wait_for_timeout(300)
        ok('open judging for this reader again' in hp.inner_text('.modal'), f'{sz}: reopen on a closed reader says to open judging again')
        modal_ok(hp); hp.wait_for_timeout(800)
        st = json.loads(hp.evaluate("localStorage.getItem('mcrc_demo_state_v3')"))
        ok(any(x for x in st['sheets'] if x['entry_id'] == 'e1_3' and x['judge_id'] == 'u-j2' and x['status'] == 'draft'), f'{sz}: sheet reopened (draft) while the reader stays closed')
        jp.wait_for_timeout(1200)
        t = jp.inner_text('#sheet')
        ok('Judging is closed for this reader' in t and 'Turned in' not in t and jp.locator('#sheet [data-act=final]').count() == 0, f'{sz}: the reopened sheet updates live and stays locked for the judge until judging is opened again')
        ctx.close()
    b.close()
for n in notes: print(n)
print('console problems:', probs if probs else 'none')
if probs: print('FAIL console problems')
