// Drives the real app in an off-screen WebKit view. Run it with tests/run.sh.
import AppKit
import WebKit

let base = CommandLine.arguments[1], site = CommandLine.arguments[2], shots = CommandLine.arguments[3]
// When given, `site` holds the released app, and this folder the one about to replace it.
let next = CommandLine.arguments.count > 4 ? CommandLine.arguments[4] : nil

// Available to every check.
let helpers = """
const $ = (s) => document.querySelector(s);
const text = (s) => ($(s)?.innerText ?? '').replace(/\\s+/g, ' ').trim();
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const tap = async (s) => { const b = $(s); if (!b) throw new Error('missing ' + s); b.click(); await nap(750); };
const submit = async (name, fields) => {
  const f = $(`[data-form=${name}]`);
  for (const [k, v] of Object.entries(fields)) f.elements[k].value = v;
  f.requestSubmit(); await nap(750);
};
const pick = (name, value) => $(`[name=${name}][value=${value}]`).click();
const has = (s, part) => { if (!text(s).includes(part)) throw new Error(`"${part}" not in "${text(s)}"`); };
const eq = (a, b) => { if (a !== b) throw new Error(`got ${a}, expected ${b}`); };
const entries = () => document.querySelectorAll('.entry').length;
const importFile = async (data) => {
  await tap('[data-nav=settings]');
  const dt = new DataTransfer();
  dt.items.add(new File([JSON.stringify(data)], 'backup.json'));
  $('#file').files = dt.files;
  $('#file').dispatchEvent(new Event('change', { bubbles: true }));
  await nap(900);
};
const navVisible = () => { const r = $('nav').getBoundingClientRect(); eq(r.height > 40 && r.bottom <= innerHeight && innerHeight - r.bottom <= 12, true); };
const noScroll = () => eq($('#view').scrollHeight - $('#view').clientHeight, 0);
"""

@MainActor final class Runner: NSObject, WKNavigationDelegate {
  let web: WKWebView, window: NSWindow
  var loaded: CheckedContinuation<Void, Never>?
  var failures = 0

  override init() {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    let noon = Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: Date())!
    let offset = Int(noon.timeIntervalSinceNow * 1000)
    config.userContentController.addUserScript(WKUserScript(source: """
      const RealDate = Date;
      window.clockShift = 0;
      const clock = () => RealDate.now() + \(offset) + window.clockShift;
      window.Date = class extends RealDate {
        constructor(...args) { if (args.length) super(...args); else super(clock()); }
        static now() { return clock(); }
      };
      window.errs = [];
      addEventListener('error', (e) => errs.push(e.message));
      addEventListener('unhandledrejection', (e) => errs.push(String(e.reason)));
      console.error = (...a) => errs.push(a.join(' '));
      """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    web = WKWebView(frame: NSRect(x: 0, y: 0, width: 390, height: 763), configuration: config)
    window = NSWindow(contentRect: web.frame, styleMask: [.borderless], backing: .buffered, defer: false)
    super.init()
    window.contentView = web
    window.orderBack(nil)
    web.navigationDelegate = self
  }

  func webView(_ w: WKWebView, didFinish n: WKNavigation!) { loaded?.resume(); loaded = nil }
  func nap(_ ms: UInt64) async { try? await Task.sleep(nanoseconds: ms * 1_000_000) }
  func open(_ path: String) async {
    await withCheckedContinuation { loaded = $0; web.load(URLRequest(url: URL(string: base + path)!)) }
    await nap(1500)
  }

  func check(_ name: String, _ js: String) async {
    do {
      _ = try await web.callAsyncJavaScript(helpers + js, arguments: [:], in: nil, contentWorld: .page)
      print("pass: \(name)")
    } catch {
      failures += 1
      print("FAIL: \(name): \((error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error)")
    }
  }

  func shot(_ name: String) async {
    guard !shots.isEmpty, let image = try? await web.takeSnapshot(configuration: nil),
      let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) else { return }
    try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: "\(shots)/\(name).png"))
  }

  /// Publishes a pretend next release in the temporary copy of the site, which also treats it as the old address.
  func releaseNext() {
    let logic = "\(site)/js/logic.js"
    let host = try! String(contentsOfFile: logic, encoding: .utf8)
    try! host.replacingOccurrences(of: "'shandypd.github.io'", with: "'localhost'").write(toFile: logic, atomically: true, encoding: .utf8)
    for file in ["sw.js", "js/app.js"] {
      let path = "\(site)/\(file)"
      let old = try! String(contentsOfFile: path, encoding: .utf8)
      let new = old.replacingOccurrences(of: "VERSION = '[^']+'", with: "VERSION = 'next'", options: .regularExpression)
      try! new.write(toFile: path, atomically: true, encoding: .utf8)
    }
  }

  /// Logs with the released app, updates it in place, and checks that nothing was lost.
  func upgrade(to folder: String) async {
    await open("")
    await check("released app: log some entries", """
      await tap('[data-kind=both]'); await tap('[data-act=bottle]'); await tap('[data-ml="90"]');
      await tap('[data-act=weight]'); await submit('weight', { kg: '4.25' }); await tap('[data-side=L]');
      """)
    let files = FileManager.default
    for item in try! files.contentsOfDirectory(atPath: folder) {
      try? files.removeItem(atPath: "\(site)/\(item)")
      try! files.copyItem(atPath: "\(folder)/\(item)", toPath: "\(site)/\(item)")
    }
    await check("released app offers the update", """
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      document.dispatchEvent(new Event('visibilitychange')); await nap(3000); has('.notice, .chip', 'Update ready');
      setTimeout(() => $('[data-act=reload]').click(), 50);
      """)
    await nap(2500)
    let version = try! String(contentsOfFile: "\(folder)/js/app.js", encoding: .utf8)
      .components(separatedBy: "APP_VERSION = '")[1].prefix { $0 != "'" }
    await check("updated app keeps the log and the running timer", """
      has('.actions', 'Stop left'); await tap('[data-nav=history]'); eq(entries(), 4);
      has('#view', '90 ml breast milk'); has('#view', 'Wet + dirty'); has('#view', '4.25 kg');
      await tap('[data-nav=settings]'); has('#view', 'Version \(version).'); has('#view', 'Entries: 4.');
      """)
    await check("no script errors", "eq(JSON.stringify(errs), '[]');")
  }

  func finish() {
    print(failures == 0 ? "All checks passed" : "\(failures) failed")
    exit(failures == 0 ? 0 : 1)
  }

  func run() async {
    if let next { await upgrade(to: next); finish() }
    window.appearance = NSAppearance(named: .aqua)
    await open("tests.html")
    await check("unit tests", "const [a, , b] = text('#summary').split(' '); if (!a || a !== b) throw new Error(text('body'));")

    await open("")
    await check("diaper: one tap, double tap ignored", """
      $('[data-kind=both]').click(); $('[data-kind=both]').click(); await nap(800);
      has('#toast', 'Wet + dirty'); await tap('[data-nav=history]'); eq(entries(), 1); await tap('[data-nav=home]');
      """)
    await check("undo", "await tap('[data-act=undo]'); await tap('[data-nav=history]'); eq(entries(), 0); await tap('[data-nav=home]');")
    await check("bottle: two taps, breast milk by default", """
      await tap('[data-act=bottle]'); await tap('[data-ml="90"]'); has('#toast', '90 ml breast milk'); eq($('#sheet').open, false);
      """)
    await check("bottle: custom formula amount, zero refused", """
      await tap('[data-act=bottle]'); pick('choice', 'formula'); await submit('bottle', { ml: '0' });
      has('.error', '1 to 500'); await submit('bottle', { ml: '75' }); has('#toast', '75 ml formula');
      await tap('[data-act=bottle]'); eq($('[name=choice]:checked').value, 'breast');
      """)
    await shot("bottle")
    await check("sheet sits at the bottom of the screen", "eq(Math.round($('#sheet').getBoundingClientRect().bottom), innerHeight);")
    await check("quick taps count, a double tap on Bottle does not save", """
      await tap('[data-act=close]'); const b = $('[data-act=bottle]');
      b.click(); await nap(150); $('[data-ml="30"]').click(); await nap(400); eq($('#sheet').open, true);
      await tap('[data-act=close]'); b.click(); await nap(400); $('[data-ml="60"]').click(); await nap(800);
      has('#toast', '60 ml breast milk'); await tap('[data-act=undo]'); await tap('[data-act=bottle]');
      """)
    await check("saves after the phone drops the database connection", """
      await tap('[data-act=close]'); const real = IDBDatabase.prototype.transaction; let db;
      IDBDatabase.prototype.transaction = function (...a) { db = this; return real.apply(this, a); };
      await tap('[data-kind=wet]'); db.close(); await tap('[data-kind=dirty]');
      IDBDatabase.prototype.transaction = real;
      has('#toast', 'Dirty diaper'); await tap('[data-act=undo]'); await tap('[data-act=bottle]');
      """)
    await check("a failed save is shown inside the sheet", """
      const real = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = () => { throw new Error('test'); };
      await tap('[data-ml="60"]'); IDBDatabase.prototype.transaction = real;
      eq($('#sheet').open, true); has('.error', 'Not saved'); errs.length = 0;
      """)
    await check("pump: two taps, not a feed, remembers side", """
      await tap('[data-act=close]'); await tap('[data-act=pump]'); pick('choice', 'L'); await tap('[data-ml="120"]');
      has('#toast', 'Pumped 120 ml, left side'); has('#status', 'feeds 2'); has('#status', 'pumped 120 ml');
      await tap('[data-act=pump]'); eq($('[name=choice]:checked').value, 'L'); await tap('[data-act=close]');
      """)
    await check("nursing starts", "await tap('[data-side=L]'); has('.actions', 'Stop left');")
    await open("")
    await check("nursing survives a restart, switches and stops", """
      has('.actions', 'Stop left'); await tap('[data-side=R]'); has('.actions', 'Stop right');
      await nap(1100); await tap('[data-act=stop]'); has('#toast', 'Right side'); has('[data-side=L]', 'Next');
      """)
    await check("edit: duration changes, future refused", """
      await tap('[data-act=edit]'); await tap('[data-min="30"]'); await submit('edit', { minutes: '12' });
      has('#toast', 'Right side, 12 min'); await tap('[data-act=edit]'); await submit('edit', { start: '2099-01-01T10:00' });
      has('.error', 'future'); await tap('[data-act=close]');
      """)
    await check("weight accepts a comma", """
      await tap('[data-act=weight]'); await submit('weight', { kg: '4,25' }); has('#toast', '4.25 kg');
      """)
    await check("past entry of another type", """
      await tap('[data-nav=history]'); await tap('[data-act=add-past]'); pick('type', 'diaper'); await nap(300);
      await submit('edit', {}); has('#toast', 'Wet diaper');
      """)
    await check("delete and undo", """
      const n = entries(); await tap('.entry'); await tap('[data-act=delete]'); eq(entries(), n - 1);
      await tap('[data-act=undo]'); eq(entries(), n);
      """)
    await check("version 1 backup: imports once, milk type stays unset", """
      const t = Date.now() - 9 * 86400000, w = { type: 'weight', end: null, updatedAt: t };
      const data = { format: 'tiny-tally-backup', version: 1, events: [
        { id: 'old1', type: 'bottle', start: t, end: null, updatedAt: t, amountMl: 100 },
        { ...w, id: 'old2', start: t + 1000, grams: 3900 }, { ...w, id: 'old3', start: t + 86400000, grams: 3950 }] };
      await importFile(data); has('#toast', 'Added 3'); await importFile(data); has('#toast', 'Nothing new');
      await tap('[data-nav=history]');
      await tap('.day:last-of-type .day-head');
      const old = [...document.querySelectorAll('.entry')].pop(); eq(old.innerText.includes('Bottle, 100 ml'), true);
      old.click(); await nap(300); eq($('[name=milk]:checked'), null); await tap('[data-act=close]');
      await tap('[data-nav=trends]'); await tap('[data-measure=weight]');
      if (!$('svg.weights')) throw new Error('no weight chart'); has('#view', 'Gain a week'); await tap('[data-nav=history]');
      """)
    await check("history: only the newest day is open, and days fold", """
      await tap('[data-nav=home]'); await tap('[data-nav=history]');
      const heads = () => [...document.querySelectorAll('.day-head')].map((b) => b.getAttribute('aria-expanded')).join();
      eq(heads(), 'true,false,false'); const n = entries();
      await tap('.day:last-of-type .day-head'); eq(heads(), 'true,false,true'); eq(entries(), n + 2);
      await tap('.day .day-head'); eq(heads(), 'false,false,true'); eq(entries(), 2);
      await tap('[data-nav=history]'); eq(heads(), 'true,false,false');
      """)
    await check("history: filters", """
      const all = entries(), rows = (word) => [...document.querySelectorAll('.entry')].every((e) => e.innerText.includes(word));
      await tap('[data-filter=diapers]'); eq(entries() > 0 && rows('diaper'), true);
      await tap('[data-filter=pump]'); eq(entries(), 1); eq(rows('Pumped'), true);
      await tap('[data-filter=feeds]'); eq(entries() > 0 && !rows('diaper'), true);
      await tap('.day:last-of-type .day-head'); await tap('[data-nav=home]'); await tap('[data-nav=history]');
      eq($('[data-filter=all]').getAttribute('aria-pressed'), 'true'); eq(entries(), all);
      """)
    await check("history: a saved entry is never hidden", """
      await tap('.day .day-head'); await tap('[data-filter=pump]');
      await tap('[data-act=add-past]'); pick('type', 'diaper'); await nap(300); await submit('edit', {});
      eq($('[data-filter=all]').getAttribute('aria-pressed'), 'true');
      eq($('.day-head').getAttribute('aria-expanded'), 'true'); await tap('[data-act=undo]');
      """)
    await check("history: a newer day does not fold the one being read", """
      await tap('[data-nav=history]'); const first = $('.day-head').dataset.day;
      window.clockShift = 86400000; await tap('[data-act=add-past]'); await submit('edit', {});
      eq($(`[data-day="${first}"]`).getAttribute('aria-expanded'), 'true');
      await tap('[data-act=undo]');
      """)
    await check("taps still work after the clock is set back", """
      window.clockShift = 0; await tap('[data-nav=home]'); await tap('[data-kind=wet]');
      has('#toast', 'Wet diaper'); await tap('[data-act=undo]');
      """)
    await check("long history scrolls, with the bar still visible", """
      await tap('[data-nav=history]');
      for (let i = 0; i < 8; i++) { await tap('[data-act=add-past]'); await submit('edit', {}); }
      $('#view').scrollTop = 150; eq($('#view').scrollTop, 150); navVisible(); eq(scrollY, 0);
      """)
    await check("day header stays on top and folds in place", """
      const head = () => $('.day-head').getBoundingClientRect().top - $('#view').getBoundingClientRect().top;
      $('#view').scrollTop = 400; eq(Math.round(head()), 0);
      await tap('.day-head'); eq(head() >= -1 && head() < $('#view').clientHeight - 100, true);
      await tap('.day-head'); $('#view').scrollTop = 0;
      """)
    await shot("history")
    await check("history folded", "await tap('.day-head');")
    await shot("history-folded")
    await check("history: saving far back lists that day", """
      const add = async (daysAgo) => {
        const d = new Date(Date.now() - daysAgo * 86400000), p = (n) => String(n).padStart(2, '0');
        await tap('[data-act=add-past]');
        await submit('edit', { start: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T10:00` });
        return d.setHours(0, 0, 0, 0);
      };
      for (let i = 12; i < 19; i++) await add(i);
      await tap('[data-nav=history]'); const day = await add(25);
      eq($(`[data-day="${day}"]`)?.getAttribute('aria-expanded'), 'true');
      """)

    await check("home does not scroll", "await tap('[data-nav=home]'); noScroll();")
    await shot("home")
    window.appearance = NSAppearance(named: .darkAqua)
    window.setContentSize(NSSize(width: 375, height: 647))
    await nap(500)
    await check("home does not scroll on a small phone, and the chip moves nothing", """
      const spot = () => Math.round($('#status').getBoundingClientRect().top);
      has('.chip', 'Install first'); noScroll(); const before = spot();
      await tap('[data-act=install-first]'); has('#view', 'Settings'); await tap('[data-nav=home]');
      has('.chip', 'Back up'); noScroll(); eq(spot(), before);
      """)
    await shot("home-small-dark")

    await check("theme: the header button flips it", """
      await tap('[data-nav=home]');
      const bg = () => getComputedStyle(document.body).backgroundColor, dark = 'rgb(17, 18, 24)', light = 'rgb(244, 243, 248)';
      eq(bg(), dark); await tap('.theme'); eq(bg(), light); eq(localStorage.getItem('theme'), 'light');
      eq($('meta[name=theme-color]').content, '#f4f3f8'); noScroll();
      """)
    await open("")
    await check("theme: the pick survives a restart, and Auto follows the phone again", """
      eq(document.documentElement.dataset.theme, 'light'); await tap('[data-nav=settings]');
      await tap('[data-theme-choice=dark]'); eq(document.documentElement.dataset.theme, 'dark');
      await tap('[data-theme-choice=auto]'); eq(document.documentElement.dataset.theme, undefined);
      eq(localStorage.getItem('theme'), null); await tap('[data-nav=home]');
      """)
    await check("trends: a few weeks of log", """
      const events = [], at = (daysAgo, h) => new Date(new Date().setHours(h, 0, 0, 0) - daysAgo * 86400000).getTime();
      const add = (type, start, f) => events.push({ id: `t${events.length}`, type, start, end: null, updatedAt: start, ...f });
      for (let d = 45; d >= 1; d--) {
        for (const h of [2, 8, 14, 20]) add('bottle', at(d, h), { amountMl: d > 14 ? 90 : 120, milk: h === 20 && d <= 14 ? 'formula' : 'breast' });
        add('nursing', at(d, 11), { side: d % 2 ? 'L' : 'R', end: at(d, 11) + 900000 });
        add('pump', at(d, 10), { amountMl: 100, side: 'B' });
        add('diaper', at(d, 9), { wet: true, dirty: d % 2 === 0 });
      }
      await importFile({ format: 'tiny-tally-backup', version: 1, events });
      await tap('[data-nav=trends]');
      eq(document.querySelectorAll('.trend').length, 6); has('[data-measure=milk]', 'ml a day'); has('[data-measure=milk]', '↑');
      """)
    await shot("trends-small-dark")
    for measure in ["milk", "feeds", "nursing", "pumping", "diapers", "weight"] {
      await check("trends: \(measure) opens, and Back returns", """
        await tap('[data-measure=\(measure)]'); eq(!!$('svg.chart'), true); has('#view', '‹ Trends'); navVisible();
        eq($('#view').scrollWidth, $('#view').clientWidth);
        history.back(); await nap(500); eq(document.querySelectorAll('.trend').length, 6);
        """)
    }
    window.appearance = NSAppearance(named: .aqua)
    window.setContentSize(NSSize(width: 390, height: 800))
    await nap(500)
    await shot("trends")
    for measure in ["milk", "feeds", "nursing", "pumping", "diapers", "weight"] {
      await check("trends: \(measure) screen", "await tap('[data-measure=\(measure)]');")
      await shot("trends-\(measure)")
      await check("trends: back from \(measure)", "await tap('[data-act=trends-home]');")
    }
    await check("trends: ranges, a tapped bar, and Back goes Home", """
      await tap('[data-measure=milk]'); has('#view', 'Where the change came from'); has('#view', 'Formula');
      await tap('[data-range="30"]'); eq(document.querySelectorAll('.bar').length, 30);
      const [one, , three] = document.querySelectorAll('.bar'), box = three.getBoundingClientRect();
      // Starts on the first bar and slides to the third, as a finger does.
      one.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }));
      eq(text('#readout'), three.dataset.label);
      await tap('[data-range=all]'); has('#view', 'Weekly averages');
      await tap('[data-nav=history]'); history.back(); await nap(500); eq(!!$('#status'), true);
      """)
    await shot("home-light")
    await check("two quick taps on Home stay in the app", """
      await tap('[data-nav=history]'); $('[data-nav=home]').click(); $('[data-nav=home]').click(); await nap(900);
      eq(!!$('#status'), true); eq(history.state.depth, 0);
      """)
    await check("the date follows midnight", """
      const before = text('[data-today]'); window.clockShift = 86400000; await nap(1500);
      eq(text('[data-today]') !== before, true); window.clockShift = 0; await nap(1500); eq(text('[data-today]'), before);
      """)
    window.appearance = NSAppearance(named: .darkAqua)
    window.setContentSize(NSSize(width: 375, height: 647))
    await nap(500)

    // Opening a page refuses redirects, as 'manual' does here.
    await check("index.html opens from the offline copy when the host redirects it", """
      eq(!!navigator.serviceWorker.controller, true);
      eq((await (await fetch('index.html?a', { redirect: 'manual' })).text()).includes('js/app.js'), true);
      """)
    await check("nothing to update", "eq(text('.chip').includes('Update'), false); await tap('[data-side=L]');")
    releaseNext()
    await check("update notice on return to the app", """
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      document.dispatchEvent(new Event('visibilitychange')); await nap(3000); has('.chip', 'Update ready');
      setTimeout(() => $('[data-act=reload]').click(), 50);
      """)
    await nap(2500)
    await check("updated, with the log and timer intact", """
      navVisible(); has('.actions', 'Stop left'); has('#status', 'pumped 120 ml');
      await tap('[data-nav=settings]'); has('#view', 'Version next');
      """)
    await check("old address: the chip opens the moving steps and moves nothing", """
      await tap('[data-nav=home]'); has('.chip', 'We’re moving'); noScroll();
      const spot = () => Math.round($('#status').getBoundingClientRect().top), before = spot();
      $('.chip').style.display = 'none'; eq(spot(), before); $('.chip').style.display = '';
      """)
    await shot("moving-home")
    await check("old address: moving steps", """
      await tap('[data-act=moving]'); has('#moving', 'new address'); has('#moving', 'Export backup');
      eq($('#moving a').href.startsWith('https://'), true); eq(text('#view').includes('Add to Home Screen'), false);
      """)
    await shot("moving-settings")
    await check("an exported log arrives whole in an empty app", """
      const { openDb } = await import('/js/db.js'), { toBackup } = await import('/js/backup.js');
      const db = await openDb(), before = await db.all(), file = JSON.parse(toBackup(before));
      eq(before.length > 5, true); await db.apply({ del: before.map((e) => e.id) });
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      document.dispatchEvent(new Event('visibilitychange')); await nap(500);
      await tap('[data-nav=settings]'); has('#view', 'Entries: 0.'); await importFile(file);
      has('#view', `Entries: ${before.length}.`);
      const flat = (list) => JSON.stringify(list.map((e) => JSON.stringify(Object.entries(e).sort())).sort());
      eq(flat(await db.all()), flat(before)); db.close();
      """)
    await check("no script errors", "eq(JSON.stringify(errs), '[]');")
    finish()
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
Task { @MainActor in await Runner().run() }
DispatchQueue.main.asyncAfter(deadline: .now() + 240) { print("FAIL: timed out"); exit(1) }
app.run()
