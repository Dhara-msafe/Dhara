# Playwright (browser_automation tool) scenario: Home "Record evidence now" quick-record + Evidence Locker tile item count.
# Paste the body into the browser_automation tool (page_url=http://localhost:3000). Fake mic injected via init script.
# Iteration 134 results: all core checks PASS.
await page.add_init_script("""
window.__gum = 0;
navigator.mediaDevices.getUserMedia = async function(c){
  window.__gum++;
  const ctx = new (window.AudioContext||window.webkitAudioContext)();
  const osc = ctx.createOscillator(); const dst = ctx.createMediaStreamDestination();
  osc.connect(dst); osc.start(); return dst.stream;
};
""")
await page.set_viewport_size({"width": 375, "height": 667})
L = lambda t: page.locator(f'[data-testid="{t}"]')
async def txt(t):
    l = L(t)
    return (await l.first.inner_text()) if await l.count() else None
async def state(label):
    tg = L("evidence-record-toggle")
    aria = await tg.first.get_attribute("aria-label") if await tg.count() else None
    print(f"[{label}] gate={await L('evidence-pin-gate').count()} gum={await page.evaluate('window.__gum')} toggle={aria} timer={await txt('evidence-recording-timer')} count={await txt('evidence-count')}")
async def unlock(pin="1234"):
    for i in range(2):
        if await L("evidence-pin-gate").count() == 0: break
        await page.fill('[data-testid="evidence-pin-input"]', pin)
        await page.click('[data-testid="evidence-pin-submit"]', force=True)
        await page.wait_for_timeout(1500)
async def tap(t):
    el = L(t).first
    await el.scroll_into_view_if_needed(); await page.wait_for_timeout(400)
    await el.click(timeout=8000)
try:
    await page.goto("http://localhost:3000/login"); await page.wait_for_timeout(3000)
    await page.fill('[data-testid="login-email-input"]', "voicetest2026@example.com")
    await page.fill('[data-testid="login-password-input"]', "TestPass123!")
    await page.click('[data-testid="login-submit-button"]', force=True)
    await page.wait_for_timeout(5000)
    if await L("consent-screen").count():
        await page.click('[data-testid="consent-age-adult"]', force=True)
        for t in ["consent-terms-checkbox", "consent-data-checkbox"]:
            if await L(t).count(): await page.click(f'[data-testid="{t}"]', force=True)
        await page.click('[data-testid="consent-continue-button"]', force=True)
        await page.wait_for_timeout(4000)
    if await L("language-onboard-continue").count():
        await L("language-onboard-continue").first.click(); await page.wait_for_timeout(1500)
    print("tile:", await txt("home-tile-locker"))           # expect 'Keep records private'
    await tap("home-tile-locker"); await page.wait_for_timeout(2500)
    await unlock(); await page.wait_for_timeout(2500)
    await state("tile unlock")                               # expect gum=0, Start voice recording
    await tap("evidence-record-toggle"); await page.wait_for_timeout(3500)
    await tap("evidence-record-toggle"); await page.wait_for_timeout(4000)
    await L("screen-back").first.click(force=True); await page.wait_for_timeout(2500)
    print("tile:", await txt("home-tile-locker"))           # expect '1 saved'
    await tap("home-record-evidence"); await page.wait_for_timeout(2500)
    await state("record-now gate")                           # expect gate=1, gum unchanged
    await page.go_back(); await page.wait_for_timeout(2500)
    await tap("home-tile-locker"); await page.wait_for_timeout(2500)
    await unlock(); await page.wait_for_timeout(3000)
    await state("tile after abandoned record-now")           # expect NO auto-start
    await L("screen-back").first.click(force=True); await page.wait_for_timeout(2500)
    await tap("home-record-evidence"); await page.wait_for_timeout(2500)
    await unlock(); await page.wait_for_timeout(3500)
    await state("record-now unlock")                         # expect Stop and save recording
except Exception as e:
    print("ERR", e)
# Iteration 135 retest additions (all PASS):
#  F1: record-now -> unlock -> recording -> screen-back; tile 'Keep records private' at 0.8s/2s, '1 saved' from ~4s on.
#  F2: L("home-record-evidence").first.dblclick() -> exactly 1 evidence-pin-gate, gum=0 until PIN; one screen-back returns to /home.
#  F3: L("evidence-pin-cancel") (79x49) -> /home; then home-tile-locker + unlock -> 'Ready to record', gum unchanged.
#  Info: home-tile-locker dblclick still stacks 2 gates (tile not guarded).
# Iteration 136 additions (all PASS, viewport 390x844, page.on("filechooser") counter):
#  P1: home-photo-evidence -> gate (gum=0, filechooser=0) -> unlock -> filechooser fired exactly once, gum=0, toggle 'Start voice recording'.
#  P2: filechooser handler f.set_files([]) (cancel) -> 'Ready to record', no status; screen-back; home-tile-locker + unlock -> filechooser count unchanged, gum=0.
#  P3: f.set_files('/tmp/test_photo.png') -> 'Photo saved on this device...' + 'Saved items (1)'; Home tile '1 saved'.
#  P4: evidence-pin-cancel after photo/record shortcut -> /home; tile+unlock -> nothing auto-starts.
#  P5: dblclick on home-photo-evidence / home-record-evidence -> exactly 1 gate.
#  P6: home-open-shield (first visit pushes /women/panic-lesson -> screen-back) -> ws-discreet-switch click -> ws_discreet_<id>=1 -> Home tile 'Keep records private'; click again -> '1 saved'.
