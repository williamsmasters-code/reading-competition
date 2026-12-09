"""Landing page: 2026 results kept in the page (no database) + Facebook post section (Layout Option A).

Serves site/ itself on :8768 with the real (gitignored) config.js if present, otherwise a config that
points at a Supabase host that does not exist, so the page is in LIVE mode with an unreachable database.
Checks: results shown straight away and unchanged, no Supabase request from the landing page, no console
errors, the Facebook section (embed src, title, lazy, fallback link, nav button, scaling at 360px),
the service worker version, and that DEMO mode (?demo=1) still uses the demo data."""
import json, os, re, shutil, subprocess, sys, tempfile, time, zipfile
from playwright.sync_api import sync_playwright

T = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(T, '..', 'site')
PORT = 8768
B = f'http://127.0.0.1:{PORT}/reading-competition/'
SHOTS = '/workspace/reading_competition/build-screenshots/'
BACKUP = '/workspace/backups/MCRC_Backup_2026-12-08.zip'
EMBED = ('https://www.facebook.com/plugins/post.php?href=https%3A%2F%2Fwww.facebook.com%2FMinOfCPMA%2Fposts%2F'
         'pfbid0RoXUujxYRTTCehqGpebtd8pVTdTC739oGf2oUuewiTeDRdKBQssxntBUHGyPVVKzl&show_text=true&width=500')
POST = 'https://www.facebook.com/MinOfCPMA/posts/pfbid0RoXUujxYRTTCehqGpebtd8pVTdTC739oGf2oUuewiTeDRdKBQssxntBUHGyPVVKzl'

notes, probs = [], []
def ok(c, m): notes.append(('PASS ' if c else 'FAIL ') + m)

# ---- expected results: from the backup's finalization snapshot (what public_landing() returned) ----
expected = None
if os.path.exists(BACKUP):
    with zipfile.ZipFile(BACKUP) as z:
        sql = z.read('mcrc_backup_2026-12-08/02_database/03_data_PRIVATE.sql').decode()
    m = re.search(r"INSERT INTO public\.finalization .*?'(\[.*?\])'", sql)
    expected = sorted(json.loads(m.group(1)), key=lambda r: r['place'])
    src = 'backup zip'
else:
    expected = [
        {'place': 1, 'name': 'Hopey De Roche', 'school': 'St. Thomas Aquinas Catholic', 'total': 534},
        {'place': 2, 'name': 'Antonio Joseph', 'school': 'Our Lady of the Rosary Catholic', 'total': 459},
        {'place': 3, 'name': 'Ava-Ruth McLawrence', 'school': 'Dover Government School', 'total': 452},
        {'place': 4, 'name': 'Demiah Boatswain', 'school': 'Hillsborough Government School', 'total': 451},
        {'place': 5, 'name': 'Nahkara George', 'school': 'Mt. Pleasant Government School', 'total': 390},
        {'place': 6, 'name': 'Tegan Alexis', 'school': 'Harvey Vale Government School', 'total': 340}]
    src = 'fallback list'
ok(len(expected) == 6, f'expected results loaded from {src}: 6 readers')

tmp = tempfile.mkdtemp(prefix='mcrc_landing_')
shutil.copytree(SITE, os.path.join(tmp, 'reading-competition'))
cfg = os.path.join(tmp, 'reading-competition', 'config.js')
if not os.path.exists(cfg):
    open(cfg, 'w').write('window.MCRC_CONFIG = { SUPABASE_URL: "https://unreachable-project.supabase.co", SUPABASE_ANON_KEY: "sb_publishable_test_only_not_a_real_key_000" };\n')
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1', '--directory', tmp], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)

def watch(pg, tag):
    pg.on('console', lambda m: m.type in ('error', 'warning') and probs.append((tag, m.type, m.text[:160], (m.location or {}).get('url', '')[:100])))
    pg.on('pageerror', lambda e: probs.append((tag, 'pageerror', str(e)[:160])))

try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--disable-http2'])   # --disable-http2: only so Facebook's CDN images render in headless screenshots
        for tag, (w, h) in {'laptop': (1366, 768), 'phone': (390, 844), 'small-phone': (360, 740)}.items():
            ctx = b.new_context(viewport={'width': w, 'height': h})
            pg = ctx.new_page(); watch(pg, tag)
            supa = []
            pg.on('request', lambda r: supa.append(r.url) if 'supabase' in r.url else None)
            pg.goto(B + 'index.html', wait_until='load')
            ok(pg.evaluate('MC.demo') is False, f'{tag}: page is in LIVE mode (config.js present)')
            early = pg.inner_text('#results-body')
            ok('Loading' not in early and 'Hopey De Roche' in early, f'{tag}: results are in the page at load (no "Loading…")')
            pg.wait_for_timeout(4000)
            rows = pg.evaluate("""()=>Array.from(document.querySelectorAll('#results-body .standings tbody tr')).map(tr=>{
                const tds=tr.querySelectorAll('td'); return {place:+tds[0].textContent.trim(), name:tds[1].querySelector('strong').textContent.trim(),
                school:tds[1].querySelector('.schl').textContent.trim(), total:+tds[2].textContent.trim()}})""")
            ok(rows == [{k: r[k] for k in ('place', 'name', 'school', 'total')} for r in expected], f'{tag}: standings = published results ({src}) ' + ('' if rows == [{k: r[k] for k in ('place', 'name', 'school', 'total')} for r in expected] else json.dumps(rows)))
            pods = pg.evaluate("""()=>Array.from(document.querySelectorAll('#results-body .podium .pod')).map(d=>[d.querySelector('.nm').textContent.trim(), d.querySelector('.tt').textContent.replace('Total','').trim()])""")
            ok(pods == [[r['name'], str(r['total'])] for r in expected[:3]] and len(pods) == 3, f'{tag}: podium top 3 matches')
            rt = pg.inner_text('#results-body')
            ok('Posted December 7, 2026' in rt, f'{tag}: "Posted December 7, 2026"')
            ok('% ' not in rt and not re.search(r'\d\s*%', rt) and 'Total' in rt, f'{tag}: points with "Total" label, no percentages')
            ok('will appear here' not in rt, f'{tag}: placeholder text not shown')
            ok(not supa, f'{tag}: landing page made no Supabase request ' + ('' if not supa else str(supa[:3])))
            banner = pg.inner_text('header.banner')
            ok(pg.locator('#when, .when').count() == 0 and 'December 1' not in banner and 'Starts' not in banner, f'{tag}: no event date / start time in the banner')
            vis = pg.evaluate("()=>document.body.innerText")
            ok('December 1' not in vis and 'Judge login' not in vis, f'{tag}: no visible "December 1" date and no "Judge login" text on the landing page')
            fa = pg.evaluate("()=>[...document.querySelectorAll('[data-flyer-open] img')].map(i=>i.getAttribute('alt')||'')")
            ok(fa and all('December 1' not in a and 'moved to' not in a for a in fa), f'{tag}: flyer alt text / full-size caption has no December 1 sentence')
            links = pg.evaluate("()=>Array.from(document.querySelectorAll('a[href]')).map(a=>a.getAttribute('href')).filter(h=>/login/i.test(h))")
            ok(not links, f'{tag}: nothing on the landing page links to login.html {links}')
            navtxt = [x.strip() for x in pg.locator('nav.nav a:visible').all_inner_texts()]
            ok(navtxt == ['About', '2025 Winner', 'Results', 'On Facebook'], f'{tag}: top menu = {navtxt}')
            ok(not pg.is_visible('#photos'), f'{tag}: photo gallery hidden (no photos)')
            # Facebook section
            fb = pg.locator('#facebook')
            ok(fb.count() == 1, f'{tag}: Facebook section present')
            order = pg.evaluate("""()=>{const m=[...document.querySelectorAll('main > section')].map(s=>s.id); return m.indexOf('facebook') - m.indexOf('results')}""")
            ok(order == 1, f'{tag}: Facebook section comes right after the results')
            ok(pg.inner_text('#fb-h').strip().startswith('2026 Competition on Facebook'), f'{tag}: heading "2026 Competition on Facebook"')
            ok('Draft' not in pg.inner_text('body'), f'{tag}: no "Draft wording" labels')
            ifr = pg.locator('#facebook iframe')
            ok(ifr.count() == 1 and ifr.get_attribute('src') == EMBED, f'{tag}: embed src exactly as Daniel gave it')
            ok(bool((ifr.get_attribute('title') or '').strip()), f'{tag}: iframe has a title')
            ok(ifr.get_attribute('loading') == 'lazy', f'{tag}: iframe loading="lazy"')
            fl = pg.locator('#facebook .fb-fallback a')
            ok(fl.count() == 1 and fl.get_attribute('href') == POST and fl.get_attribute('target') == '_blank' and 'noopener' in (fl.get_attribute('rel') or ''), f'{tag}: fallback link to the post (new tab, noopener)')
            ok("Can't see the post?" in pg.inner_text('#facebook .fb-fallback') and 'View the post on Facebook' in pg.inner_text('#facebook .fb-fallback'), f'{tag}: fallback wording')
            nav = pg.locator('nav.nav a[href="#facebook"]')
            ok(nav.count() == 1 and nav.inner_text().strip() == 'On Facebook', f'{tag}: "On Facebook" top-menu button')
            sw = pg.evaluate("""()=>[document.documentElement.scrollWidth, document.documentElement.clientWidth]""")
            ok(sw[0] <= sw[1], f'{tag}: no horizontal overflow {sw}')
            box = pg.evaluate("""()=>{const b=document.querySelector('[data-fb-scale]').getBoundingClientRect();const f=document.querySelector('#facebook iframe').getBoundingClientRect();return [Math.round(b.width),Math.round(b.height),Math.round(b.left),Math.round(b.right),Math.round(f.right)]}""")
            ok(box[3] <= w and box[4] <= w + 1, f'{tag}: embed fits inside the screen {box}')
            ctx.close()

        # service worker
        ctx = b.new_context(viewport={'width': 1366, 'height': 768})
        pg = ctx.new_page(); watch(pg, 'sw')
        pg.goto(B + 'index.html', wait_until='load')
        pg.wait_for_timeout(2500)
        ver = pg.evaluate("""async()=>{const ks=await caches.keys(); return ks}""")
        ok('mcrc-shell-v1.3.1' in ver, f'service worker cache is v1.3.1: {ver}')
        swsrc = open(os.path.join(SITE, 'sw.js')).read()
        ok("u.origin !== location.origin) return" in swsrc and 'facebook' not in swsrc.lower(), 'service worker ignores cross-origin requests (Facebook embed not intercepted)')
        ctx.close()

        # DEMO mode still uses the demo data
        ctx = b.new_context(viewport={'width': 1024, 'height': 768})
        pg = ctx.new_page(); watch(pg, 'demo')
        pg.goto(B + 'index.html?demo=1&scenario=mid', wait_until='load'); pg.wait_for_timeout(1500)
        t = pg.inner_text('#results-body')
        ok('will appear here' in t and 'Hopey De Roche' not in t, 'demo (scenario=mid): demo "results will appear" placeholder, static results replaced')
        pg.goto(B + 'index.html?demo=1&scenario=posted', wait_until='load'); pg.wait_for_timeout(1500)
        t = pg.inner_text('#results-body')
        ok(pg.locator('#results-body .podium .pod').count() == 3 and 'Hopey De Roche' not in t, 'demo (scenario=posted): demo example results shown')
        ctx.close()
        b.close()
finally:
    srv.terminate()
    shutil.rmtree(tmp, ignore_errors=True)

print('\n'.join(notes))
for x in probs: print('CONSOLE', x)
print(sum(n.startswith('FAIL') for n in notes), 'failed;', len(probs), 'console problems')
