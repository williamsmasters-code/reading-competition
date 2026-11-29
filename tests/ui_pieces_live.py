"""Reading pieces in live mode: real site + real supabase-js + real SQL (11_reading_pieces.sql) via
the local mock. Site Admin uploads a SYNTHETIC .docx in Setup; nobody (anon, judge, admin) can read
the table directly; the judge's panel stays locked until the Head Judge opens judging; then the
text arrives through get_reading_pieces(); the text is never written to localStorage."""
import re
from playwright.sync_api import sync_playwright
from make_test_docx import make
B = 'http://127.0.0.1:8767/reading-competition/'
MOCK = 'http://127.0.0.1:54321'
DOCX = '/tmp/mcrc_test_piece.docx'; make(DOCX)
notes, probs = [], []
def ok(c, m): notes.append(('PASS ' if c else 'FAIL ') + m)
with sync_playwright() as p:
    br = p.chromium.launch()
    ctx = br.new_context(viewport={'width': 1366, 'height': 800})
    def fwd(route):
        r = route.request; url = r.url.replace('https://mockproj.supabase.co', MOCK)
        try: route.fulfill(response=route.fetch(url=url))
        except Exception: route.abort()
    ctx.route('https://mockproj.supabase.co/**', fwd)
    ctx.route_web_socket(re.compile(r'wss://mockproj\.supabase\.co/.*'), lambda ws: None)
    pg = ctx.new_page()
    pg.on('console', lambda m: m.type == 'error' and not re.search(r'40[0-4]|Failed to load resource', m.text) and probs.append((m.type, m.text)))
    pg.on('pageerror', lambda e: probs.append(('pageerror', str(e))))
    def login(email, dest, pw='Password-123'):
        pg.goto(B + 'index.html'); pg.wait_for_timeout(300)
        pg.evaluate("localStorage.clear(); sessionStorage.clear()")
        pg.goto(B + 'login.html'); pg.fill('input[name=login]', email); pg.fill('input[name=password]', pw); pg.click('#f button[type=submit]')
        pg.wait_for_url('**/' + dest, timeout=15000); pg.wait_for_timeout(1500)
    def tab(h): pg.click(f'nav.tabs [role=tab][aria-controls="{h}"]'); pg.wait_for_timeout(400)
    direct = "(async () => { const c = await MC.client(); const r = await c.from('reading_pieces').select('*'); return JSON.stringify({e: !!r.error, n: (r.data || []).length}); })()"
    try:
        # anon: table and function both closed
        pg.goto(B + 'index.html'); pg.wait_for_timeout(1500)
        t = pg.evaluate(direct); ok('"n":0' in t, 'anon: direct read of reading_pieces returns nothing ' + t)
        r = pg.evaluate("(async () => { const c = await MC.client(); const r = await c.rpc('get_reading_pieces'); return JSON.stringify({e: !!r.error, d: r.data}); })()")
        ok('"e":true' in r, 'anon: get_reading_pieces refused')
        # admin uploads
        login('admin@mock.test', 'admin.html'); tab('setup')
        with pg.expect_file_chooser() as fc: pg.locator('[data-piece-upload]').first.click()
        fc.value.set_files(DOCX); pg.wait_for_selector('.modal'); pg.wait_for_timeout(300)
        pg.click('.modal button[type=submit]'); pg.wait_for_timeout(1500)
        ct = pg.locator('section[aria-labelledby="h-pieces"]').inner_text()
        ok('Uploaded' in ct and 'Test Piece Title' in ct and 'Locked' in ct, 'live: admin uploaded; card shows title, word count, Locked')
        ok('TEST-ONLY' not in pg.inner_text('body') and pg.evaluate("MC.state.pieces.every(p => p.body === null)"), 'live: admin gets no text before unlock')
        t = pg.evaluate(direct); ok('"n":0' in t, 'live: admin cannot read the table directly ' + t)
        # judge: locked
        login('judge1@mock.test', 'judge.html')
        ok(pg.evaluate("MC.state.pieces.every(p => p.body === null && p.title === '')"), 'live: judge gets no text or title before judging opens')
        t = pg.evaluate(direct); ok('"n":0' in t, 'live: judge cannot read the table directly ' + t)
        # head opens reader 1
        login('head@mock.test', 'head.html'); pg.locator('[data-open]').first.click(); pg.wait_for_timeout(1500)
        tab('score')
        ok('TEST-ONLY synthetic paragraph 1' in pg.inner_text('#piece'), 'live: Head Judge sees the text once judging opens')
        login('judge1@mock.test', 'judge.html'); tab('score')
        ok(pg.locator('#piece .piece-text').is_visible() and 'Test Piece Title' in pg.inner_text('#piece'), 'live: judge sees the unlocked piece beside the score sheet')
        ls = pg.evaluate("JSON.stringify(Object.assign({}, localStorage)) + JSON.stringify(Object.assign({}, sessionStorage))")
        ok('TEST-ONLY' not in ls, 'live: piece text is never stored on the device')
        t = pg.evaluate(direct); ok('"n":0' in t, 'live: even after unlock the table itself stays closed ' + t)
        login('admin@mock.test', 'admin.html'); tab('setup')
        ok(pg.locator('[data-piece-read]').count() == 1, 'live: admin gets a Read button after unlock')
    except Exception as e:
        ok(False, 'exception ' + str(e)); pg.screenshot(path='/tmp/pieces_live_fail.png', full_page=True)
    br.close()
for n in notes: print(n)
for x in probs: print('PROBLEM', x)
print('FAIL console problems' if probs else 'PASS no console errors')
