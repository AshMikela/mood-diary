/* Mood diary, the phone app. The screens and their logic come straight from the canvas play test
   (Playtest.dc.html); this file swaps its sample data for your own diary, kept in this browser only. */
(function () {
  'use strict';
  var STORE = 'mood-diary-v1';
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var dkey = function (d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  var uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); };
  var cap = function (t) { return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; };
  var DEFAULT_SET = {
    rems: { morning: [false, '09:00'], afternoon: [false, '14:00'], evening: [true, '21:00'] },
    emergency: '112', lineName: '', lineNumber: '', trustName: '', trustPhone: ''
  };
  var clone = function (o) { return JSON.parse(JSON.stringify(o)); };
  function load() {
    try { var s = JSON.parse(localStorage.getItem(STORE)); if (s && s.v === 1 && Array.isArray(s.log)) return migrate(s); } catch (e) {}
    return null;
  }
  function blankStore() { return { v: 1, seenIntro: false, log: [], results: {}, goods: [], mine: { causes: [], ideas: [] }, set: clone(DEFAULT_SET) }; }
  // Older diaries: 'Health' is now 'Body or health', and your own causes and ideas need a place.
  function migrate(s) {
    s.log.forEach(function (x) { if (x.causes) x.causes = x.causes.map(function (c) { return c === 'Health' ? 'Body or health' : c; }); });
    s.mine = { causes: (s.mine && s.mine.causes) || [], ideas: (s.mine && s.mine.ideas) || [] };
    return s;
  }
  function appUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }

  // Hand a file to the phone: the share sheet where there is one, otherwise a download.
  function giveFile(name, type, text) {
    var file = null;
    try { file = new File([text], name, { type: type }); } catch (e) {}
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch(function () {});
      return;
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function escHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  class App extends Playtest {
    // ---------- Your diary ----------
    fresh() {
      if (!this.store) {
        var raw = null;
        try { raw = localStorage.getItem(STORE); } catch (e) {}
        this.store = load() || blankStore();
        this.lastJson = raw;
      }
      this.store.set = Object.assign(clone(DEFAULT_SET), this.store.set || {});
      this.dayK = dkey(new Date());
      var base = super.fresh({ start: this.store.seenIntro ? 'Home' : 'First run', time: 'Auto' });
      return Object.assign(base, this.fromStore(this.store, null));
    }
    // The parts of the screen state that come from the diary: today's check-ins, good things, what helped, settings.
    fromStore(st, ask) {
      var k = this.dayK;
      var todays = st.log.filter(function (x) { return x.date === k; }).sort(function (a, b) { return a.ts - b.ts; });
      var last = todays.length ? todays[todays.length - 1] : null;
      return {
        checkins: todays, last: last,
        fam: last ? this.family(last) : 'Overwhelmed', mapFam: last ? this.family(last) : 'Overwhelmed',
        results: st.results || {},
        mine: st.mine || { causes: [], ideas: [] },
        goods: st.goods.filter(function (g) { return g.date === k; }).map(function (g) { return g.text; }),
        set: Object.assign({}, st.set, { lock: false, ask: !!ask })
      };
    }
    sample() { return []; }
    setState(patch, cb) { super.setState(patch, cb); this.persistSoon(); }
    persistSoon() {
      var self = this;
      if (this.pT) clearTimeout(this.pT);
      this.pT = setTimeout(function () { self.persist(); }, 250);
    }
    snapshot() {
      var s = this.state, st = this.store, k = this.dayK;
      var set = Object.assign({}, s.set); delete set.ask; delete set.lock;
      return {
        v: 1, seenIntro: !!st.seenIntro || !/^intro/.test(s.screen),
        log: st.log.filter(function (x) { return x.date !== k; }).concat(s.checkins.map(function (x) { return Object.assign({}, x, { date: x.date || k }); })),
        results: s.results || {},
        mine: s.mine || { causes: [], ideas: [] },
        goods: st.goods.filter(function (g) { return g.date !== k; }).concat(s.goods.map(function (t) { return { date: k, text: t }; })),
        set: set
      };
    }
    // Save only what changed here. A second copy of the app left open (say a Chrome tab next to the
    // installed app) never writes its older copy over newer entries: it reloads the diary when it comes back.
    persist() {
      if (!this.state || !this.store) return;
      if (this.pT) { clearTimeout(this.pT); this.pT = null; }
      var snap = this.snapshot(), json = JSON.stringify(snap);
      this.store = snap;
      if (json === this.lastJson) return;
      try { localStorage.setItem(STORE, json); this.lastJson = json; this.saveFailed = false; }
      catch (e) { if (!this.saveFailed) { this.saveFailed = true; this.toast('Couldn\u2019t save on this phone. Is its storage full?'); } }
    }
    refresh() {
      var raw = null;
      try { raw = localStorage.getItem(STORE); } catch (e) {}
      if (!raw || raw === this.lastJson) return;
      var st = load();
      if (!st) return;
      st.set = Object.assign(clone(DEFAULT_SET), st.set || {});
      this.store = st;
      this.lastJson = raw;
      this.dayK = dkey(new Date());
      DCLogic.prototype.setState.call(this, this.fromStore(st, this.state.set && this.state.set.ask));
    }
    save() {
      var editDay = this.state.editDay;
      super.save();
      var e = this.state.last;
      if (!e) return;
      e.id = e.id || uid();
      e.ts = Date.now();
      if (editDay) {
        var y = new Date(); y.setDate(y.getDate() - 1);
        var yk = dkey(y);
        e.date = yk; e.added = true; e.t = 'Added later';
        this.store.log = this.store.log.filter(function (x) { return !(x.date === yk && x.added); }).concat([e]);
      } else {
        e.date = this.dayK;
      }
      this.persist();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    }
    editYesterday() {
      var y = new Date(); y.setDate(y.getDate() - 1);
      if (y.getMonth() !== new Date().getMonth()) return;
      var yk = dkey(y);
      var v = this.store.log.filter(function (x) { return x.date === yk && x.added; })[0] || null;
      var causes = {};
      if (v) (v.causes || []).forEach(function (k) { causes[k] = true; });
      this.setState({ editDay: y.getDate(), cur: v ? Object.assign(this.blank(), { p: v.p, e: v.e, tense: !!v.tense, moved: true, word: v.picked ? v.word : '', strength: v.strength || '', causes: causes }) : this.blank() });
      this.go('feel', 'fwd');
    }
    // A day this month, from the diary: its average place, its words in order, and what it was about.
    entriesOn(n) {
      var now = new Date(), k = dkey(new Date(now.getFullYear(), now.getMonth(), n));
      return this.store.log.filter(function (x) { return x.date === k; }).sort(function (a, b) { return a.ts - b.ts; });
    }
    dayFor(n, today, yday, avgToday) {
      if (n === today) return avgToday;
      var es = this.entriesOn(n);
      if (!es.length) return null;
      var p = 0, e = 0, t = 0, cc = {}, words = [];
      es.forEach(function (x) {
        p += x.p; e += x.e; if (x.tense) t++;
        (x.causes || []).forEach(function (c) { cc[c] = (cc[c] || 0) + 1; });
        var w = (x.word || '').toLowerCase();
        if (w && words.indexOf(w) < 0) words.push(w);
      });
      return {
        p: Math.round(p / es.length), e: Math.round(e / es.length), tense: t * 2 > es.length,
        causes: Object.keys(cc).sort(function (a, b) { return cc[b] - cc[a]; }),
        words: words, word: es.length === 1 ? es[0].word : '', added: es.some(function (x) { return x.added; })
      };
    }
    // Your check-ins from the last four weeks, each with how many days ago it was (today's come from the screen).
    history() {
      var k = this.dayK, now = new Date(), t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      var ago = function (d) { return Math.round((t0 - new Date(d + 'T00:00:00').getTime()) / 864e5); };
      var past = this.store.log.filter(function (x) { return x.date !== k; })
        .map(function (x) { return Object.assign({ ago: ago(x.date) }, x); })
        .filter(function (x) { return x.ago >= 1 && x.ago < 28; });
      return past.concat((this.state.checkins || []).map(function (x) { return Object.assign({ ago: 0 }, x); }));
    }
    helpsBase() { return {}; }
    helpsExtra() { return []; }
    patternMin() { return 4; }
    patternWait(logged) {
      var need = this.patternMin() - logged;
      if (need <= 0) return 'No harder or especially good days stand out yet.';
      return 'Patterns show up here after ' + need + ' more ' + (need === 1 ? 'day' : 'days') + ' with check-ins.';
    }
    goodSummary() {
      var month = this.dayK.slice(0, 7), k = this.dayK;
      var n = this.store.goods.filter(function (g) { return g.date.slice(0, 7) === month && g.date !== k; }).length + (this.state.goods || []).length;
      return n >= 2 ? 'You\u2019ve noted ' + n + ' good things this month.' : '';
    }

    // ---------- Keeping up with the clock, and the phone's back button ----------
    componentDidMount() {
      super.componentDidMount();
      var self = this;
      this.clock = setInterval(function () { self.tick(); }, 30000);
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') self.persist(); else { self.refresh(); self.tick(); }
      });
      window.addEventListener('focus', function () { self.refresh(); });
      window.addEventListener('storage', function (ev) { if (ev.key === STORE) self.refresh(); });
      window.addEventListener('pagehide', function () { self.persist(); });
      window.addEventListener('popstate', function () { self.back(); });
    }
    tick() {
      var k = dkey(new Date());
      if (k === this.dayK) { this.forceUpdate(); return; }
      this.persist();
      this.dayK = k;
      this.setState({ checkins: [], last: null, goods: [], goodDraft: '', daySel: -1, monthSel: new Date().getDate(), editDay: 0 });
    }
    go(to, kind) {
      var from = this.state.screen;
      super.go(to, kind);
      if (to === from) return;
      var held = history.state && history.state.mood;
      if (to !== 'home' && to !== 'intro1' && !held) history.pushState({ mood: 1 }, '');
      else if (to === 'home' && held) history.back();
    }
    back() {
      var s = this.state;
      var PARENT = { intro2: 'intro1', intro3: 'intro2', feel: s.editDay ? 'month' : 'home', more: 'feel', safety: 'home', saved: s.editDay ? 'month' : 'home',
        idea: 'home', doing: 'idea', breathe: s.breathOnly ? 'help' : 'idea', after: 'home', day: 'home', month: 'day', ideas: 'day',
        help: 'home', settings: 'home' };
      var to = PARENT[s.screen];
      if (!to) return;
      if (to === 'home' || to === 'month') this.setState({ editDay: 0 });
      this.go(to, 'back');
    }

    // ---------- Exports ----------
    allEntries() {
      this.persist();
      return this.store.log.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.ts - b.ts; });
    }
    exportCsv() {
      var rows = [['kind', 'date', 'time', 'pleasant (0-100)', 'energy (0-100)', 'tense', 'word', 'how strong', 'what caused it', 'note', 'tried', 'how it went', 'added the next day']];
      this.allEntries().forEach(function (x) {
        rows.push(['check-in', x.date, x.added ? '' : x.t, x.p, x.e, x.tense ? 'yes' : 'no', x.word, x.strength || '', (x.causes || []).join('; '), x.note || '', x.tried || '', x.result || '', x.added ? 'yes' : '']);
      });
      this.store.goods.forEach(function (g) { rows.push(['good thing', g.date, '', '', '', '', '', '', '', g.text, '', '', '']); });
      giveFile('mood-diary-' + this.dayK + '.csv', 'text/csv', rows.map(function (r) { return r.map(csvCell).join(','); }).join('\n') + '\n');
    }
    exportPdf() {
      var es = this.allEntries(), goods = this.store.goods, days = {};
      es.forEach(function (x) { (days[x.date] = days[x.date] || { es: [], goods: [] }).es.push(x); });
      goods.forEach(function (g) { (days[g.date] = days[g.date] || { es: [], goods: [] }).goods.push(g.text); });
      var keys = Object.keys(days).sort().reverse();
      var html = '<h1>Mood diary</h1><p class="sub">Exported ' + escHtml(new Date().toLocaleDateString()) + '. A private diary, not medical advice.</p>';
      if (!keys.length) html += '<p>No check-ins yet.</p>';
      keys.forEach(function (k) {
        var d = new Date(k + 'T12:00:00');
        html += '<h2>' + escHtml(d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })) + '</h2><ul>';
        days[k].es.forEach(function (x) {
          var line = '<b>' + escHtml(x.added ? 'Added the next day' : x.t) + '</b> \u00b7 ' + escHtml(x.word) + (x.strength ? ' (' + escHtml(x.strength.toLowerCase()) + ')' : '');
          if (x.causes && x.causes.length) line += ', about ' + escHtml(x.causes.join(', ').toLowerCase());
          if (x.tried) line += '. Tried ' + escHtml(x.tried.toLowerCase()) + (x.result ? ': ' + escHtml(x.result.toLowerCase()) : '');
          if (x.note) line += '<br><i>' + escHtml(x.note) + '</i>';
          html += '<li>' + line + '</li>';
        });
        days[k].goods.forEach(function (g) { html += '<li class="good">Something good: ' + escHtml(g) + '</li>'; });
        html += '</ul>';
      });
      document.getElementById('print').innerHTML = html;
      setTimeout(function () { window.print(); }, 50);
    }
    exportIcs() {
      var S = this.state.set, NAMES = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };
      var on = Object.keys(NAMES).filter(function (k) { return S.rems[k][0]; });
      if (!on.length) { this.toast('Turn on a reminder first.'); return; }
      var now = new Date(), stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
      var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mood diary//EN'];
      var url = appUrl();
      on.forEach(function (k) {
        var t = S.rems[k][1], start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), +t.slice(0, 2), +t.slice(3, 5));
        var f = start.getFullYear() + pad(start.getMonth() + 1) + pad(start.getDate()) + 'T' + pad(start.getHours()) + pad(start.getMinutes()) + '00';
        lines.push('BEGIN:VEVENT', 'UID:mood-diary-' + k + '@' + location.host, 'DTSTAMP:' + stamp, 'DTSTART:' + f, 'DURATION:PT5M', 'RRULE:FREQ=DAILY',
          'SUMMARY:How are you right now?', 'DESCRIPTION:Open your mood diary and check in. Or just ignore this.\\n' + url,
          'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:How are you right now?', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT');
      });
      lines.push('END:VCALENDAR');
      giveFile('mood-reminders.ics', 'text/calendar', lines.join('\r\n') + '\r\n');
    }
    calUrl(t) {
      var now = new Date(), start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), +t.slice(0, 2), +t.slice(3, 5));
      if (start < now) start.setDate(start.getDate() + 1);
      var end = new Date(start.getTime() + 5 * 60000);
      var f = function (d) { return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + '00'; };
      var tz = '';
      try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
      return 'https://calendar.google.com/calendar/render?action=TEMPLATE' +
        '&text=' + encodeURIComponent('How are you right now?') +
        '&details=' + encodeURIComponent('Open your mood diary and check in. Or just ignore this.\n' + appUrl()) +
        '&dates=' + f(start) + '/' + f(end) + '&recur=' + encodeURIComponent('RRULE:FREQ=DAILY') + (tz ? '&ctz=' + encodeURIComponent(tz) : '');
    }

    // ---------- Values for the screens ----------
    renderVals() {
      var v = super.renderVals(), self = this, s = this.state, S = s.set;
      var now = new Date(), today = now.getDate(), yday = today - 1;
      // Looking back: a past day shows its own words, in order.
      var msel = Math.min(Math.max(1, s.monthSel), today);
      if (msel !== today) {
        var mv = this.dayFor(msel, today, yday, null);
        if (mv) v.month.selDesc = cap(mv.words.join(', then ')) + (mv.causes.length ? ', mostly about ' + mv.causes[0].toLowerCase() : '') + (mv.added ? ' (added the next day)' : '');
      }
      if (yday >= 1) {
        var yv = this.dayFor(yday, today, yday, null);
        v.month.editLabel = !yv ? 'Add how yesterday felt' : yv.added ? 'Change what you added' : 'Add to yesterday';
      }
      // Delete everything also clears the diary kept on the phone.
      var wipe = v.doDelete;
      v.doDelete = function () { self.store.log = []; self.store.goods = []; self.store.results = {}; self.store.mine = { causes: [], ideas: [] }; wipe(); self.persist(); };
      v.exportCsv = function () { self.exportCsv(); };
      v.exportPdf = function () { self.exportPdf(); };
      v.exportIcs = function () { self.exportIcs(); };
      var put = function (k) { return function (ev) { var o = {}; o[k] = ev.target.value; self.setState({ set: Object.assign({}, self.state.set, o) }); }; };
      v.setLineName = put('lineName'); v.setLineNumber = put('lineNumber');
      v.setTrustName = put('trustName'); v.setTrustPhone = put('trustPhone'); v.setEmergency = put('emergency');
      var digits = function (n) { return String(n || '').replace(/[^\d+*#]/g, ''); };
      var sos = digits(S.emergency) || '112', line = digits(S.lineNumber), trust = digits(S.trustPhone);
      var days = 0;
      for (var d = 1; d < today; d++) if (this.entriesOn(d).length) days++;
      if (s.checkins.length) days++;
      v.app = {
        rems: v.set.rems.map(function (r, i) {
          var k = ['morning', 'afternoon', 'evening'][i];
          return Object.assign({}, r, { show: S.rems[k][0], cal: self.calUrl(S.rems[k][1]) });
        }),
        countLine: (s.checkins.length ? s.checkins.length + (s.checkins.length === 1 ? ' check-in' : ' check-ins') + ' today, ' : 'No check-ins today. ') +
          days + (days === 1 ? ' day' : ' days') + ' with check-ins this month.',
        lineName: S.lineName || '', lineNumber: S.lineNumber || '', trustName: S.trustName || '', trustPhone: S.trustPhone || '', emergency: sos,
        hasLine: !!line, noLine: !line, lineCall: 'tel:' + line, lineText: 'sms:' + line,
        hasTrust: !!trust, noTrust: !trust, trustText: 'sms:' + trust, sosCall: 'tel:' + sos,
        helpFoot: line || trust ? 'Change these in Settings.' : 'Add your helpline and someone you trust in Settings, so they\u2019re one tap away.'
      };
      if (!S.lineName && line) v.app.lineName = 'your helpline';
      if (!S.trustName && trust) v.app.trustName = 'someone I trust';
      return v;
    }
  }

  window.MoodApp = App;
})();
