"""Reading pieces in demo mode (EXAMPLE placeholder text only): judge panel beside the score sheet
with a compact header (no title or caption), worded Smaller/Bigger text, Expand (large reader;
Back to scoring / Escape / focus return), and on a laptop an adjustable-width divider
(drag and arrow keys, remembered). Locked until the Head Judge opens judging in that
round; Hide / Show and text size remembered; phone: folds above the sheet, no divider, Expand
is full screen. Site Admin Setup card: upload a SYNTHETIC .docx (converted in the browser),
label/word count only before unlock (field: "Label (shown only on this Setup card)"), Read
after headed with the item name; Head Judge sees it on My score sheet; landing shows Tuesday,
December 1, 2026.
Screenshots: build-screenshots/pieces-*.png, landing-dec1-laptop.png, pieces-c-*.png,
pieces-bc-adjusted-laptop.png"""
import json
from playwright.sync_api import sync_playwright
from make_test_docx import make
BASE = 'http://127.0.0.1:8766/reading-competition/'
OUT = '/workspace/reading_competition/build-screenshots/'
DOCX = '/tmp/mcrc_test_piece.docx'; make(DOCX)
notes, probs = [], []
def ok(c, m): notes.append(('PASS ' if c else 'FAIL ') + m)
SIZES = {'laptop': (1366, 800, 1), 'phone': (390, 844, 2)}
with sync_playwright() as p:
    b = p.chromium.launch()
    for sz, (w, h, dpr) in SIZES.items():
        ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=dpr); pg = ctx.new_page()
        pg.on('console', lambda m: m.type in ('error', 'warning') and '404' not in m.text and probs.append((sz, m.type, m.text)))
        pg.on('pageerror', lambda e: probs.append((sz, 'pageerror', str(e), (e.stack or '')[:400])))
        def login(uid, dest):
            try: pg.evaluate("window.MC && MC.api && MC.api.signOut && MC.api.signOut()")
            except Exception: pass
            pg.goto(BASE + 'login.html?demo=1'); pg.click(f'button[data-id="{uid}"]'); pg.wait_for_url('**/' + dest); pg.wait_for_timeout(700)
        def tab(hid): pg.click(f'nav.tabs [role=tab][aria-controls="{hid}"]'); pg.wait_for_timeout(350)
        def shot(name, full=False):
            pg.evaluate("document.activeElement && document.activeElement.blur(); document.querySelectorAll('.toast').forEach(t => t.hidden = true)")
            pg.wait_for_timeout(250); pg.screenshot(path=OUT + name + '.png', full_page=full)
        def all_locked():  # like a fresh competition: nobody opened yet
            pg.evaluate("""() => { const k = 'mcrc_demo_state_v3'; const s = JSON.parse(localStorage.getItem(k));
              s.entries.forEach(e => { e.judging_status = 'not_opened'; }); s.scores = []; s.sheets = []; localStorage.setItem(k, JSON.stringify(s)); }""")
        def clear_piece_prefs():
            pg.evaluate("""() => { localStorage.removeItem('mcrc_piece_hidden_wide'); localStorage.removeItem('mcrc_piece_hidden_narrow');
              localStorage.removeItem('mcrc_piece_size'); localStorage.removeItem('mcrc_piece_col'); }""")
        pg.goto(BASE + 'index.html?demo=1&scenario=mid'); pg.wait_for_timeout(500)
        if sz == 'laptop':
            t = pg.inner_text('body')
            ok('Tuesday, December 1, 2026' in t, 'landing: banner says Tuesday, December 1, 2026')
            ok('EXAMPLE placeholder' not in t, 'landing: no piece text on the public page')
            shot('landing-dec1-laptop')
        clear_piece_prefs()
        # ---------- Judge, mid-event (Round 1 open) ----------
        login('u-j1', 'judge.html'); tab('score')
        panel = pg.locator('#piece')
        if sz == 'laptop':
            ok(panel.is_visible() and pg.locator('#piece .piece-text').is_visible(), 'laptop: Reading piece panel shows beside the score sheet')
            bx = pg.locator('#sheet').bounding_box(); px = panel.bounding_box()
            ok(px['x'] > bx['x'] + bx['width'] - 5 and abs(px['y'] - bx['y']) < 60, f'laptop: panel is to the right of the sheet ({int(bx["x"])},{int(px["x"])})')
            ok(390 <= px['width'] <= 450, f'laptop: default width is today\'s clamp(19rem, 30vw, 27rem) (~410px at 1366; got {int(px["width"])})')
            ok('EXAMPLE placeholder' in pg.inner_text('#piece .piece-text'), 'judge sees the Round 1 piece text (Round 1 is open)')
            ok(pg.get_attribute('#piece [data-piece-round="1"]', 'aria-pressed') == 'true', 'Round 1 tab selected for the Round 1 reader')
            ok('🔒' in pg.inner_text('#piece [data-piece-round="2"]'), 'Round 2 tab shows a lock')
            ok('For judges only' in pg.inner_text('#piece'), 'judges-only note shown')
            ok(pg.locator('#piece .piece-title, #piece .piece-head, #piece .piece-sub').count() == 0, 'laptop: no bold title block or Round · Item caption')
            ok('EXAMPLE piece for Just Harriet' not in pg.inner_text('#piece'), 'laptop: stored piece title is not shown in the judge panel')
            ok(pg.locator('#piece [data-piece-size="-1"]').inner_text().strip() == 'Smaller text' and pg.locator('#piece [data-piece-size="1"]').inner_text().strip() == 'Bigger text', 'worded Smaller text / Bigger text buttons')
            ok(pg.locator('#piece [aria-label="Text size"]').get_attribute('role') == 'group', 'text-size buttons are a labelled group')
            ok(pg.locator('#piece [data-piece-expand="1"]').is_visible() and pg.locator('#piece [data-piece-expand="1"]').inner_text().strip() == 'Expand', 'Expand button shown when the piece is open')
            sw = pg.evaluate('document.documentElement.scrollWidth'); ok(sw <= w, f'laptop: no sideways scroll ({sw})')
            shot('pieces-panel-laptop'); shot('pieces-c-panel-laptop')

            pg.click('#piece [data-piece-round="2"]'); pg.wait_for_timeout(200)
            ok('Available when the Head Judge opens judging for Round 2.' in pg.inner_text('#piece'), 'Round 2 tab: locked message')
            ok(pg.locator('#piece .piece-text').count() == 0, 'Round 2: no text on the page while locked')
            ok(pg.locator('#piece [data-piece-expand="1"]').count() == 0, 'locked round: no Expand button')
            pg.click('#piece [data-piece-round="1"]'); pg.wait_for_timeout(200)

            before = pg.evaluate("getComputedStyle(document.querySelector('#piece .piece-text')).fontSize")
            pg.click('#piece [data-piece-size="1"]'); pg.click('#piece [data-piece-size="1"]'); pg.wait_for_timeout(150)
            after = pg.evaluate("getComputedStyle(document.querySelector('#piece .piece-text')).fontSize")
            ok(float(after[:-2]) > float(before[:-2]), f'Bigger text makes the type larger ({before} -> {after})')

            # Expand: open, focus, size carries over, Back to scoring, Escape
            pg.click('#piece [data-piece-expand="1"]'); pg.wait_for_timeout(300)
            ov = pg.locator('#piece-overlay')
            ok(ov.is_visible(), 'Expand opens the large reader')
            ok(pg.get_attribute('#piece [data-piece-expand="1"]', 'aria-expanded') == 'true', 'Expand is aria-expanded true while open')
            ok(pg.evaluate("!!(document.activeElement && document.getElementById('piece-overlay') && document.getElementById('piece-overlay').contains(document.activeElement))"), 'focus moves into the reader')
            dw = pg.locator('.piece-drawer').bounding_box()['width']
            ok(0.72 * w <= dw <= 0.85 * w, f'laptop reader is about 78% wide ({int(dw)} of {w})')
            ok('EXAMPLE placeholder' in pg.inner_text('#piece-overlay .piece-text') and 'For judges only' in pg.inner_text('#piece-overlay'), 'reader shows the piece and the judges-only note')
            ok(pg.evaluate("getComputedStyle(document.querySelector('#piece-overlay .piece-text')).fontSize") == after, 'text size setting applies in the reader')
            pg.click('#piece-overlay [data-piece-size="-1"]'); pg.wait_for_timeout(100)
            mid = pg.evaluate("getComputedStyle(document.querySelector('#piece-overlay .piece-text')).fontSize")
            panel_sz = pg.evaluate("getComputedStyle(document.querySelector('#piece .piece-text')).fontSize")
            ok(float(mid[:-2]) < float(after[:-2]) and mid == panel_sz, f'Smaller text in the reader also updates the panel ({after} -> {mid})')
            # put the size back so later "remembered" check still uses `after`
            pg.click('#piece-overlay [data-piece-size="1"]'); pg.wait_for_timeout(80)
            shot('pieces-c-expanded-laptop')
            pg.click('#piece-overlay [data-piece-expand="0"]'); pg.wait_for_timeout(200)
            ok(not ov.is_visible(), 'Back to scoring closes the reader')
            ok(pg.evaluate("document.activeElement && document.activeElement.getAttribute('data-piece-expand')") == '1', 'focus returns to Expand after Back to scoring')
            pg.click('#piece [data-piece-expand="1"]'); pg.wait_for_timeout(200)
            pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
            ok(not ov.is_visible(), 'Escape closes the reader')
            ok(pg.evaluate("document.activeElement && document.activeElement.getAttribute('data-piece-expand')") == '1', 'focus returns to Expand after Escape')

            # Width: no Narrower/Wider buttons; keys, drag, clamp, persistence
            default_w = pg.locator('#piece').bounding_box()['width']
            splitr = pg.locator('.piece-splitter')
            ok(splitr.is_visible(), 'laptop: drag divider is visible')
            ok(pg.locator('#piece [data-piece-width]').count() == 0 and 'Narrower' not in pg.inner_text('#piece') and 'Wider' not in pg.inner_text('#piece'), 'no Narrower / Wider buttons')
            ok(splitr.get_attribute('role') == 'separator' and splitr.get_attribute('aria-orientation') == 'vertical', 'divider is a vertical separator')
            ok(splitr.get_attribute('aria-label') == 'Resize the reading piece panel', 'divider has an accessible name')
            ok(splitr.get_attribute('aria-valuenow') is not None and splitr.get_attribute('aria-valuemin') is not None and splitr.get_attribute('aria-valuemax') is not None, 'divider exposes aria-valuenow / min / max')
            splitr.focus(); pg.keyboard.press('ArrowLeft'); pg.wait_for_timeout(150)
            key_w = pg.locator('#piece').bounding_box()['width']
            ok(key_w > default_w + 20, f'ArrowLeft on the divider widens the panel ({int(default_w)} -> {int(key_w)})')
            pg.keyboard.press('ArrowRight'); pg.wait_for_timeout(150)
            key_back = pg.locator('#piece').bounding_box()['width']
            ok(abs(key_back - default_w) < 15, f'ArrowRight on the divider narrows the panel ({int(key_back)})')
            box = pg.locator('.piece-splitter').bounding_box()
            pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
            pg.mouse.down(); pg.mouse.move(box['x'] - 80, box['y'] + box['height'] / 2); pg.mouse.up()
            pg.wait_for_timeout(200)
            drag_w = pg.locator('#piece').bounding_box()['width']
            ok(drag_w > key_back + 30, f'dragging the divider left widens the panel ({int(key_back)} -> {int(drag_w)})')
            ok(pg.locator('#sheet .crit').count() == 10, 'all 10 criteria stay on the score sheet after widening')
            cw = pg.locator('#sheet .comment-in').first.bounding_box()['width']
            ok(cw >= 110, f'comment boxes stay usable after widening ({int(cw)}px)')
            saved = pg.evaluate("localStorage.getItem('mcrc_piece_col')")
            ok(saved is not None and 28 <= float(saved) <= 40, f'width is stored on the device ({saved})')
            shot('pieces-bc-adjusted-laptop')
            pg.reload(); pg.wait_for_timeout(800); tab('score')
            if pg.locator('#piece .piece-show').count(): pg.click('#piece [data-piece-toggle]'); pg.wait_for_timeout(200)
            persist_w = pg.locator('#piece').bounding_box()['width']
            ok(abs(persist_w - drag_w) < 20, f'width is remembered after reload ({int(drag_w)} -> {int(persist_w)})')

            pg.click('#piece [data-piece-toggle]'); pg.wait_for_timeout(200)
            ok(pg.locator('#piece .piece-text').count() == 0 and pg.locator('#piece .piece-show').is_visible(), 'Hide folds the panel to a slim tab')
            ok(not pg.locator('.piece-splitter').is_visible(), 'divider is hidden while the panel is folded')
            sw2 = pg.locator('#sheet').bounding_box()['width']; ok(sw2 > bx['width'] + 150, f'hidden panel gives the sheet more room ({int(bx["width"])} -> {int(sw2)})')
            pg.reload(); pg.wait_for_timeout(800); tab('score')
            ok(pg.locator('#piece .piece-show').is_visible(), 'Hide is remembered after reload')
            pg.click('#piece [data-piece-toggle]'); pg.wait_for_timeout(200)
            ok(pg.locator('#piece .piece-text').is_visible(), 'Show brings the text back')
            # size was bumped twice, then once down and up in the reader, so it should still be `after`
            ok(pg.evaluate("getComputedStyle(document.querySelector('#piece .piece-text')).fontSize") == after, 'text size remembered')
            pg.locator('#sheet .crit').first.locator('.score-btn[data-score="5"]').click(); pg.wait_for_timeout(400)
            ok(pg.locator('#sheet .crit').first.locator('.score-btn[aria-pressed="true"]').inner_text() == '5', 'scoring works with the panel open')
        else:
            ok(pg.locator('#piece .piece-show').is_visible() and pg.locator('#piece .piece-text').count() == 0, 'phone: panel starts folded above the sheet')
            ok(panel.bounding_box()['y'] < pg.locator('#sheet').bounding_box()['y'], 'phone: panel is above the sheet')
            pg.click('#piece [data-piece-toggle]'); pg.wait_for_timeout(250)
            ok('EXAMPLE placeholder' in pg.inner_text('#piece .piece-text'), 'phone: tapping shows the Round 1 text')
            ok(not pg.locator('.piece-splitter').is_visible() and pg.locator('#piece [data-piece-width]').count() == 0, 'phone: divider is hidden and there are no Narrower / Wider buttons')
            sw = pg.evaluate('document.documentElement.scrollWidth'); ok(sw <= w + 1, f'phone: no sideways scroll ({sw})')
            pg.evaluate('window.scrollTo(0,0)'); shot('pieces-panel-phone')
            pg.evaluate("document.querySelector('#piece').scrollIntoView()"); shot('pieces-panel-phone-text')
            pg.click('#piece [data-piece-expand="1"]'); pg.wait_for_timeout(300)
            ok(pg.locator('#piece-overlay').is_visible(), 'phone: Expand opens the reader')
            dw = pg.locator('.piece-drawer').bounding_box()
            ok(dw['width'] >= w - 2 and dw['x'] <= 2, f'phone: reader is full screen ({int(dw["width"])} at x={int(dw["x"])})')
            ok(pg.evaluate("!!(document.activeElement && document.getElementById('piece-overlay').contains(document.activeElement))"), 'phone: focus moves into the reader')
            pg.evaluate('window.scrollTo(0,0)'); shot('pieces-c-expanded-phone')
            pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
            ok(not pg.locator('#piece-overlay').is_visible(), 'phone: Escape closes the reader')
            ok(pg.evaluate("document.activeElement && document.activeElement.getAttribute('data-piece-expand')") == '1', 'phone: focus returns to Expand')
        # ---------- nothing opened yet: everything locked ----------
        all_locked(); pg.reload(); pg.wait_for_timeout(800); tab('score')
        pg.click('#readers-list [data-pick]') if pg.locator('#readers-list [data-pick]').count() else None
        st = pg.evaluate("MC.state.pieces.map(p => ({b: p.body, u: p.unlocked, t: p.title}))")
        ok(all(x['b'] is None and not x['u'] and x['t'] == '' for x in st), 'before judging opens the judge gets no text and no title for any piece')
        if sz == 'laptop':
            pg.evaluate("localStorage.setItem('mcrc_piece_hidden_wide','0')"); pg.reload(); pg.wait_for_timeout(800); tab('score')
            ok('Available when the Head Judge opens judging for Round 1.' in pg.inner_text('#piece'), 'no reader open: Round 1 locked message')
            shot('pieces-locked-laptop')
        # ---------- Site Admin: Setup card, upload a synthetic .docx ----------
        login('u-admin', 'admin.html'); tab('setup')
        card = pg.locator('section[aria-labelledby="h-pieces"]')
        ct = card.inner_text()
        ok('Reading pieces' in ct and 'Uploaded' in ct and 'Locked' in ct, 'admin Setup card lists the pieces as uploaded + locked')
        ok(pg.locator('[data-piece-read]').count() == 0 and 'EXAMPLE placeholder' not in pg.inner_text('body'), 'admin: no Read button and no text before unlock')
        with pg.expect_file_chooser() as fc: pg.click('[data-piece-upload="i1"]')
        fc.value.set_files(DOCX); pg.wait_for_selector('.modal'); pg.wait_for_timeout(300)
        mt = pg.inner_text('.modal')
        ok('mcrc_test_piece.docx' in mt and 'words found' in mt, 'upload dialog: file name and word count')
        ok(pg.input_value('.modal input[name=title]') == 'Test Piece Title', 'label filled in from the first line of the Word file')
        ok('Label (shown only on this Setup card)' in mt, 'upload dialog uses the Setup-only label, not "shown to the judges"')
        ok('TEST-ONLY synthetic' not in mt, 'upload dialog does not show the text')
        if sz == 'laptop':
            shot('pieces-setup-upload-laptop')
            shot('pieces-c-setup-label')
        pg.click('.modal button[type=submit]'); pg.wait_for_timeout(600)
        s = json.loads(pg.evaluate("localStorage.getItem('mcrc_demo_state_v3')"))
        body = next(x for x in s['pieces'] if x['item_id'] == 'i1')['body']
        ok(body.startswith('Test Piece Title\n\nTEST-ONLY synthetic paragraph 1.') and 'Second line of paragraph one.' in body and 'TEST-ONLY cell B' in body, 'docx converted to plain text (paragraphs, line break, table cells)')
        ok('\n\n\n' not in body, 'empty paragraphs dropped')
        ct = card.inner_text(); ok('Test Piece Title' in ct and 'words' in ct, 'card shows the new title and word count')
        if sz == 'laptop': shot('pieces-setup-card-laptop', full=False)
        # judges/head can't upload
        login('u-head', 'head.html'); tab('setup')
        ok(pg.locator('[data-piece-upload]').count() == 0 and pg.locator('section[aria-labelledby="h-pieces"]').count() == 1, 'Head Judge sees the card but cannot upload')
        err = pg.evaluate("MC.api.setReadingPiece('i1','x','y').then(() => 'no', e => e.message)")
        ok('Only the Site Admin' in err, 'Head Judge upload refused: ' + err)
        # ---------- Head Judge opens Round 1 reader 1 -> unlocks ----------
        tab('order'); pg.click('#order-list [data-open="e1_1"]'); pg.wait_for_timeout(500)
        tab('score'); pg.wait_for_timeout(300)
        if pg.locator('#piece .piece-show').count(): pg.click('#piece [data-piece-toggle]'); pg.wait_for_timeout(200)
        ok('TEST-ONLY synthetic' in pg.inner_text('#piece'), 'Head Judge: Round 1 piece unlocks once judging opens')
        login('u-admin', 'admin.html'); tab('setup')
        ok(pg.locator('[data-piece-read="i1"]').count() == 1 and pg.locator('[data-piece-read="i2"]').count() == 0, 'admin: Read button only for the unlocked piece')
        pg.click('[data-piece-read="i1"]'); pg.wait_for_timeout(300)
        ok('TEST-ONLY synthetic' in pg.inner_text('.modal'), 'admin can read the unlocked piece')
        ok(pg.locator('.modal h2').inner_text().strip() == 'Just Harriet', 'admin Read dialog is headed with the item name, not the stored label')
        pg.click('.modal button[type=submit]'); pg.wait_for_timeout(200)
        # remove
        pg.click('[data-piece-remove="i2"]'); pg.wait_for_timeout(200); pg.click('.modal button[type=submit]'); pg.wait_for_timeout(500)
        ok('Not uploaded' in pg.locator('section[aria-labelledby="h-pieces"]').inner_text(), 'admin removed the Round 2 piece')
        login('u-j1', 'judge.html'); tab('score')
        if pg.locator('#piece .piece-show').count(): pg.click('#piece [data-piece-toggle]'); pg.wait_for_timeout(200)
        pg.click('#piece [data-piece-round="2"]'); pg.wait_for_timeout(200)
        ok('No reading piece has been uploaded' in pg.inner_text('#piece'), 'judge: Round 2 says no piece uploaded')
        ctx.close()
    # tablet Expand screenshot (functional checks already ran on laptop + phone)
    ctx = b.new_context(viewport={'width': 768, 'height': 1024}, device_scale_factor=1); pg = ctx.new_page()
    pg.goto(BASE + 'index.html?demo=1&scenario=mid'); pg.wait_for_timeout(400)
    pg.evaluate("""() => { localStorage.removeItem('mcrc_piece_hidden_wide'); localStorage.removeItem('mcrc_piece_hidden_narrow'); }""")
    pg.goto(BASE + 'login.html?demo=1'); pg.click('button[data-id="u-j1"]'); pg.wait_for_url('**/judge.html**'); pg.wait_for_timeout(700)
    pg.click('nav.tabs [role=tab][aria-controls="score"]'); pg.wait_for_timeout(400)
    if pg.locator('#piece .piece-show').count(): pg.click('#piece [data-piece-toggle]'); pg.wait_for_timeout(250)
    ok(not pg.locator('.piece-splitter').is_visible(), 'tablet: divider is hidden in the stacked layout')
    pg.click('#piece [data-piece-expand="1"]'); pg.wait_for_timeout(300)
    dw = pg.locator('.piece-drawer').bounding_box()
    ok(pg.locator('#piece-overlay').is_visible() and dw['width'] >= 766, f'tablet: Expand is full screen ({int(dw["width"])})')
    pg.evaluate("document.querySelectorAll('.toast').forEach(t => t.hidden = true)")
    pg.wait_for_timeout(250); pg.screenshot(path=OUT + 'pieces-c-expanded-tablet.png')
    ctx.close()
    b.close()
for n in notes: print(n)
for x in probs: print('PROBLEM', x)
print('FAIL console problems' if probs else 'PASS no console errors')
