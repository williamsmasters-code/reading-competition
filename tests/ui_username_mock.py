"""Usernames (Option C, Nov 26 2026): the login box takes a username OR an email.
Live mode against the local mock Supabase + the real admin-users Edge Function + real SQL (09_usernames.sql),
then a short demo-mode check. Screenshots: login-username-laptop/phone, admin-username-form-laptop."""
import re, json, urllib.request
from playwright.sync_api import sync_playwright
B = 'http://127.0.0.1:8767/reading-competition/'; D = 'http://127.0.0.1:8766/reading-competition/'; MOCK = 'http://127.0.0.1:54321'
OUT = '/workspace/reading_competition/build-screenshots/'
notes, probs = [], []
def ok(c, m): notes.append(('PASS ' if c else 'FAIL ') + m)
def call(path):
    return json.loads(urllib.request.urlopen(MOCK + path).read() or b'{}')
pw_ok = lambda e, p: call(f'/mock/password_ok?email={e}&password={p}')['ok']
with sync_playwright() as p:
    br = p.chromium.launch()
    ctx = br.new_context(viewport={'width': 1280, 'height': 800})
    ctx.route('https://mockproj.supabase.co/**', lambda r: r.fulfill(response=r.fetch(url=r.request.url.replace('https://mockproj.supabase.co', MOCK))))
    ctx.route_web_socket(re.compile(r'wss://.*'), lambda ws: None)
    pg = ctx.new_page()
    pg.on('console', lambda m: m.type in ('error', 'warning') and 'config.js' not in (m.location or {}).get('url', '') and probs.append((m.type, m.text)))
    pg.on('pageerror', lambda e: probs.append(('pageerror', str(e))))
    def fresh(): pg.goto(B + 'index.html'); pg.evaluate("localStorage.clear(); sessionStorage.clear()"); pg.goto('about:blank')
    def login(who, pw='Password-123', dest=None):
        fresh(); pg.goto(B + 'login.html'); pg.fill('input[name=login]', who); pg.fill('input[name=password]', pw); pg.click('#f button[type=submit]')
        if not dest: pg.wait_for_timeout(2500); return False
        try: pg.wait_for_url('**/' + dest, timeout=10000); pg.wait_for_timeout(1500); return True
        except Exception: return False
    def users(): pg.click('nav.tabs [aria-controls=users]'); pg.wait_for_timeout(400)
    def submit(): pg.locator('.modal button[type=submit]').last.evaluate('b => b.click()'); pg.wait_for_timeout(2200)
    def row(text): return pg.locator('#users-table tr', has_text=text)
    def modal_err(): return pg.inner_text('.modal [data-err]') if pg.locator('.modal [data-err]:not([hidden])').count() else ''
    def cancel(): pg.locator('.modal [data-cancel]').click(); pg.wait_for_timeout(300)
    try:
        # --- login page ---
        pg.goto(B + 'login.html'); pg.wait_for_timeout(800)
        ok('Username or email' in pg.inner_text('#f'), 'login field is labelled "Username or email"')
        ok(pg.get_attribute('input[name=login]', 'type') == 'text' and pg.get_attribute('input[name=login]', 'autocomplete') == 'username', 'login field is a plain text box (autocomplete=username)')
        # --- email login still works for the existing accounts ---
        ok(login('admin@mock.test', dest='admin.html'), 'email login: Site Admin signs in with email as before')
        ok(login('JUDGE1@Mock.test', dest='judge.html'), 'email login: judge signs in with email (any case)')
        login('judge1@mock.test', 'wrong-pass'); ok('do not match' in pg.inner_text('#msg'), 'email login: wrong password refused')
        login('nobody.at.all'); ok('do not match' in pg.inner_text('#msg'), 'unknown username refused with the same message')
        login('bad name!'); ok('do not match' in pg.inner_text('#msg'), 'badly formed username refused with the same message')
        # --- admin creates a username-only judge ---
        ok(login('admin@mock.test', dest='admin.html'), 'admin signed in'); users()
        ok('Username: none' in pg.inner_text('#users-table'), 'existing accounts show "Username: none" until one is set')
        pg.click('#add-user'); pg.wait_for_timeout(300)
        ok(pg.locator('.modal [name=username]').count() == 1, 'Add user dialog has a Username field')
        ok(pg.is_disabled('.modal [name=send_email]'), '"Send login email" greyed out with no email')
        pg.fill('.modal [name=full_name]', 'Mock Judge Six'); pg.fill('.modal [name=username]', 'Mock.Six'); pg.fill('.modal [name=password]', 'Six-pass-666')
        ok(pg.input_value('.modal [name=username]') == 'mock.six', 'username is lowercased as it is typed')
        pg.evaluate("document.querySelectorAll('.toast').forEach(t => t.hidden = true)")
        pg.set_viewport_size({'width': 1280, 'height': 1000}); pg.wait_for_timeout(300)
        pg.screenshot(path=OUT + 'admin-username-form-laptop.png'); pg.set_viewport_size({'width': 1280, 'height': 800})
        submit()
        ok(pg.locator('.modal').count() == 0, 'username-only account created (no email asked for)')
        t = pg.inner_text('#users-table'); r6 = row('Mock Judge Six').inner_text() if row('Mock Judge Six').count() else ''
        ok('mock.six' in r6 and 'Email: none' in r6, 'users list shows the username and "Email: none"')
        ok('mcrc.local' not in pg.inner_text('body'), 'the hidden @mcrc.local email is never shown')
        ok(pw_ok('mock.six@mcrc.local', 'Six-pass-666'), 'Supabase Auth holds the hidden login email mock.six@mcrc.local')
        pg.click('nav.tabs [aria-controls=judges]'); pg.wait_for_timeout(300)
        ok('Mock Judge Six' in pg.inner_text('#panel-list'), 'new judge added to the panel')
        # duplicate username
        users(); pg.click('#add-user'); pg.wait_for_timeout(300)
        pg.fill('.modal [name=full_name]', 'Copy Cat'); pg.fill('.modal [name=username]', 'mock.six'); pg.fill('.modal [name=password]', 'Copy-pass-11'); submit()
        ok('already taken' in (pg.inner_text('body')), 'a username that is taken is refused')
        if pg.locator('.modal').count(): cancel()
        pg.click('#add-user'); pg.wait_for_timeout(300)
        pg.fill('.modal [name=full_name]', 'No Login'); pg.fill('.modal [name=password]', 'Nope-pass-11'); submit()
        ok('username or an email' in modal_err(), 'no username and no email: asked for one'); cancel()
        pg.click('#add-user'); pg.wait_for_timeout(300)
        pg.fill('.modal [name=full_name]', 'Bad Name'); pg.fill('.modal [name=username]', 'ab'); pg.fill('.modal [name=password]', 'Nope-pass-11'); submit()
        ok('3 to 30' in modal_err(), 'too-short username refused'); cancel()
        # --- username login ---
        ok(login('mock.six', 'Six-pass-666', 'judge.html'), 'username login: new judge signs in with username mock.six')
        ok('Mock Judge Six' in pg.inner_text('#who') and pg.locator('#embtn').count() == 0, 'top bar shows the name; no "Change email" for a username-only account')
        ok('mcrc.local' not in pg.inner_text('body'), 'judge console never shows the hidden email')
        ok(login('  MOCK.SIX ', 'Six-pass-666', 'judge.html'), 'username login ignores case and outer spaces')
        login('mock.six', 'wrong-pass'); ok('do not match' in pg.inner_text('#msg'), 'username login: wrong password refused')
        # --- admin gives an existing (email) judge a username ---
        login('admin@mock.test', dest='admin.html'); users()
        row('judge1@mock.test').locator('[data-uedit]').click(); pg.wait_for_timeout(300)
        pg.fill('.modal [name=username]', 'judge.one'); submit()
        ok('judge.one' in row('judge1@mock.test').inner_text(), 'admin set a username on an existing email account')
        ok(login('judge.one', dest='judge.html'), 'that judge signs in with the new username')
        ok(login('judge1@mock.test', dest='judge.html'), '...and still with their email')
        # --- rename a username-only account: hidden email follows ---
        login('admin@mock.test', dest='admin.html'); users()
        row('Mock Judge Six').locator('[data-uedit]').click(); pg.wait_for_timeout(300)
        pg.fill('.modal [name=username]', ''); submit()
        ok('needs a username' in modal_err(), 'cannot remove the username of a username-only account')
        pg.fill('.modal [name=username]', 'mock.seven'); submit()
        ok('mock.seven' in row('Mock Judge Six').inner_text(), 'username changed to mock.seven')
        ok(pw_ok('mock.seven@mcrc.local', 'Six-pass-666') and not pw_ok('mock.six@mcrc.local', 'Six-pass-666'), 'hidden login email changed with the username')
        # reset password on a username-only account: no email option
        row('Mock Judge Six').locator('[data-upw]').click(); pg.wait_for_timeout(300)
        ok(pg.locator('.modal [name=send_email]').count() == 0 and 'no email' in pg.inner_text('.modal'), 'Reset password: no "Send login email" box when there is no email')
        pg.fill('.modal [name=pw]', 'Seven-pass-777'); submit()
        ok(login('mock.six', 'Seven-pass-777') is False and 'do not match' in pg.inner_text('#msg'), 'old username no longer signs in')
        ok(login('mock.seven', 'Seven-pass-777', 'judge.html'), 'new username + reset password sign in')
        # add a real email, then remove it again
        login('admin@mock.test', dest='admin.html'); users()
        row('Mock Judge Six').locator('[data-uemail]').click(); pg.wait_for_timeout(300)
        pg.fill('.modal [name=email]', 'six@mock.test'); submit()
        ok('six@mock.test' in row('Mock Judge Six').inner_text(), 'admin added a real email to the username account')
        ok(login('six@mock.test', 'Seven-pass-777', 'judge.html') and pg.locator('#embtn').count() == 1, 'email login works; "Change email" is back')
        ok(login('mock.seven', 'Seven-pass-777', 'judge.html'), 'username login still works after adding the email')
        login('admin@mock.test', dest='admin.html'); users()
        row('Mock Judge Six').locator('[data-uemail]').click(); pg.wait_for_timeout(300)
        pg.fill('.modal [name=email]', ''); submit()
        ok('Email: none' in row('Mock Judge Six').inner_text() and pw_ok('mock.seven@mcrc.local', 'Seven-pass-777'), 'email removed: back to the hidden login email')
        row('judge2@mock.test').locator('[data-uemail]').click(); pg.wait_for_timeout(300)
        pg.fill('.modal [name=email]', ''); submit()
        ok('needs an email' in modal_err(), 'cannot remove the email of an account without a username'); cancel()
        # --- Head Judge sees names, never hidden emails ---
        ok(login('head@mock.test', dest='head.html'), 'Head Judge signs in with email')
        b = pg.inner_text('body'); ok('mcrc.local' not in b, 'Head Judge console shows no hidden email')
        # --- screenshots of the login page ---
        fresh(); pg.goto(B + 'login.html'); pg.wait_for_timeout(800); pg.fill('input[name=login]', 'delon'); pg.fill('input[name=password]', 'password1')
        pg.screenshot(path=OUT + 'login-username-laptop.png')
        ph = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        ph.route('https://mockproj.supabase.co/**', lambda r: r.fulfill(response=r.fetch(url=r.request.url.replace('https://mockproj.supabase.co', MOCK))))
        pp = ph.new_page(); pp.goto(B + 'login.html'); pp.wait_for_timeout(1000); pp.fill('input[name=login]', 'delon'); pp.fill('input[name=password]', 'password1')
        ok(pp.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), 'phone: login page has no sideways scroll')
        pp.screenshot(path=OUT + 'login-username-phone.png', full_page=True); ph.close()
        # --- demo mode ---
        dm = br.new_context(viewport={'width': 1280, 'height': 800}); dp = dm.new_page()
        dp.on('pageerror', lambda e: probs.append(('demo pageerror', str(e))))
        dp.goto(D + 'index.html?demo=1&scenario=mid'); dp.wait_for_timeout(500)
        dp.goto(D + 'login.html'); dp.fill('input[name=login]', 'example.judge.e'); dp.click('#f button[type=submit]')
        try: dp.wait_for_url('**/judge.html', timeout=8000); dok = True
        except Exception: dok = False
        ok(dok and 'Example Judge E' in dp.inner_text('#who'), 'demo: username login (example.judge.e)')
        dp.evaluate("MC.api.signOut()"); dp.goto(D + 'login.html'); dp.fill('input[name=login]', 'example.admin@example.com'); dp.click('#f button[type=submit]')
        try: dp.wait_for_url('**/admin.html', timeout=8000); dok = True
        except Exception: dok = False
        ok(dok, 'demo: email login (example.admin@example.com)')
        dp.click('nav.tabs [aria-controls=users]'); dp.wait_for_timeout(300)
        ok('mcrc.local' not in dp.inner_text('body') and 'example.judge.e' in dp.inner_text('#users-table'), 'demo: users list shows usernames, hides the hidden email')
        dp.click('#add-user'); dp.wait_for_timeout(300)
        dp.fill('.modal [name=full_name]', 'Demo Judge Z'); dp.fill('.modal [name=username]', 'demo.z'); dp.fill('.modal [name=password]', 'Demo-pass-11')
        dp.locator('.modal button[type=submit]').click(); dp.wait_for_timeout(800)
        rz = dp.locator('#users-table tr', has_text='Demo Judge Z')
        ok(rz.count() == 1 and 'demo.z' in rz.inner_text() and 'Email: none' in rz.inner_text(), 'demo: admin created a username-only judge')
        dp.evaluate("MC.api.signOut()"); dp.goto(D + 'login.html'); dp.fill('input[name=login]', 'demo.z'); dp.click('#f button[type=submit]')
        try: dp.wait_for_url('**/judge.html', timeout=8000); dok = True
        except Exception: dok = False
        ok(dok, 'demo: the new username-only judge signs in with the username')
        dm.close()
    except Exception as e:
        notes.append('FAIL exception: ' + str(e).split(chr(10))[0])
    br.close()
print('\n'.join(notes))
for x in probs: print('CONSOLE', x)
print(sum(n.startswith('FAIL') for n in notes), 'failed;', len(probs), 'console problems')
