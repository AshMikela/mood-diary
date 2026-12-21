/* "Add to home screen" helper. Only shows in a phone browser, never inside the installed app.
   Chrome (and Samsung Internet, Edge) offer a one-tap install through beforeinstallprompt;
   everywhere else it says where that browser keeps the option, and in an app's built-in
   browser (Instagram, Messenger, Telegram...) it offers to open the page in Chrome. */
(function () {
  var ua = navigator.userAgent || '';
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var android = /Android/i.test(ua);
  var ios = !android && (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  var force = /[?&]install=/.test(location.search);          // for testing on a laptop: ?install=chrome etc.
  if (standalone || (!android && !ios && !force)) return;

  var LATER = 'mood-install-later';
  var later = false;
  try { later = !!sessionStorage.getItem(LATER); } catch (e) {}

  var kind = (force && (location.search.match(/[?&]install=([a-z]+)/) || [])[1]) ||
    (/; wv\)|FBAN|FBAV|FB_IAB|Instagram|Line\/|Telegram|Snapchat|musical_ly|Bytedance|MicroMessenger|GSA\/|Twitter/i.test(ua) ? 'inapp'
      : /SamsungBrowser/i.test(ua) ? 'samsung'
      : /Firefox|FxiOS/i.test(ua) ? 'firefox'
      : /EdgA|EdgiOS/i.test(ua) ? 'edge'
      : /OPR\/|OPT\//i.test(ua) ? 'opera'
      : ios && !/CriOS/i.test(ua) ? 'safari'
      : 'chrome');
  if (ios && kind === 'inapp') kind = 'inapp-ios';

  var deferred = null, box = null, shown = false;
  var here = location.href.split('#')[0].replace(/[?&]install=[a-z]+/, '').replace(/\?$/, '');
  var chromeLink = 'intent://' + here.replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=com.android.chrome;end';

  var HOW = {
    chrome: 'Tap <b aria-label="the three-dot menu">\u22EE</b> at the top right (or bottom right), then <b>Add to home screen</b> or <b>Install app</b>.',
    samsung: 'Tap <b aria-label="the menu">\u2261</b> at the bottom right, then <b>Add page to</b>, then <b>Home screen</b>.',
    firefox: 'Tap <b aria-label="the three-dot menu">\u22EE</b>, then <b>Add app to Home screen</b>.',
    edge: 'Tap <b aria-label="the menu">\u22EF</b> at the bottom, then <b>Add to phone</b>.',
    opera: 'Tap <b aria-label="the three-dot menu">\u22EE</b>, then <b>Add to</b>, then <b>Home screen</b>.',
    safari: 'Tap <b>Share</b>, then <b>Add to Home Screen</b>.'
  };

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function render() {
    if (!box) {
      box = document.createElement('section');
      box.id = 'install';
      box.setAttribute('aria-label', 'Add Mood to your home screen');
      box.addEventListener('click', onClick);
      document.body.appendChild(box);
    }
    var title, body, main = '', alt = '';
    if (deferred) {
      title = 'Put Mood on your home screen';
      body = 'It opens like an app, works offline, and your diary stays on this phone.';
      main = '<button type="button" data-act="add" class="in-main">Add to home screen</button>';
    } else if (kind === 'inapp') {
      title = 'Open this in Chrome first';
      body = 'This window belongs to another app, so it can\u2019t add Mood to your home screen. Chrome can.';
      main = '<a href="' + esc(chromeLink) + '" data-act="chrome" class="in-main">Open in Chrome</a>';
      alt = '<button type="button" data-act="copy" class="in-alt">Copy the link</button>';
    } else if (kind === 'inapp-ios') {
      title = 'Open this in Safari first';
      body = 'This window belongs to another app. Use its menu to open the page in Safari, then tap Share and Add to Home Screen.';
      alt = '<button type="button" data-act="copy" class="in-alt">Copy the link</button>';
    } else {
      title = 'Put Mood on your home screen';
      body = HOW[kind] || HOW.chrome;
      if (android && kind === 'chrome') alt = '<a href="' + esc(chromeLink) + '" data-act="chrome" class="in-alt">No \u22EE menu? Open in Chrome</a>';
    }
    box.innerHTML =
      '<p class="in-t">' + title + '</p>' +
      '<p class="in-b">' + body + '</p>' +
      '<div class="in-row">' + main + alt + '<button type="button" data-act="later" class="in-later">Not now</button></div>' +
      '<p class="in-note" role="status" aria-live="polite"></p>';
  }

  function note(text) { var n = box && box.querySelector('.in-note'); if (n) n.textContent = text; }

  function hide() { if (box) { box.remove(); box = null; } shown = false; }

  function onClick(ev) {
    var t = ev.target.closest('[data-act]');
    if (!t) return;
    var act = t.getAttribute('data-act');
    if (act === 'later') { try { sessionStorage.setItem(LATER, '1'); } catch (e) {} later = true; hide(); }
    else if (act === 'add' && deferred) {
      var p = deferred; deferred = null;
      p.prompt();
      (p.userChoice || Promise.resolve({})).then(function (c) {
        if (c && c.outcome === 'accepted') done();
        else render();
      });
    } else if (act === 'copy') {
      ev.preventDefault();
      var ok = function () { note('Copied. Open Chrome, paste it into the address bar, and go.'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(here).then(ok, function () { note(here); });
      else note(here);
    }
  }

  function done() {
    if (!box) render();
    box.innerHTML = '<p class="in-t">Added to your home screen</p><p class="in-b">Open Mood from there from now on. What you logged here comes with it.</p>';
    setTimeout(hide, 7000);
  }

  function show() { if (later || shown) return; shown = true; render(); }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    if (later) return;
    shown ? render() : show();
  });
  window.addEventListener('appinstalled', function () { deferred = null; later = false; shown = true; done(); });

  // Give Chrome a moment to offer its one-tap install before falling back to directions.
  setTimeout(show, 1500);
})();
