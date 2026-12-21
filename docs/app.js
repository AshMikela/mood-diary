/* Mood diary: a tiny runtime that draws the canvas screens (.dc.html) in a phone browser.
   It understands what the canvas files use: {{holes}}, <sc-if>, <sc-for>, <dc-import> and onX="{{handler}}".
   Each render builds the screen as HTML, then patches the page in place, so animations, focus and
   scroll positions survive. Elements carry a key from their place in the template, so screens and
   list items are matched by identity rather than by position. */
(function (G) {
  'use strict';

  var pending = false, afterQ = [], roots = [];
  function schedule() {
    if (pending) return;
    pending = true;
    (G.requestAnimationFrame || setTimeout)(flush);
  }
  function flush() {
    pending = false;
    roots.forEach(function (r) { r.render(); });
    var q = afterQ; afterQ = [];
    q.forEach(function (f) { try { f(); } catch (e) { console.error(e); } });
  }

  function DCLogic(props) { this.props = props || {}; this.state = {}; }
  DCLogic.prototype.setState = function (patch, cb) {
    var p = typeof patch === 'function' ? patch(this.state, this.props) : patch;
    if (p) this.state = Object.assign({}, this.state, p);
    schedule();
    if (cb) afterQ.push(cb);
  };
  DCLogic.prototype.forceUpdate = function (cb) { schedule(); if (cb) afterQ.push(cb); };

  // ---------- Templates ----------
  var KEY = '\u0001', EV = '\u0002';
  var nextKey = 0;
  function parseAttrs(s) {
    var o = {};
    s.replace(/([\w:-]+)\s*=\s*"([^"]*)"/g, function (m, k, v) { o[k] = v; return m; });
    return o;
  }
  function textNode(chunk) {
    // Give every element a key from its place in the template, and turn onX="{{f}}" into data-onx.
    chunk = chunk.replace(/<([a-zA-Z][\w:-]*)(?=[\s>\/])/g, function (m, tag) { return '<' + tag + ' data-k="' + (nextKey++) + KEY + '"'; });
    chunk = chunk.replace(/\son([A-Z][a-zA-Z]*)="\{\{([^}]*)\}\}"/g, function (m, name, expr) {
      return ' data-on' + name.toLowerCase() + '="' + EV + expr.trim() + EV + '"';
    });
    var parts = [], re = /\{\{([^}]*)\}\}|\u0002([^\u0002]*)\u0002|\u0001/g, last = 0, m;
    while ((m = re.exec(chunk))) {
      if (m.index > last) parts.push({ lit: chunk.slice(last, m.index) });
      if (m[1] !== undefined) parts.push({ hole: m[1].trim() });
      else if (m[2] !== undefined) parts.push({ ev: m[2] });
      else parts.push({ lp: true });
      last = re.lastIndex;
    }
    if (last < chunk.length) parts.push({ lit: chunk.slice(last) });
    return { t: 'txt', parts: parts };
  }
  function compile(src) {
    src = src.replace(/<!--[\s\S]*?-->/g, '');
    var pos = 0;
    function parse(endTag) {
      var nodes = [];
      while (pos < src.length) {
        var re = /<(\/?)(sc-if|sc-for|dc-import)\b([^>]*)>/g;
        re.lastIndex = pos;
        var m = re.exec(src), stop = m ? m.index : src.length;
        if (stop > pos) nodes.push(textNode(src.slice(pos, stop)));
        if (!m) { pos = src.length; break; }
        pos = m.index + m[0].length;
        if (m[1]) {
          if (m[2] !== endTag) throw new Error('Template: unexpected </' + m[2] + '>');
          return nodes;
        }
        var attrs = parseAttrs(m[3]);
        if (m[2] === 'dc-import') {
          var close = src.indexOf('</dc-import>', pos);
          pos = close + '</dc-import>'.length;
          nodes.push({ t: 'imp', attrs: attrs });
        } else {
          var kids = parse(m[2]);
          nodes.push({ t: m[2] === 'sc-if' ? 'if' : 'for', attrs: attrs, kids: kids });
        }
      }
      if (endTag) throw new Error('Template: missing </' + endTag + '>');
      return nodes;
    }
    return parse(null);
  }
  function holeOf(v) { var m = /\{\{([^}]*)\}\}/.exec(v || ''); return m ? m[1].trim() : null; }
  function look(expr, scopes) {
    if (expr === 'true') return true;
    if (expr === 'false') return false;
    var parts = expr.split('.');
    for (var i = 0; i < scopes.length; i++) {
      var sc = scopes[i];
      if (sc && typeof sc === 'object' && parts[0] in sc) {
        var x = sc;
        for (var j = 0; j < parts.length; j++) x = x == null ? undefined : x[parts[j]];
        return x;
      }
    }
    return undefined;
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fillAttr(v, scopes) {
    return v.replace(/\{\{([^}]*)\}\}/g, function (m, e) { var x = look(e.trim(), scopes); return x == null ? '' : String(x); });
  }
  function camel(s) { return s.replace(/-(\w)/g, function (m, c) { return c.toUpperCase(); }); }

  function renderNodes(nodes, scopes, ctx, lp) {
    var out = '';
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.t === 'txt') {
        for (var j = 0; j < n.parts.length; j++) {
          var p = n.parts[j];
          if (p.lit !== undefined) out += p.lit;
          else if (p.lp) out += lp;
          else if (p.hole !== undefined) {
            var v = look(p.hole, scopes);
            out += (v == null || typeof v === 'function') ? '' : esc(v);
          } else {
            var f = look(p.ev, scopes);
            if (typeof f === 'function') { ctx.h.push(f); out += (ctx.h.length - 1); }
            else out += '-1';
          }
        }
      } else if (n.t === 'if') {
        var c = look(holeOf(n.attrs.value) || 'false', scopes);
        if (c && c !== 'false') out += renderNodes(n.kids, scopes, ctx, lp);
      } else if (n.t === 'for') {
        var list = look(holeOf(n.attrs.list) || '', scopes) || [], as = n.attrs.as || 'item';
        for (var k = 0; k < list.length; k++) {
          var sc = {}; sc[as] = list[k];
          out += renderNodes(n.kids, [sc].concat(scopes), ctx, lp + '.' + k);
        }
      } else if (n.t === 'imp') {
        var props = {};
        Object.keys(n.attrs).forEach(function (a) {
          if (a === 'name' || a.indexOf('hint-') === 0) return;
          props[camel(a)] = fillAttr(n.attrs[a], scopes);
        });
        out += ctx.child(n.attrs.name, (props.uid || 'c') + lp, props);
      }
    }
    return out;
  }

  // ---------- Patching the page ----------
  function keyOf(n) { return n.nodeType === 1 ? n.getAttribute('data-k') : null; }
  function syncValue(a, b) {
    if (a.tagName !== 'INPUT' && a.tagName !== 'TEXTAREA') return;
    var v = b.getAttribute('value');
    if (v == null) v = '';
    if (a.value !== v) a.value = v;
  }
  function syncAttrs(a, b) {
    var i, at;
    for (i = a.attributes.length - 1; i >= 0; i--) {
      at = a.attributes[i];
      if (at.namespaceURI ? !b.hasAttributeNS(at.namespaceURI, at.localName) : !b.hasAttribute(at.name)) a.removeAttribute(at.name);
    }
    for (i = 0; i < b.attributes.length; i++) {
      at = b.attributes[i];
      if (at.namespaceURI) { if (a.getAttributeNS(at.namespaceURI, at.localName) !== at.value) a.setAttributeNS(at.namespaceURI, at.name, at.value); }
      else if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
    }
    syncValue(a, b);
  }
  function prepareNew(n) {
    if (n.nodeType !== 1) return;
    if (n.tagName === 'TEXTAREA') { n.value = n.getAttribute('value') || ''; }
    var ts = n.querySelectorAll ? n.querySelectorAll('textarea') : [];
    for (var i = 0; i < ts.length; i++) ts[i].value = ts[i].getAttribute('value') || '';
  }
  function morphNode(a, b) {
    if (a.nodeType === 3) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
    syncAttrs(a, b);
    if (a.tagName === 'TEXTAREA') return;
    morphChildren(a, b);
  }
  function morphChildren(from, to) {
    var toKids = Array.prototype.slice.call(to.childNodes);
    var keyed = {};
    for (var c = from.firstChild; c; c = c.nextSibling) { var k = keyOf(c); if (k) keyed[k] = c; }
    var cursor = from.firstChild;
    for (var i = 0; i < toKids.length; i++) {
      var t = toKids[i], match = null;
      if (t.nodeType === 1) {
        var kk = keyOf(t), m = kk && keyed[kk];
        if (m && m.tagName === t.tagName) { match = m; delete keyed[kk]; }
      } else if (t.nodeType === 3) {
        if (cursor && cursor.nodeType === 3) match = cursor;
      } else continue;
      if (match) {
        if (match === cursor) cursor = cursor.nextSibling;
        else from.insertBefore(match, cursor);
        morphNode(match, t);
      } else {
        from.insertBefore(t, cursor);
        prepareNew(t);
      }
    }
    while (cursor) { var nx = cursor.nextSibling; from.removeChild(cursor); cursor = nx; }
  }

  // ---------- Components ----------
  var registry = {}, tplCache = {};
  function register(name, Cls, template) { registry[name] = Cls; tplCache[name] = compile(template); }

  var EVENTS = { click: 'onclick', pointerdown: 'onpointerdown', pointermove: 'onpointermove', pointerup: 'onpointerup',
    pointercancel: 'onpointercancel', keydown: 'onkeydown', input: 'onchange', change: 'onchange' };

  function Root(el, name, props) {
    this.el = el; this.name = name;
    this.inst = new registry[name](props || {});
    this.kids = {}; this.handlers = []; this.mounted = false;
    var self = this;
    Object.keys(EVENTS).forEach(function (type) {
      el.addEventListener(type, function (ev) { self.dispatch(ev, EVENTS[type]); }, type.indexOf('pointer') === 0 ? { passive: true } : false);
    });
    roots.push(this);
    this.render();
  }
  Root.prototype.dispatch = function (ev, attr) {
    var stopped = false;
    for (var node = ev.target; node && node !== this.el.parentNode; node = node.parentNode) {
      if (node.nodeType !== 1) continue;
      var id = node.getAttribute('data-' + attr);
      if (id == null) continue;
      var f = this.handlers[+id];
      if (typeof f !== 'function') continue;
      var cur = node;
      var syn = {
        nativeEvent: ev, type: ev.type, target: ev.target, currentTarget: cur,
        clientX: ev.clientX, clientY: ev.clientY, pointerId: ev.pointerId, key: ev.key,
        preventDefault: function () { ev.preventDefault(); },
        stopPropagation: function () { stopped = true; ev.stopPropagation(); }
      };
      try { f(syn); } catch (e) { console.error(e); }
      if (stopped) break;
    }
  };
  Root.prototype.render = function () {
    var self = this, used = {}, fresh = [], updated = [];
    var ctx = {
      h: [],
      child: function (name, key, props) {
        var Cls = registry[name];
        if (!Cls) return '';
        var k = self.kids[key];
        if (!k) { k = self.kids[key] = { inst: new Cls(props) }; fresh.push(k); }
        else { k.prev = k.inst.props; k.inst.props = props; updated.push(k); }
        used[key] = true;
        return renderNodes(tplCache[name], [k.inst.renderVals()], ctx, key);
      }
    };
    var html = renderNodes(tplCache[this.name], [this.inst.renderVals()], ctx, '');
    var tpl = document.createElement('template');
    tpl.innerHTML = html;
    morphChildren(this.el, tpl.content);
    this.handlers = ctx.h;
    Object.keys(this.kids).forEach(function (key) {
      if (used[key]) return;
      var gone = self.kids[key].inst;
      delete self.kids[key];
      if (gone.componentWillUnmount) gone.componentWillUnmount();
    });
    fresh.forEach(function (k) { if (k.inst.componentDidMount) k.inst.componentDidMount(); });
    updated.forEach(function (k) { if (k.inst.componentDidUpdate) k.inst.componentDidUpdate(k.prev || {}); });
    if (!this.mounted) { this.mounted = true; if (this.inst.componentDidMount) this.inst.componentDidMount(); }
    else if (this.inst.componentDidUpdate) this.inst.componentDidUpdate(this.inst.props);
  };

  G.DCLogic = DCLogic;
  G.DC = { register: register, mount: function (el, name, props) { return new Root(el, name, props); }, schedule: schedule };
})(typeof window !== 'undefined' ? window : this);

var GlowComponent = (function () {

class Component extends DCLogic {
  constructor(props) {
    super(props);
    var mq = (typeof window !== 'undefined' && window.matchMedia) ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    // dp/de are the colour actually shown; they glide towards the p/e props.
    this.state = { reduce: !!(mq && mq.matches), dp: this.target(props).p, de: this.target(props).e };
  }
  target(pr) {
    var num = function (v, d) { var n = Number(v); return (v === undefined || v === null || v === '' || isNaN(n)) ? d : n; };
    return { p: Math.max(0, Math.min(100, num(pr.p, 72))), e: Math.max(0, Math.min(100, num(pr.e, 55))) };
  }
  componentDidMount() {
    var self = this;
    if (typeof window === 'undefined' || !window.matchMedia) return;
    this.mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.onMq = function (ev) { self.setState({ reduce: ev.matches }); };
    if (this.mq.addEventListener) this.mq.addEventListener('change', this.onMq);
    if (this.mq.matches !== this.state.reduce) this.setState({ reduce: this.mq.matches });
  }
  componentDidUpdate(prev) {
    var t = this.target(this.props), o = this.target(prev);
    if (t.p === o.p && t.e === o.e) return;
    if (this.state.reduce || typeof window === 'undefined' || !window.requestAnimationFrame) {
      this.setState({ dp: t.p, de: t.e });
      return;
    }
    if (this.raf) return;
    var self = this;
    var tick = function () {
      var g = self.target(self.props), s = self.state;
      var np = s.dp + (g.p - s.dp) * 0.18, ne = s.de + (g.e - s.de) * 0.18;
      var done = Math.abs(g.p - np) < 0.4 && Math.abs(g.e - ne) < 0.4;
      self.setState({ dp: done ? g.p : np, de: done ? g.e : ne });
      self.raf = done ? null : window.requestAnimationFrame(tick);
    };
    this.raf = window.requestAnimationFrame(tick);
  }
  componentWillUnmount() {
    if (this.mq && this.mq.removeEventListener) this.mq.removeEventListener('change', this.onMq);
    if (this.raf && typeof window !== 'undefined') window.cancelAnimationFrame(this.raf);
    this.raf = null;
  }
  flag(v, d) {
    if (v === undefined || v === null || v === '') return d;
    return v === true || v === 'true';
  }
  mix(a, b, t) { return a.map(function (v, i) { return v + (b[i] - v) * t; }); }
  // ---------- Mood colours ----------
  // Each kind of mood has its own colour and its own place on the map. The light takes the colours
  // of the moods nearest to it. Right on a mood it's that colour. Between moods (say tired and angry)
  // the glow shows each mood's own colour, blue and red moving around each other, never one mixed colour.
  // Low-energy colours are darker. Tense turns red and orange a little towards raspberry.
  moods() {
    // p, e: where the mood sits on the map. cols: its family of three colours (OKLCH lightness, chroma, hue),
    // the first being its own colour. at: where its colours sit inside the glow; moods next to each
    // other on the map sit on opposite sides, so a mix shows both.
    return [
      { name: 'in between', p: 50, e: 50, at: 0, cols: [[0.68, 0.10, 305], [0.74, 0.09, 345], [0.64, 0.11, 275]] },
      { name: 'angry', p: 10, e: 88, at: 200, cols: [[0.60, 0.22, 27], [0.68, 0.20, 45], [0.52, 0.21, 8]] },
      { name: 'lots of energy', p: 48, e: 92, at: 45, cols: [[0.74, 0.18, 55], [0.82, 0.17, 78], [0.68, 0.18, 28]] },
      { name: 'happy', p: 86, e: 84, at: 250, cols: [[0.87, 0.17, 90], [0.78, 0.17, 62], [0.92, 0.13, 108]] },
      { name: 'good', p: 90, e: 46, at: 95, cols: [[0.80, 0.13, 50], [0.73, 0.15, 0], [0.86, 0.12, 80]] },
      { name: 'calm', p: 76, e: 18, at: 300, cols: [[0.66, 0.12, 190], [0.70, 0.12, 228], [0.80, 0.12, 165]] },
      { name: 'tired', p: 44, e: 8, at: 145, cols: [[0.52, 0.12, 255], [0.62, 0.10, 282], [0.55, 0.09, 222]] },
      { name: 'sad', p: 10, e: 26, at: 350, cols: [[0.44, 0.18, 280], [0.50, 0.19, 302], [0.42, 0.16, 262]] }
    ];
  }
  // How much each mood counts where the light is (weights add up to 1).
  moodMix(p, e, tense) {
    var M = this.moods(), out = [], sum = 0, s2 = 0, i, self = this;
    for (i = 0; i < M.length; i++) {
      var dx = p - M[i].p, dy = e - M[i].e, d = Math.sqrt(dx * dx + dy * dy) * (i === 0 ? 1.8 : 1);
      out.push({ m: M[i], w: 1 / Math.pow(d + 3, 3) });
      sum += out[i].w;
    }
    // Moods that hardly count are left out, so a clear mood shows clearly.
    out.forEach(function (o) { o.w = Math.max(0, o.w / sum - 0.06); s2 += o.w; });
    out.forEach(function (o) {
      var warm = o.m.name === 'angry' || o.m.name === 'lots of energy';
      o.w = o.w / s2;
      o.labs = o.m.cols.map(function (c) {
        var h = (c[2] - (tense && warm ? 18 : 0)) * Math.PI / 180;
        return [c[0], c[1] * Math.cos(h), c[1] * Math.sin(h)];
      });
      o.lab = o.labs[0];
      o.rgbs = o.labs.map(function (l) { return self.labToRgb(l); });
      o.rgb = o.rgbs[0];
    });
    return out;
  }
  blendLab(mix) {
    var l = [0, 0, 0];
    mix.forEach(function (o) { l[0] += o.lab[0] * o.w; l[1] += o.lab[1] * o.w; l[2] += o.lab[2] * o.w; });
    return l;
  }
  labToRgb(lab) {
    var conv = function (L, a, b) {
      var l = L + 0.3963377774 * a + 0.2158037573 * b, m = L - 0.1055613458 * a - 0.0638541728 * b, s = L - 0.0894841775 * a - 1.2914855480 * b;
      l = l * l * l; m = m * m * m; s = s * s * s;
      return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
    };
    var lin = conv(lab[0], lab[1], lab[2]);
    var inside = function (v) { return v[0] >= -0.001 && v[0] <= 1.001 && v[1] >= -0.001 && v[1] <= 1.001 && v[2] >= -0.001 && v[2] <= 1.001; };
    // Out of the screen's range: keep the lightness and hue, and find the strongest colour that fits.
    if (!inside(lin)) {
      var lo = 0, hi = 1, n = 0;
      for (; n < 18; n++) { var mid = (lo + hi) / 2; if (inside(conv(lab[0], lab[1] * mid, lab[2] * mid))) lo = mid; else hi = mid; }
      lin = conv(lab[0], lab[1] * lo, lab[2] * lo);
    }
    return lin.map(function (x) {
      x = Math.max(0, Math.min(1, x));
      return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
    });
  }
  // One colour, for tints and the sky (the light around the glow mixes, as light does).
  colorFor(p, e, tense) { return this.labToRgb(this.blendLab(this.moodMix(p, e, tense))); }
  // A whole day: every check-in adds its moods, and each counts the same,
  // so the day's glow holds all of them in proportion. points: "p,e,tense;p,e,tense".
  pointsOf(str) {
    if (!str) return null;
    var out = String(str).split(';').map(function (x) {
      var a = x.split(',');
      return [Number(a[0]), Number(a[1]), a[2] === '1' || a[2] === 'true'];
    }).filter(function (a) { return a.length === 3 && !isNaN(a[0]) && !isNaN(a[1]); });
    return out.length ? out : null;
  }
  dayMix(pts, tense) {
    var self = this, sum = null;
    pts.forEach(function (pt) {
      var m = self.moodMix(pt[0], pt[1], pt[2]);
      if (!sum) sum = m.map(function (o) { return o.w; });
      else m.forEach(function (o, i) { sum[i] += o.w; });
    });
    var out = this.moodMix(pts[pts.length - 1][0], pts[pts.length - 1][1], tense), s2 = 0;
    // Moods that only brushed the day are left out, so the day's colours stay clear, not grey.
    out.forEach(function (o, i) { o.w = Math.max(0, sum[i] / pts.length - 0.08); s2 += o.w; });
    out.forEach(function (o) { o.w = o.w / s2; });
    return out;
  }
  // For small dots: the two strongest moods' own colours side by side, not mixed into one.
  paintMix(mix) {
    mix = mix.slice().sort(function (x, y) { return y.w - x.w; });
    var rgb = function (c) { return 'rgb(' + c.join(',') + ')'; };
    if (mix[1].w < 0.2) return rgb(mix[0].rgb);
    var a = mix[0], b = mix[1];
    if (b.lab[0] > a.lab[0]) { var t = a; a = b; b = t; }
    return 'linear-gradient(135deg, ' + rgb(a.rgb) + ' 28%, ' + rgb(b.rgb) + ' 72%)';
  }
  paint(p, e, tense) { return this.paintMix(this.moodMix(p, e, tense)); }
  // A smooth pebble: the radius drifts with two and three soft lobes (plus quicker ripples when tense).
  blob(R, amp, seed, ripple) {
    var n = 14, pts = [], i;
    var f = function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); };
    for (i = 0; i < n; i++) {
      var a = i / n * 2 * Math.PI - Math.PI / 2;
      var w = 0.6 * Math.sin(2 * a + seed) + 0.4 * Math.sin(3 * a + seed * 1.7) + ripple * Math.sin(5 * a + seed * 2.3);
      var r = R * (1 + amp * w);
      pts.push([100 + r * Math.cos(a), 100 + r * Math.sin(a)]);
    }
    var d = 'M' + f(pts[0]);
    for (i = 0; i < n; i++) {
      var p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
      d += 'C' + f([p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]) + ' ' + f([p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]) + ' ' + f(p2);
    }
    return d + 'Z';
  }
  renderVals() {
    var pr = this.props;
    var num = function (v, d) { var n = Number(v); return (v === undefined || v === null || v === '' || isNaN(n)) ? d : n; };
    // Colour and brightness come from the gliding values; the rhythm of the motion
    // comes from the target, in steps, so the animations don't restart while it glides.
    var p = this.state.dp, e = this.state.de;
    var et = this.target(pr).e;
    var tense = this.flag(pr.tense, false);
    var size = num(pr.size, 240);
    var mode = pr.mode || 'float';
    var uid = String(pr.uid != null ? pr.uid : 'solo');
    var still = this.state.reduce;
    var breathe = mode === 'breathe';
    // 'hold': no float or squash, for a parent that scales the glow itself (one clock).
    var hold = mode === 'hold';
    var en = e / 100, ent = et / 100;
    var rgb = function (c) { return 'rgb(' + c.join(',') + ')'; };
    var self = this;
    // A soft sphere that slowly breathes its outline; quicker ripples when tense. The outline stays clean.
    var amp = tense ? 0.06 : 0.035, ripple = tense ? 0.45 : 0;
    var ds = [0.4, 1.7, 3.1, 4.4, 5.6].map(function (k) { return self.blob(56, amp, k, ripple); });
    var sine = '0.37 0 0.63 1', soft = '0.3 0.1 0.7 0.9';
    var lvl = ent < 0.34 ? 0 : ent < 0.67 ? 1 : 2;
    var quiet = still || hold || breathe;
    // No squash: the light inside stays put. Breathing grows and shrinks the whole glow evenly.
    var sv = '1 1;1 1;1 1', sd = '6s', st = '0;0.5;1';
    if (breathe && !still) { sv = '0.82 0.82;1.12 1.12;0.82 0.82'; st = '0;0.4;1'; sd = '10s'; }
    // The colours. Each mood nearby brings its family of three colours (calm: teal, aqua and mint), and they
    // melt into each other in wide, soft fields that circle slowly, like a mesh gradient.
    // Between moods each keeps its own colours on its own side: angry and low shows reds and blues
    // moving together, not purple. The nearer mood takes up more of the glow.
    // Given a whole day (points), every check-in adds its moods, so the day's glow holds all of them.
    var pts = this.pointsOf(pr.points);
    var ms = pts ? this.dayMix(pts, tense) : this.moodMix(p, e, tense), wmax = 0;
    ms.forEach(function (o) { wmax = Math.max(wmax, o.w); });
    var R = 4 + 28 * (1 - wmax);
    // A whole day can hold moods that never meet in one moment (calm, stressed, tired), so its moods
    // are spaced evenly around the glow, the biggest first, and none hides behind another.
    var dayAt = {};
    if (pts) {
      var act = ms.map(function (o, i) { return i; }).filter(function (i) { return ms[i].w > 0; });
      act.sort(function (x, y) { return ms[y].w - ms[x].w; });
      act.forEach(function (i, n) { dayAt[i] = 200 + n * 360 / act.length; });
    }
    var vals = {};
    ms.forEach(function (o, i) {
      var at = dayAt[i] != null ? dayAt[i] : o.m.at;
      var a = at * Math.PI / 180, rr = (i === 0 && !pts) ? 0 : R, w = o.w;
      var mx = 100 + rr * Math.cos(a), my = 100 + rr * Math.sin(a);
      var spread = 6 + 24 * w, rb = 10 * Math.min(1, w * 10) + 43 * Math.sqrt(w), op = Math.min(1, w * 5).toFixed(3);
      [0, 1, 2].forEach(function (k) {
        var b = (at + k * 120 + 30) * Math.PI / 180, j = i * 3 + k;
        var dx = (7 * Math.cos(j * 2.4)).toFixed(1), dy = (7 * Math.sin(j * 1.7)).toFixed(1), dur = 7 + (j * 1.618) % 8;
        vals['p' + j] = {
          cx: (mx + spread * Math.cos(b)).toFixed(1), cy: (my + spread * Math.sin(b)).toFixed(1),
          r: (rb * [1, 0.9, 0.8][k]).toFixed(1), c: rgb(o.rgbs[k]), o: op,
          mv: still ? '0 0;0 0;0 0' : '0 0;' + dx + ' ' + dy + ';0 0',
          mvDur: (tense ? dur * 0.5 : dur).toFixed(1) + 's'
        };
      });
    });
    vals.spin = still ? '0 100 100;0 100 100' : '0 100 100;360 100 100';
    vals.spinDur = tense ? '9s' : '26s';
    // Under the colour fields: the same colours mixed, rich, never grey; it only shows at the very edges.
    // The light around the glow mixes the colours, as light does.
    var bLab = this.blendLab(ms);
    var cB = this.labToRgb([bLab[0], bLab[1] * 1.1, bLab[2] * 1.1]);
    var cA = this.labToRgb([Math.min(0.92, bLab[0] + 0.06), bLab[1] * 1.1, bLab[2] * 1.1]);
    var cC = this.labToRgb([Math.max(0.25, bLab[0] - 0.08), bLab[1] * 1.15, bLab[2] * 1.15]);
    var label = pr.label || '';
    vals.boxPx = (size + 20) + 'px';
    vals.bg = pr.bg || 'transparent';
    vals.size = size;
    vals.uid = uid;
    vals.label = label;
    vals.hidden = label ? 'false' : 'true';
    vals.cA = rgb(cA); vals.cB = rgb(cB); vals.cC = rgb(cC);
    vals.light = rgb(this.mix(cA, [255, 255, 255], 0.7).map(Math.round));
    vals.lightA = (0.14 + en * 0.2).toFixed(2);
    vals.rimA = (0.42 - en * 0.12).toFixed(2);
    vals.hiA = (0.12 + en * 0.14).toFixed(2);
    vals.edge = rgb(this.mix(cB, [255, 255, 255], 0.3).map(Math.round));
    vals.haloA = (0.1 + en * 0.42).toFixed(2);
    vals.blurA = (0.3 + en * 0.45).toFixed(2);
    vals.haloBlur = (9 + en * 9).toFixed(1);
    vals.sine2 = sine + ';' + sine;
    vals.floatValues = quiet ? '0 0;0 0;0 0' : '0 0;0 -' + [3, 4, 5][lvl] + ';0 0';
    vals.floatDur = tense ? '3.1s' : '7.3s';
    vals.haloValues = still ? '1;1;1' : '0.85;1;0.85';
    vals.scaleValues = sv; vals.scaleTimes = st; vals.scaleSplines = sine + ';' + sine; vals.scaleDur = sd;
    vals.d0 = ds[0];
    vals.morphValues = still ? ds[0] + ';' + ds[0] : ds.concat([ds[0]]).join(';');
    vals.morphTimes = still ? '0;1' : '0;0.2;0.4;0.6;0.8;1';
    vals.morphSplines = still ? soft : [soft, soft, soft, soft, soft].join(';');
    vals.morphDur = tense ? '3.7s' : '11.3s';
    return vals;
  }
}

return Component;
})();
var Playtest = (function () {

class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = this.fresh(props);
  }

  // ---------- Content: fixed text from the research guide and the spec. No AI. ----------
  content() {
    if (this._c) return this._c;
    var I = function (title, time, kind, steps, why, evidence, source, caution) {
      return { title: title, time: time, kind: kind, steps: steps, why: why, evidence: evidence, source: source, caution: caution || '' };
    };
    var K = function (title, why) { return { title: title, why: why }; };
    var breathe = I('Slow, gentle breathing', '1 min', 'breath',
      ['Breathe in gently through your nose for 4.', 'Breathe out slowly for 6.', 'Keep it soft, not big. Repeat 6 times.'],
      'A slow out-breath slows your heart and settles your body. Keep it gentle: big deep breaths can wind you up.',
      'Moderate', 'Fincham 2023; Laborde 2022',
      'If noticing your breath makes it worse, open your eyes and focus on what\u2019s around you.');
    var linkWhy = 'Doing more of what tends to lift you is the heart of behavioural activation, one of the best-tested ways to ease low mood. Small and planned works better than waiting until you feel like it.';
    this._c = {
      linkWhy: linkWhy,
      intro: {
        why: 'Putting a feeling into words often takes a little of the edge off it.',
        over: 'Over time, your entries show what lifts you and what weighs on you.',
        what: 'A private diary that notices things and suggests what might help. Not therapy or medical advice.'
      },
      // Exact spec wording; a clinician still needs to review it.
      safety: 'Sometimes when people feel this hopeless, they have thoughts of ending their life. Are you having thoughts like that?',
      breath: { inS: 4, holdS: 0, outS: 6, count: 6, hint: 'Slow and gentle, not big. In through your nose for 4, out for 6.' },
      breatheIdea: breathe,
      // Each word sits where people usually put it: [word, pleasant 0-100, energy 0-100, side].
      // side 1 = a tense word, -1 = a calm word. Step 2 shows the words nearest the light, none picked.
      words: [
        ['Anxious', 20, 74, 1], ['Worried', 28, 60, 1], ['Nervous', 34, 68, 1], ['Scared', 14, 80, 1], ['Stressed', 24, 64, 1], ['Overwhelmed', 12, 70, 1],
        ['Angry', 8, 86, 0], ['Frustrated', 20, 74, 0], ['Irritated', 30, 64, 0], ['Resentful', 16, 56, 0], ['Jealous', 26, 58, 0], ['Envious', 32, 54, 0],
        ['Sad', 16, 32, -1], ['Drained', 28, 12, 0], ['Lonely', 20, 38, 0], ['Disappointed', 26, 44, 0], ['Numb', 36, 8, 0], ['Hopeless', 6, 16, 0],
        ['Mixed', 48, 52, 0], ['Not sure', 52, 44, 0], ['Bored', 40, 30, -1], ['Tired', 42, 18, -1], ['Restless', 42, 62, 1], ['Stuck', 34, 42, 0],
        ['Calm', 72, 28, -1], ['Relaxed', 80, 20, -1], ['Content', 74, 40, -1], ['Relieved', 68, 36, -1], ['Grateful', 82, 46, 0], ['Loving', 86, 52, 0],
        ['Happy', 84, 68, 0], ['Excited', 86, 86, 0], ['Proud', 78, 72, 0], ['Inspired', 76, 82, 0], ['Hopeful', 70, 60, 0], ['Amused', 74, 64, 0]
      ],
      // Ready-made moods for the screens shown on their own (their Tweaks pick one).
      scenes: {
        'Stressed at work': { p: 22, e: 58, tense: true, word: 'Overwhelmed', causes: ['Work or study'], strength: 'Very' },
        'Worried, waiting for news': { p: 28, e: 62, tense: true, word: 'Worried', causes: ['Waiting for news'], strength: 'Quite' },
        'Just tired': { p: 44, e: 14, tense: false, word: 'Tired', causes: ['Sleep'], strength: 'A little' },
        'Low and drained': { p: 18, e: 18, tense: false, word: 'Drained', causes: ['Sleep'], strength: 'Quite' },
        'Frustrated': { p: 14, e: 80, tense: false, word: 'Frustrated', causes: ['Partner'], strength: 'Quite' },
        'Calm and good': { p: 74, e: 30, tense: false, word: 'Calm', causes: ['Friends'], strength: 'Quite' },
        'Happy and bright': { p: 86, e: 80, tense: false, word: 'Happy', causes: ['Friends'], strength: 'Quite' },
        'Hopeless': { p: 8, e: 20, tense: false, word: 'Hopeless', causes: [], strength: 'Very' }
      },
      // A sample month so Looking back has something to show: [pleasant, energy] for days 1 to 31.
      month: [[64, 50], [70, 55], [58, 45], [75, 60], null, [72, 40], [30, 55], [55, 50], [62, 48], [48, 40], null, [85, 80], [74, 38], [26, 50], [52, 45], [60, 52], [44, 35], null, [82, 75], [76, 42], [46, 22], [66, 52], [42, 22], [71, 60], [57, 44], [35, 58], [79, 66], [63, 38], [50, 30], [73, 57], [61, 47]],
      families: {
        'Overwhelmed': {
          helps: [
            I('Brain dump, then one thing', '25 min', 'action', ['Write down everything on your plate.', 'Circle the one thing that matters most today.', 'Give everything else a day or time.', 'Work only on the circled thing for 25 minutes.'], 'Each switch between tasks costs time and adds mistakes. Giving the rest a plan stops it nagging at you.', 'Moderate', 'Masicampo & Baumeister 2011; Monsell 2003'),
            I('Ask for more time or help', '3 min', 'people', ['Write what\u2019s on your plate in one line.', 'Say what won\u2019t fit in the time you have.', 'Suggest one change: move, drop or share a task.', 'Send it, or say it calmly.'], 'People are more willing to help than we expect, and asking for more time didn\u2019t make others think less of the asker.', 'Moderate', 'Flynn & Lake 2008; Whillans 2022'),
            I('Short break, no phone', '10 min', 'body', ['Step away from all screens.', 'Walk, look out a window, or get water.', 'Come back and pick up one task.'], 'Breaks of ten minutes or less raise energy and ease tiredness. A break without your phone recharges you more.', 'Moderate', 'Albulescu 2022; Kang & Kurtzberg 2019')
          ],
          costs: [K('Juggling everything at once', 'Feels busy and productive, but each switch raises stress and errors.'), K('Checking email and alerts constantly', 'Feels like staying on top of things; checking about three times a day lowered stress.')]
        },
        'Worried': {
          helps: [
            I('One next step, with a time', '5 min', 'action', ['Ask: is there anything I can do about this?', 'If yes, pick one small, specific step.', 'Decide when and where you\u2019ll do it.', 'Let the worry rest until then.'], 'Worry tries to solve things in your head. A fixable problem shrinks fastest when one step has a time on it.', 'Strong', 'Problem-solving therapy, Cuijpers 2018'),
            I('Write the worry, check later', '2 min', 'mind', ['Write down what you fear will happen.', 'Note when you\u2019ll find out.', 'Afterwards, write what actually happened.'], 'Most worries don\u2019t come true. In one study 91% didn\u2019t, and logging what really happened reduced worry.', 'Moderate', 'LaFreniere & Newman 2016, 2020'),
            breathe
          ],
          costs: [K('Asking for reassurance again and again', 'Brings quick relief, but repeated reassurance-seeking is linked to more anxiety later.'), K('Avoiding what worries you', 'Relief right away, but avoiding keeps the fear going and can shrink your life.')]
        },
        'Overthinking': {
          helps: [
            I('Swap why for what next', '3 min', 'mind', ['Notice the loop: why, why me, what if.', 'Ask instead: what exactly is happening, right now?', 'Then: what is one small step I could take?', 'If there\u2019s none for now, say so and turn to something else.'], 'Asking why over and over keeps the loop turning. Switching to what and how questions helped people overthink less and feel less low in trials.', 'Moderate', 'Watkins 2008; Watkins 2012'),
            I('Give it a set time', '15 min', 'action', ['Pick 15 minutes later today for thinking it through.', 'When the thoughts start before then, jot one line and park them.', 'At that time, think it through on paper.', 'When the 15 minutes are up, stop, even mid-thought.'], 'Putting worries off to a set time cut down how much people worried in studies, and the thoughts still get a place to go.', 'Moderate', 'Borkovec 1983; McGowan & Behar 2013'),
            I('Something that takes your hands', '15 min', 'distraction', ['Pick something absorbing: cooking, a puzzle, tidying one spot, a game.', 'Give it 15 minutes, phone away.', 'When the thoughts come back, notice them and go back to the task.'], 'In experiments, a few minutes of absorbing distraction broke the loop and lifted low mood, while dwelling kept it low.', 'Moderate', 'Nolen-Hoeksema & Morrow 1993; Lyubomirsky & Nolen-Hoeksema 1995')
          ],
          costs: [K('Going over it again and again', 'Feels like working it out, but replaying the same questions keeps low mood and worry going longer.'), K('Talking it over and over with friends', 'Feels supportive, but going over the same problem together again and again can raise worry for both of you.')]
        },
        'Low': {
          helps: [
            I('Five-minute start', '5 min', 'action', ['Pick one small thing: routine, needed, or enjoyable.', 'Set a timer for 5 minutes.', 'Start before you feel like it.', 'Afterwards, notice any enjoyment or sense of done.'], 'Low mood makes us pull back, which removes what lifts us. Doing one small thing first breaks that loop.', 'Strong', 'Behavioural activation, Cuijpers 2007; Ekers 2014'),
            I('A ten-minute walk', '10 min', 'body', ['Walk at a comfortable, brisk pace.', 'Go outside if you can.', 'Leave your phone in your pocket.'], 'A short walk lifts mood and energy for a while, even when you don\u2019t expect it to.', 'Moderate', 'Weinstein 2024; Thayer 1987'),
            I('Let the sadness be there', '2 min', 'mind', ['Notice where the feeling sits in your body.', 'Let it be there, without fighting it.', 'Treat yourself as you\u2019d treat a sad friend.'], 'Sadness often signals a need for comfort, not fixing. Letting it be there tends to hurt less than pushing it away.', 'Moderate', 'Ford 2018; Campbell-Sills 2006')
          ],
          costs: [K('Cancelling plans, staying in', 'Feels easier now, but pulling back removes the things that usually lift mood.'), K('Sad music while going over it', 'Can feel soothing, but if you tend to dwell, it can deepen the low.')]
        },
        'Angry': {
          helps: [
            I('Pause before you act', '20 min', 'body', ['Breathe out slowly a few times.', 'Wait 20 minutes before you reply or act.', 'Write what you want to say, don\u2019t send.', 'Send it later, once calm, or not at all.'], 'Calming your body lowers anger. Venting, punching things or a hard run don\u2019t, across 154 studies.', 'Moderate', 'Kj\u00e6rvik & Bushman 2024'),
            I('Calm walk, not a hard run', '10 min', 'body', ['Walk at an easy pace, no phone.', 'Keep it gentle: don\u2019t try to run it off.', 'Decide what to do once you\u2019re back.'], 'Anger is high energy. Calm movement brings it down; hard exercise didn\u2019t reduce anger across studies.', 'Moderate', 'Kj\u00e6rvik & Bushman 2024; Weinstein 2024'),
            I('The fly-on-the-wall view', '3 min', 'mind', ['Replay what happened as if watching from across the room.', 'Ask why each person, you included, acted that way.', 'What would a fair outsider say is the next step?'], 'Seeing it from outside cooled angry thoughts in studies, and lets you think about it like a friend\u2019s problem.', 'Moderate', 'Mischkowski 2012; Kross 2014')
          ],
          costs: [K('Venting or ranting', 'Feels like letting it out, but venting doesn\u2019t lower anger and can raise aggression.'), K('Replaying what they did', 'Feels like making sense of it, but going over it keeps anger going longer.')]
        },
        'Lonely': {
          helps: [
            I('Guess, then call someone', '5 min', 'people', ['Pick one person you\u2019d like to hear from.', 'Guess, 0 to 10, how glad they\u2019ll be.', 'Call or send a voice message, not text.', 'Afterwards, compare how it went with your guess.'], 'People are gladder to hear from us than we predict, and a voice connects more than text.', 'Moderate', 'Kumar & Epley 2021; Liu 2023'),
            I('A small chat with anyone', '2 min', 'people', ['Say hello to someone nearby: a barista, neighbour, coworker.', 'Add one friendly question or remark.', 'Notice how you feel afterwards.'], 'Even brief chats with strangers lift mood more than people expect, and others usually like us more than we think.', 'Moderate', 'Epley & Schroeder 2014; Sandstrom & Dunn 2014'),
            I('Tell someone, once', '5 min', 'people', ['Tell one person how you\u2019ve been feeling.', 'Ask for what you need: comfort or another view.', 'Then talk about something else together.'], 'Being heard builds closeness, and a fresh view helps you move on. Going over it again and again doesn\u2019t.', 'Moderate', 'Nils & Rim\u00e9 2012; Spendelow 2017')
          ],
          costs: [K('Scrolling to fill the gap', 'Fills the quiet fast, but passive scrolling isn\u2019t real contact and can stir up comparison.'), K('Waiting for someone to reach out', 'Avoids risking a no, but people are gladder to hear from you than you think.')]
        },
        'Waiting for news': {
          helps: [
            I('Get absorbed in something', '20 min', 'distraction', ['Name it: this is waiting worry.', 'Pick something absorbing with an end: a game, cooking, a task.', 'Let the worry sit in the background.'], 'When nothing can be done, going over it doesn\u2019t prepare you. Getting absorbed is linked to less distress while waiting.', 'Moderate', 'Rankin 2019; Sweeny 2020'),
            I('Set a checking limit', '1 min', 'action', ['Choose one time a day to check for news.', 'When the urge to check comes, jot it down.', 'Let it wait until your check time.'], 'Checking again and again tends to increase doubt rather than settle it.', 'Early', 'van den Hout & Kindt 2003; Cougle 2012'),
            I('Let the worry be there', '2 min', 'mind', ['Notice where the worry sits in your body.', 'Let it be there, like weather passing through.', 'Go back to what you were doing.'], 'Pushing a worry away tends to make it bounce back. Letting the feeling be there is linked to less distress.', 'Moderate', 'Ford 2018; Wang 2020')
          ],
          costs: [K('Checking or searching for news', 'Brings a moment of relief, but repeated checking keeps the doubt alive.'), K('Bracing for the worst early', 'Feels like preparing, but it doesn\u2019t soften bad news and adds hours of worry now.')]
        }
      },
      // When a cause keeps coming with your good check-ins, this is what to suggest on a harder one.
      // Doing more of what lifts you is behavioural activation.
      links: (function () {
        var L = function (title, time, kind, steps) { return I(title, time, kind, steps, linkWhy, 'Strong', 'Cuijpers 2007; Ekers 2014'); };
        return {
          'Friends': L('Reach out to a friend', '5 min', 'people', ['Pick one friend you\u2019d like to see or hear from.', 'Message or call. Suggest something small: a call, a walk, a coffee.', 'If now doesn\u2019t work, agree on a time.']),
          'Family': L('Get in touch with family', '5 min', 'people', ['Pick one person in your family.', 'Call, message or drop by.', 'Share one small thing from your day.']),
          'Partner': L('Time with your partner', '20 min', 'people', ['Ask your partner for a little time together.', 'Do one small thing together: a walk, a meal, a show.', 'Put both phones away for it.']),
          'Being active': L('Move for ten minutes', '10 min', 'body', ['Pick something you like: a walk, stretching, dancing, stairs.', 'Keep going for ten minutes, at a pace that feels okay.', 'Notice how you feel afterwards.']),
          'Being alone': L('Some time to yourself', '20 min', 'mind', ['Find 20 minutes on your own, phone away.', 'Do something quiet you enjoy: read, walk, music.', 'If needed, tell people when you\u2019ll be back.']),
          'Sleep': L('Protect your sleep tonight', '2 min', 'action', ['Pick a time to start winding down tonight.', 'Put screens away half an hour before bed.', 'Keep your usual wake-up time tomorrow.']),
          'Work or study': L('Get one small thing done', '15 min', 'action', ['Pick one small task you can finish.', 'Work on it for 15 minutes, nothing else.', 'Notice the sense of done afterwards.']),
          'Body or health': L('Look after your body', '10 min', 'body', ['Drink some water, and eat something if you haven\u2019t.', 'Stretch or step outside for a few minutes.', 'Do one thing your body has been asking for.']),
          'Outdoors or weather': L('Get outside for a bit', '15 min', 'body', ['Step outside, somewhere green or near water if you can.', 'Walk or sit for 15 minutes, phone in your pocket.', 'Notice the light, the air, what you hear.']),
          'Hobbies or fun': L('Make time for something fun', '20 min', 'action', ['Pick something you enjoy for its own sake.', 'Give it 20 minutes, even before you feel like it.', 'Notice any enjoyment, even a little.']),
          'Caring for someone': L('Time with someone you care for', '15 min', 'people', ['Pick someone you look after: a child, a parent, a pet.', 'Spend 15 minutes on something you both enjoy.', 'Leave the to-do list out of it.']),
          'Home': L('Ten minutes for your space', '10 min', 'action', ['Pick one small spot: a desk, a shelf, a corner.', 'Tidy or brighten it for ten minutes.', 'Enjoy the finished spot for a moment.']),
          'Food or drink': L('Have a proper meal', '20 min', 'body', ['Make or get something you enjoy eating.', 'Sit down for it, away from screens.', 'Notice how you feel afterwards.']),
          'How I see myself': L('Note one thing you did well', '2 min', 'mind', ['Think of one thing you did well today, however small.', 'Write it down in one line.', 'Read it back once.'])
        };
      })()
    };
    return this._c;
  }

  // ---------- State ----------
  fresh(props) {
    var pr = props || this.props || {};
    var C = this.content(), sc = this.sceneEntry(pr);
    var screen = pr.screen || ((pr.start === 'Home') ? 'home' : 'intro1');
    var checkins = this.sample(pr);
    var cur = this.blank(), last = null;
    // A screen shown on its own starts inside the story its scene tells.
    if (pr.screen) {
      if (screen === 'more') cur = Object.assign(this.blank(), { p: sc.p, e: sc.e, tense: sc.tense, moved: true });
      if (['home', 'saved', 'safety', 'idea', 'doing', 'breathe', 'after', 'day'].indexOf(screen) >= 0) {
        last = sc; checkins = checkins.concat([sc]);
      }
    }
    var today = new Date().getDate();
    var monthSel = pr.monthPick === 'yesterday' && today > 1 ? today - 1 : today;
    return {
      screen: screen, anim: this.animFor('fade'), prev: 'home', demo: 0,
      cur: cur, checkins: checkins, daySel: -1, last: last, editDay: 0, days: {},
      fam: last ? this.family(last) : 'Overwhelmed', ideaIdx: 0, breathOnly: false, why: false, safeWhy: false,
      br: { phase: 'ready', n: 1 }, after: '', results: {},
      mine: { causes: [], ideas: [] }, causeMore: false, causeAdd: false, causeDraft: '', ideaAdd: false, ideaDraft: '',
      goods: [], goodDraft: '', monthSel: monthSel, mapFam: last ? this.family(last) : 'Overwhelmed', toast: '',
      wiped: false, set: { rems: { morning: [false, '09:00'], afternoon: [false, '14:00'], evening: [true, '21:00'] }, lock: false, ask: false }
    };
  }
  sceneEntry(pr) {
    var S = this.content().scenes, k = (pr && pr.scene && S[pr.scene]) ? pr.scene : 'Stressed at work', x = S[k];
    return { t: this.partOf(pr) === 'morning' ? '09:20' : this.partOf(pr) === 'day' ? '15:10' : '20:30', p: x.p, e: x.e, tense: x.tense, word: x.word, strength: x.strength, causes: x.causes.slice(), note: '', tried: '', result: '' };
  }
  blank() {
    return { p: 50, e: 50, tense: false, moved: false, press: false, drag: false, word: '', strength: '', causes: {}, noteOpen: false, note: '' };
  }
  // Sample check-ins that fit the time of day.
  sample(pr) {
    var part = this.partOf(pr), out = [];
    out.push({ t: '08:10', p: 72, e: 35, tense: false, word: 'Calm', strength: 'Quite', causes: ['Sleep'], note: '', tried: '', result: '' });
    if (part !== 'morning') out.push({ t: '12:40', p: 22, e: 52, tense: true, word: 'Overwhelmed', strength: 'Very', causes: ['Work or study'], note: '', tried: 'Slow, gentle breathing', result: 'Better' });
    if (part === 'evening' || part === 'night') out.push({ t: '18:30', p: 46, e: 16, tense: false, word: 'Tired', strength: 'Quite', causes: ['Work or study'], note: '', tried: '', result: '' });
    return out;
  }
  animFor(kind) {
    return {
      fwd: 'in-fwd .38s cubic-bezier(.05,.7,.1,1) both',
      back: 'in-back .38s cubic-bezier(.05,.7,.1,1) both',
      up: 'in-up .42s cubic-bezier(.32,.72,0,1) both',
      fade: 'in-fade .3s cubic-bezier(.4,0,.2,1) both'
    }[kind || 'fwd'];
  }
  begin() {
    if (this.state.screen === 'intro1') this.startDemo();
    if (this.state.screen === 'breathe') this.startBreath();
  }
  componentDidMount() { this.begin(); }
  componentDidUpdate(prev) {
    var p = this.props;
    if (prev.start !== p.start || prev.screen !== p.screen || prev.scene !== p.scene || prev.monthPick !== p.monthPick) {
      var self = this;
      this.stopTimers();
      this.setState(this.fresh(p), function () { self.begin(); });
    }
  }
  componentWillUnmount() {
    this.stopTimers();
    if (this.toastT) clearTimeout(this.toastT);
  }
  reduce() {
    return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  stopTimers() {
    if (this.demoT) { clearInterval(this.demoT); this.demoT = null; }
    if (this.brT) { clearTimeout(this.brT); this.brT = null; }
  }
  startDemo() {
    var self = this;
    if (this.demoT) clearInterval(this.demoT);
    this.demoT = setInterval(function () { self.setState({ demo: (self.state.demo + 1) % 5 }); }, 2600);
  }
  // One clock for the breathing: each phase sets the glow's size and the words together.
  startBreath() {
    var self = this, B = this.content().breath;
    var step = function (phase, n) {
      self.setState({ br: { phase: phase, n: n } });
      if (phase === 'ready') self.brT = setTimeout(function () { step('in', 1); }, 1600);
      else if (phase === 'in') self.brT = setTimeout(function () { step(B.holdS ? 'hold' : 'out', n); }, B.inS * 1000);
      else if (phase === 'hold') self.brT = setTimeout(function () { step('out', n); }, B.holdS * 1000);
      else if (phase === 'out') self.brT = setTimeout(function () { if (n < B.count) step('in', n + 1); else step('done', n); }, B.outS * 1000);
      // Shown on its own on the canvas, the exercise starts again after a pause.
      else if (phase === 'done' && self.props.screen === 'breathe') self.brT = setTimeout(function () { if (self.state.screen === 'breathe') step('ready', 1); }, 5000);
    };
    step('ready', 1);
  }
  go(to, kind) {
    var s = this.state;
    if (s.screen === to) return;
    this.stopTimers();
    this.setState({ screen: to, anim: this.animFor(kind), prev: s.screen, why: false, safeWhy: false });
    if (to === 'intro1') this.startDemo();
    if (to === 'breathe') this.startBreath();
  }
  toast(text) {
    var self = this;
    this.setState({ toast: text });
    if (this.toastT) clearTimeout(this.toastT);
    this.toastT = setTimeout(function () { self.setState({ toast: '' }); }, 2800);
  }

  // ---------- Helpers ----------
  mix(a, b, t) { return a.map(function (v, i) { return v + (b[i] - v) * t; }); }
  // ---------- Mood colours ----------
  // Each kind of mood has its own colour and its own place on the map. The light takes the colours
  // of the moods nearest to it. Right on a mood it's that colour. Between moods (say tired and angry)
  // the glow shows each mood's own colour, blue and red moving around each other, never one mixed colour.
  // Low-energy colours are darker. Tense turns red and orange a little towards raspberry.
  moods() {
    // p, e: where the mood sits on the map. cols: its family of three colours (OKLCH lightness, chroma, hue),
    // the first being its own colour. at: where its colours sit inside the glow; moods next to each
    // other on the map sit on opposite sides, so a mix shows both.
    return [
      { name: 'in between', p: 50, e: 50, at: 0, cols: [[0.68, 0.10, 305], [0.74, 0.09, 345], [0.64, 0.11, 275]] },
      { name: 'angry', p: 10, e: 88, at: 200, cols: [[0.60, 0.22, 27], [0.68, 0.20, 45], [0.52, 0.21, 8]] },
      { name: 'lots of energy', p: 48, e: 92, at: 45, cols: [[0.74, 0.18, 55], [0.82, 0.17, 78], [0.68, 0.18, 28]] },
      { name: 'happy', p: 86, e: 84, at: 250, cols: [[0.87, 0.17, 90], [0.78, 0.17, 62], [0.92, 0.13, 108]] },
      { name: 'good', p: 90, e: 46, at: 95, cols: [[0.80, 0.13, 50], [0.73, 0.15, 0], [0.86, 0.12, 80]] },
      { name: 'calm', p: 76, e: 18, at: 300, cols: [[0.66, 0.12, 190], [0.70, 0.12, 228], [0.80, 0.12, 165]] },
      { name: 'tired', p: 44, e: 8, at: 145, cols: [[0.52, 0.12, 255], [0.62, 0.10, 282], [0.55, 0.09, 222]] },
      { name: 'sad', p: 10, e: 26, at: 350, cols: [[0.44, 0.18, 280], [0.50, 0.19, 302], [0.42, 0.16, 262]] }
    ];
  }
  // How much each mood counts where the light is (weights add up to 1).
  moodMix(p, e, tense) {
    var M = this.moods(), out = [], sum = 0, s2 = 0, i, self = this;
    for (i = 0; i < M.length; i++) {
      var dx = p - M[i].p, dy = e - M[i].e, d = Math.sqrt(dx * dx + dy * dy) * (i === 0 ? 1.8 : 1);
      out.push({ m: M[i], w: 1 / Math.pow(d + 3, 3) });
      sum += out[i].w;
    }
    // Moods that hardly count are left out, so a clear mood shows clearly.
    out.forEach(function (o) { o.w = Math.max(0, o.w / sum - 0.06); s2 += o.w; });
    out.forEach(function (o) {
      var warm = o.m.name === 'angry' || o.m.name === 'lots of energy';
      o.w = o.w / s2;
      o.labs = o.m.cols.map(function (c) {
        var h = (c[2] - (tense && warm ? 18 : 0)) * Math.PI / 180;
        return [c[0], c[1] * Math.cos(h), c[1] * Math.sin(h)];
      });
      o.lab = o.labs[0];
      o.rgbs = o.labs.map(function (l) { return self.labToRgb(l); });
      o.rgb = o.rgbs[0];
    });
    return out;
  }
  blendLab(mix) {
    var l = [0, 0, 0];
    mix.forEach(function (o) { l[0] += o.lab[0] * o.w; l[1] += o.lab[1] * o.w; l[2] += o.lab[2] * o.w; });
    return l;
  }
  labToRgb(lab) {
    var conv = function (L, a, b) {
      var l = L + 0.3963377774 * a + 0.2158037573 * b, m = L - 0.1055613458 * a - 0.0638541728 * b, s = L - 0.0894841775 * a - 1.2914855480 * b;
      l = l * l * l; m = m * m * m; s = s * s * s;
      return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
    };
    var lin = conv(lab[0], lab[1], lab[2]);
    var inside = function (v) { return v[0] >= -0.001 && v[0] <= 1.001 && v[1] >= -0.001 && v[1] <= 1.001 && v[2] >= -0.001 && v[2] <= 1.001; };
    // Out of the screen's range: keep the lightness and hue, and find the strongest colour that fits.
    if (!inside(lin)) {
      var lo = 0, hi = 1, n = 0;
      for (; n < 18; n++) { var mid = (lo + hi) / 2; if (inside(conv(lab[0], lab[1] * mid, lab[2] * mid))) lo = mid; else hi = mid; }
      lin = conv(lab[0], lab[1] * lo, lab[2] * lo);
    }
    return lin.map(function (x) {
      x = Math.max(0, Math.min(1, x));
      return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
    });
  }
  // One colour, for tints and the sky (the light around the glow mixes, as light does).
  colorFor(p, e, tense) { return this.labToRgb(this.blendLab(this.moodMix(p, e, tense))); }
  // A whole day: every check-in adds its moods, and each counts the same,
  // so the day's glow holds all of them in proportion. points: "p,e,tense;p,e,tense".
  pointsOf(str) {
    if (!str) return null;
    var out = String(str).split(';').map(function (x) {
      var a = x.split(',');
      return [Number(a[0]), Number(a[1]), a[2] === '1' || a[2] === 'true'];
    }).filter(function (a) { return a.length === 3 && !isNaN(a[0]) && !isNaN(a[1]); });
    return out.length ? out : null;
  }
  dayMix(pts, tense) {
    var self = this, sum = null;
    pts.forEach(function (pt) {
      var m = self.moodMix(pt[0], pt[1], pt[2]);
      if (!sum) sum = m.map(function (o) { return o.w; });
      else m.forEach(function (o, i) { sum[i] += o.w; });
    });
    var out = this.moodMix(pts[pts.length - 1][0], pts[pts.length - 1][1], tense), s2 = 0;
    // Moods that only brushed the day are left out, so the day's colours stay clear, not grey.
    out.forEach(function (o, i) { o.w = Math.max(0, sum[i] / pts.length - 0.08); s2 += o.w; });
    out.forEach(function (o) { o.w = o.w / s2; });
    return out;
  }
  // For small dots: the two strongest moods' own colours side by side, not mixed into one.
  paintMix(mix) {
    mix = mix.slice().sort(function (x, y) { return y.w - x.w; });
    var rgb = function (c) { return 'rgb(' + c.join(',') + ')'; };
    if (mix[1].w < 0.2) return rgb(mix[0].rgb);
    var a = mix[0], b = mix[1];
    if (b.lab[0] > a.lab[0]) { var t = a; a = b; b = t; }
    return 'linear-gradient(135deg, ' + rgb(a.rgb) + ' 28%, ' + rgb(b.rgb) + ' 72%)';
  }
  paint(p, e, tense) { return this.paintMix(this.moodMix(p, e, tense)); }
  tone(p, e) { return 'rgb(' + this.mix(this.colorFor(p, e), [255, 255, 255], 0.62).map(Math.round).join(',') + ')'; }
  hex(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
  // Names where the light is, not a feeling: low energy near the middle is 'Low on energy', not 'sad'.
  stateFor(p, e, tense) {
    if (e >= 65) {
      if (p >= 60) return 'Good, full of energy';
      if (p >= 40) return tense ? 'On edge' : 'Lots of energy';
      return tense ? 'Wound up' : 'Worked up';
    }
    if (e >= 35) {
      if (p >= 60) return 'Good';
      if (p >= 40) return tense ? 'A bit on edge' : 'In between';
      return tense ? 'Stressed' : 'Not great';
    }
    if (p >= 60) return 'Calm and good';
    if (p >= 30) return tense ? 'Tired and tense' : 'Low on energy';
    return tense ? 'Tense and drained' : 'Low and drained';
  }
  // The eight words nearest the light, closest first.
  nearWords(c) {
    return this.content().words.map(function (w) {
      var d = Math.sqrt((c.p - w[1]) * (c.p - w[1]) + (c.e - w[2]) * (c.e - w[2]));
      if (w[3] === 1 && !c.tense) d += 14;
      if (w[3] === -1 && c.tense) d += 14;
      return [w[0], d];
    }).sort(function (a, b) { return a[1] - b[1]; }).slice(0, 8).map(function (x) { return x[0]; });
  }
  family(x) {
    var w = (x.word || '').toLowerCase(), cs = x.causes || [];
    if (cs.indexOf('Waiting for news') >= 0) return 'Waiting for news';
    if (/angry|frustrat|irritat|resent|worked up/.test(w)) return 'Angry';
    if (/lonely/.test(w)) return 'Lonely';
    // Feeling low while alone: the ideas for loneliness fit better than the ones for sadness.
    if (cs.indexOf('Being alone') >= 0 && /^(sad|disappointed|numb|not great)$/.test(w)) return 'Lonely';
    if (cs.indexOf('Overthinking') >= 0 && x.p < 50) return 'Overthinking';
    if (/anx|worr|nervous|scared|on edge/.test(w)) return 'Worried';
    if (/stress|overwhelm|wound up/.test(w)) return 'Overwhelmed';
    if (/sad|drain|disappoint|numb|tired|hopeless|low|not great|bored/.test(w)) return 'Low';
    if (x.tense) return 'Overwhelmed';
    return x.e >= 65 ? 'Angry' : 'Low';
  }
  // The guide: at full strength, calm the body first; never lead with 'let it be there' right after naming.
  ideasFor(fam, strength, word) {
    var C = this.content(), list = C.families[fam].helps.slice();
    // Tiredness isn't sadness: skip 'Let the sadness be there' for tired, drained or bored.
    if (/tired|drain|bored|low on energy/i.test(word || '')) list = list.filter(function (x) { return !/sadness/.test(x.title); });
    if (strength === 'Very') {
      if (['Overwhelmed', 'Worried', 'Angry', 'Overthinking'].indexOf(fam) >= 0 && !list.some(function (x) { return x.kind === 'breath'; })) list.unshift(C.breatheIdea);
      var rank = function (x) { return x.kind === 'breath' ? 0 : x.kind === 'body' ? 1 : 2; };
      list = list.map(function (x, i) { return [x, i]; }).sort(function (a, b) { return rank(a[0]) - rank(b[0]) || a[1] - b[1]; }).map(function (a) { return a[0]; });
    }
    return list;
  }
  currentIdea() {
    var s = this.state;
    if (s.breathOnly) return this.content().breatheIdea;
    var list = this.offerList();
    return list[s.ideaIdx % list.length];
  }
  // The ideas for how you feel now, in order. Research ideas come by default. Once something has happened
  // twice, your own history goes first: an idea that helped you with this kind of feeling, then one from
  // what tends to come with your good check-ins. Ideas that didn't help twice move to the back.
  // Only counts of your own answers, no AI.
  offerList() {
    var s = this.state, L = s.last || {}, fam = s.fam, C = this.content(), self = this;
    var research = this.ideasFor(fam, L.strength || '', L.word || '');
    var hist = this.history(), tally = {};
    hist.forEach(function (x) {
      if (!x.tried || !x.result || self.family(x) !== fam) return;
      var t = tally[x.tried] || (tally[x.tried] = { used: 0, helped: 0 });
      t.used++;
      if (x.result === 'Better') t.helped++;
    });
    var mark = function (idea, mine, kind) { return Object.assign({}, idea, { mine: mine, mineKind: kind }); };
    var helped = Object.keys(tally).filter(function (t) { return tally[t].helped >= 2 && tally[t].helped * 2 > tally[t].used && self.findIdea(t); })
      .sort(function (a, b) { return tally[b].helped - tally[a].helped || tally[a].used - tally[b].used; }).slice(0, 2)
      .map(function (t) { return mark(self.findIdea(t), 'Helped you ' + tally[t].helped + ' of ' + tally[t].used + ' times when you ' + self.famPhrase(fam) + '.', 'helped'); });
    var lk = this.links(hist), cur = L.causes || [];
    var lift = lk.lifts.filter(function (x) { return cur.indexOf(x.c) < 0 && self.linkFor(x.c); })[0];
    var linked = lift ? [mark(this.linkFor(lift.c), lift.c + ' came up in ' + lift.n + ' of your ' + lk.good + ' good check-ins.', 'link')] : [];
    var own = ((s.mine && s.mine.ideas) || []).map(function (t) { return self.ownIdea(t); });
    var notHelping = function (i) { var t = tally[i.title]; return !!t && t.used >= 2 && t.helped === 0; };
    var out = [], seen = {};
    var add = function (i) { if (!seen[i.title]) { seen[i.title] = true; out.push(i); } };
    // At full strength, calming the body still comes first (and says so if it helped you before).
    if (L.strength === 'Very' && research[0] && research[0].kind === 'breath') add(helped.filter(function (h) { return h.title === research[0].title; })[0] || research[0]);
    helped.forEach(add);
    linked.forEach(add);
    own.filter(function (i) { return !notHelping(i); }).forEach(add);
    research.filter(function (i) { return !notHelping(i); }).forEach(add);
    research.concat(own).filter(notHelping).forEach(add);
    return out;
  }
  // What a check-in can be about, most-picked first for most people. On screen, the ones you pick most
  // come first and the rest wait behind More; your own come after them.
  causeList() {
    return ['Work or study', 'Sleep', 'Friends', 'Family', 'Partner', 'Body or health', 'Money', 'Overthinking', 'Being active',
      'Being alone', 'Food or drink', 'Outdoors or weather', 'Phone or social media', 'Home', 'Caring for someone', 'Hobbies or fun',
      'How I see myself', 'Waiting for news'];
  }
  // A suggestion for a cause that keeps coming with good check-ins. Your own causes get a simple one.
  linkFor(c) {
    var C = this.content();
    if (C.links[c]) return C.links[c];
    if (c === 'Something else' || this.causeList().indexOf(c) >= 0) return null;
    return { title: 'Make time for ' + c.charAt(0).toLowerCase() + c.slice(1), time: '15 min', kind: 'action', caution: '',
      steps: ['Find a small slot for it today or tomorrow.', 'Plan a short, easy version.', 'Notice how you feel afterwards.'],
      why: C.linkWhy, evidence: 'Strong', source: 'Cuijpers 2007; Ekers 2014' };
  }
  // An idea you added yourself. It is offered with the others and learns from how it went, the same way.
  ownIdea(title) {
    return { title: title, time: '', kind: 'own', own: true, caution: '',
      steps: ['Do it your way, for as long as feels right.', 'Then come back and say how it went.'],
      why: 'You added this. Each time you try it and say how it went, the app learns when it helps you, and moves it up when it does.',
      evidence: 'Your own', source: '' };
  }
  cleanLabel(t, max) {
    t = String(t || '').replace(/\s+/g, ' ').trim().slice(0, max);
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
  }
  findIdea(title) {
    var C = this.content(), self = this, all = [C.breatheIdea];
    ((this.state.mine && this.state.mine.ideas) || []).forEach(function (t) { all.push(self.ownIdea(t)); });
    Object.keys(C.families).forEach(function (f) { all = all.concat(C.families[f].helps); });
    Object.keys(C.links).forEach(function (k) { all.push(C.links[k]); });
    var lt = /^Make time for (.+)$/.exec(title || '');
    if (lt) all.push(this.linkFor(lt[1].charAt(0).toUpperCase() + lt[1].slice(1)) || C.breatheIdea);
    return all.filter(function (i) { return i.title === title; })[0] || null;
  }
  famPhrase(fam) {
    return { 'Waiting for news': 'were waiting for news', 'Overthinking': 'were overthinking' }[fam] || 'felt ' + fam.toLowerCase();
  }
  // What tends to come with good check-ins (pleasant) and with harder ones (unpleasant), from the causes picked.
  // A cause counts once it has come up twice, and more often on one side than the other.
  links(hist) {
    var good = 0, hard = 0, g = {}, h = {};
    hist.forEach(function (x) {
      var cs = (x.causes || []).filter(function (c) { return c !== 'Something else'; });
      if (x.p >= 60) { good++; cs.forEach(function (c) { g[c] = (g[c] || 0) + 1; }); }
      else if (x.p < 40) { hard++; cs.forEach(function (c) { h[c] = (h[c] || 0) + 1; }); }
    });
    var pick = function (a, b) {
      return Object.keys(a).filter(function (c) { return a[c] >= 2 && a[c] > (b[c] || 0); })
        .sort(function (x, y) { return a[y] - a[x]; }).map(function (c) { return { c: c, n: a[c] }; });
    };
    return { good: good, hard: hard, lifts: pick(g, h), weighs: pick(h, g) };
  }
  // Check-ins from the last four weeks, each with how many days ago it was. The play test makes them
  // from its sample month; the phone app reads the diary instead.
  history() {
    var s = this.state, today = new Date().getDate(), out = [];
    if (!s.wiped) {
      for (var n = Math.max(1, today - 27); n < today - 1; n++) {
        var v = this.dayValue(n);
        if (!v) continue;
        var w = this.stateFor(v.p, v.e, v.tense), walk = v.p < 40;
        out.push({ ago: today - n, p: v.p, e: v.e, tense: v.tense, word: w, causes: v.causes, tried: walk ? 'A ten-minute walk' : '', result: walk ? 'Better' : '' });
      }
    }
    Object.keys(s.days).forEach(function (d) { out.push(Object.assign({ ago: today - d }, s.days[d])); });
    return out.concat(s.checkins.map(function (x) { return Object.assign({ ago: 0 }, x); }));
  }
  partOf(pr) {
    var t = pr && pr.time;
    if (t && t !== 'Auto') return t.toLowerCase();
    var h = new Date().getHours();
    return h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'day' : h >= 17 && h < 21 ? 'evening' : 'night';
  }
  part() { return this.partOf(this.props); }
  nowLabel() {
    var d = new Date(), pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  // Only yesterday can be added or changed, from Looking back.
  editYesterday() {
    var s = this.state, y = new Date().getDate() - 1;
    if (y < 1) return;
    // Yesterday in the sample has no check-in, so this usually starts from a blank light.
    var v = s.days[y] || null;
    var causes = {};
    if (v) (v.causes || []).forEach(function (k) { causes[k] = true; });
    this.setState({ editDay: y, cur: v ? Object.assign(this.blank(), { p: v.p, e: v.e, tense: !!v.tense, moved: true, word: v.picked ? v.word : '', strength: v.strength || '', causes: causes }) : this.blank() });
    this.go('feel', 'fwd');
  }
  // Settings: reminder rows (switch + time), the app lock, and a count of what the diary holds.
  settingsVals(nWords, nToday, dayOf, today) {
    var self = this, S = this.state.set;
    var put = function (patch) { self.setState({ set: Object.assign({}, self.state.set, patch) }); };
    var sw = function (on) { return { on: on ? 'true' : 'false', track: on ? '#7FD6B4' : 'rgba(255,255,255,0.22)', knob: on ? '27px' : '5px' }; };
    var NAMES = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };
    var rems = ['morning', 'afternoon', 'evening'].map(function (k) {
      var r = S.rems[k];
      return Object.assign(sw(r[0]), {
        label: NAMES[k], t: r[1], aria: NAMES[k] + ' reminder', timeAria: NAMES[k] + ' reminder time',
        timeColor: r[0] ? '#F4F2FA' : '#BDBAD3',
        toggle: function () { var rr = Object.assign({}, self.state.set.rems); rr[k] = [!rr[k][0], rr[k][1]]; put({ rems: rr }); },
        setTime: function (ev) { var rr = Object.assign({}, self.state.set.rems); rr[k] = [rr[k][0], ev.target.value || rr[k][1]]; put({ rems: rr }); }
      });
    });
    var on = ['morning', 'afternoon', 'evening'].filter(function (k) { return S.rems[k][0]; });
    var days = 0;
    for (var d = 1; d < today; d++) if (dayOf(d)) days++;
    if (nToday) days++;
    return {
      rems: rems, nextAt: on.length ? S.rems[on[0]][1] : 'now',
      lock: Object.assign(sw(S.lock), { aria: 'Lock the app with Face ID or passcode', toggle: function () { put({ lock: !self.state.set.lock }); } }),
      lockLine: S.lock ? 'Face ID or your passcode opens it.' : 'Ask for Face ID or a passcode to open it.',
      countLine: (nToday ? nToday + (nToday === 1 ? ' check-in' : ' check-ins') + ' today, ' : 'No check-ins today. ') + days + (days === 1 ? ' day' : ' days') + ' with check-ins this month.',
      askOn: !!S.ask, askOff: !S.ask
    };
  }
  // How a day this month felt. The play test uses its sample month; the phone app reads the diary instead.
  dayFor(n, today, yday, avgToday) {
    var s = this.state;
    return s.days[n] || (n === today ? avgToday : (n === yday || s.wiped) ? null : this.dayValue(n));
  }
  // Sample numbers for 'What seems to help you'; the phone app starts empty.
  helpsBase() { return this.state.wiped ? {} : { 'Slow, gentle breathing': [4, 3], 'A ten-minute walk': [2, 2] }; }
  helpsExtra() { return this.state.wiped ? [] : [{ title: 'Scrolling to escape', count: 'Same or worse 5 of 6 times', pct: '17%', color: 'rgba(189,186,211,0.7)' }]; }
  patternMin() { return 10; }
  patternWait(logged) { return 'Patterns show up here after about two weeks of check-ins.'; }
  goodSummary() { return this.state.wiped ? '' : 'You noted feeling good after a walk outside 4 times this month.'; }
  // A sample day from the month: how it felt and what it was about. Some days have no check-in.
  dayValue(n) {
    var M = this.content().month, v = M[(n - 1) % M.length];
    if (!v) return null;
    var low = ['Work or study', 'Sleep', 'Work or study', 'Money', 'Sleep', 'Work or study', 'Partner'];
    var good = ['Friends', 'Family', 'Friends', 'Body or health', 'Work or study', 'Friends'];
    var mid = ['Work or study', 'Family', 'Sleep', 'Friends'];
    var pool = v[0] < 45 ? low : v[0] >= 65 ? good : mid;
    return { p: v[0], e: v[1], tense: v[0] < 35 && v[1] > 45, causes: [pool[n % pool.length]] };
  }
  save() {
    var s = this.state, c = s.cur;
    var word = c.word || this.stateFor(c.p, c.e, c.tense);
    var causes = Object.keys(c.causes).filter(function (k) { return c.causes[k]; });
    var entry = { t: s.editDay ? 'Yesterday' : this.nowLabel(), p: c.p, e: c.e, tense: c.tense, word: word, picked: !!c.word, strength: c.strength, causes: causes, note: c.note, tried: '', result: '' };
    // Spec rule R0: the word 'hopeless', or worrying words in a note, come before anything else.
    var risky = word === 'Hopeless' || /hopeless|kill myself|end it all|want to disappear|no reason to live|want to die/i.test(c.note || '');
    if (s.editDay) {
      var days = Object.assign({}, s.days);
      days[s.editDay] = entry;
      this.setState({ days: days, last: entry, cur: this.blank() });
    } else {
      this.setState({ checkins: s.checkins.concat([entry]), last: entry, daySel: -1, fam: this.family(entry), ideaIdx: 0, breathOnly: false, after: '', cur: this.blank() });
    }
    this.go(risky ? 'safety' : 'saved', 'fwd');
  }
  chip(on) {
    return on ? { bg: '#F4F2FA', fg: '#1B1D33', border: '#F4F2FA' } : { bg: 'rgba(255,255,255,0.10)', fg: '#F4F2FA', border: 'rgba(255,255,255,0.36)' };
  }
  resultLine(title, result) {
    return title + ({ Better: ' seemed to help.', Same: ' didn\u2019t change much.', Worse: ' didn\u2019t help this time.' }[result] || '.');
  }
  story(list) {
    if (!list.length) return '';
    var low = function (x) { return x.word.toLowerCase(); };
    var res = { Better: 'and it seemed to help', Same: 'but it didn\u2019t change much', Worse: 'but it didn\u2019t help this time' };
    var about = function (x) { return x.causes.length ? ', mostly about ' + x.causes[0].toLowerCase() : ''; };
    var out = ['You started the day ' + low(list[0]) + about(list[0]) + '.'];
    list.slice(1, 4).forEach(function (x) {
      var line = 'At ' + x.t + ' you felt ' + low(x) + about(x) + '.';
      if (x.tried) line += ' You tried ' + x.tried.charAt(0).toLowerCase() + x.tried.slice(1) + (x.result ? ' ' + res[x.result] : '') + '.';
      out.push(line);
    });
    return out.join(' ');
  }

  // ---------- Values for the screens ----------
  renderVals() {
    var self = this, s = this.state, C = this.content();
    var SKY = { morning: '#232845', day: '#24304F', evening: '#2A2140', night: '#121423' };
    var part = this.part();
    var DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var PART = { morning: 'morning', day: 'afternoon', evening: 'evening', night: 'night' };
    var HELLO = { morning: 'Good morning', day: 'Good afternoon', evening: 'Good evening', night: 'Hi, it\u2019s late' };
    var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var now = new Date();
    var list = s.checkins, lastC = list.length ? list[list.length - 1] : null;
    // The whole day in one glow: every check-in today adds its own colours, each counting the same.
    var dayPts = list.map(function (x) { return [x.p, x.e, x.tense ? 1 : 0].join(','); }).join(';');
    var dayTense = list.filter(function (x) { return x.tense; }).length * 2 > list.length;
    var dayP = list.length ? Math.round(list.reduce(function (a, x) { return a + x.p; }, 0) / list.length) : 58;
    var dayE = list.length ? Math.round(list.reduce(function (a, x) { return a + x.e; }, 0) / list.length) : 50;
    var dayWords = [];
    list.forEach(function (x) { var w = (x.word || '').toLowerCase(); if (w && dayWords.indexOf(w) < 0) dayWords.push(w); });
    var andList = function (a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : (a[0] || ''); };
    var clamp = function (v) { return Math.max(0, Math.min(100, Math.round(v))); };
    var rgb = function (c) { return 'rgb(' + c.join(',') + ')'; };
    var is = {};
    ['intro1', 'intro2', 'intro3', 'home', 'feel', 'more', 'safety', 'saved', 'idea', 'doing', 'breathe', 'after', 'day', 'month', 'ideas', 'help', 'settings'].forEach(function (k) { is[k] = s.screen === k; });
    var go = function (to, kind) { return function () { self.go(to, kind); }; };

    var DEMO = [[72, 40, false], [90, 85, false], [50, 50, false], [24, 58, true], [18, 20, false]];
    var dm = DEMO[s.demo % DEMO.length];
    var c = s.cur;
    var L = s.last || lastC || { p: 55, e: 50, tense: false, word: 'Okay', causes: [], t: '', strength: '' };

    // The sky, softly lit by whichever mood is on screen.
    var lit = (is.intro1) ? { p: dm[0], e: dm[1] } : (is.feel || is.more) ? c : (is.home || is.day || is.month || is.ideas) ? (lastC || { p: 58, e: 50 }) : L;
    var sky = SKY[part], skyDark = this.mix(this.hex(sky), [0, 0, 0], 0.28).map(Math.round), lc = this.colorFor(lit.p, lit.e);
    var bg = 'radial-gradient(70% 42% at 50% 36%, rgba(' + lc.join(',') + ',0.13), rgba(' + lc.join(',') + ',0) 70%), linear-gradient(180deg, ' + sky + ' 0%, ' + rgb(skyDark) + ' 100%)';

    // Step 1 pad: a tap glides the light there; a drag follows the finger.
    var placeLight = function (ev, extra) {
      var r = ev.currentTarget.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var x = ((ev.clientX - r.left) / r.width - 0.1) / 0.8;
      var y = ((ev.clientY - r.top) / r.height - 0.1) / 0.8;
      self.setState({ cur: Object.assign({}, self.state.cur, { p: clamp(x * 100), e: clamp((1 - y) * 100), moved: true }, extra) });
    };
    var setCur = function (patch) { self.setState({ cur: Object.assign({}, self.state.cur, patch) }); };

    // Step 2
    var placeName = this.stateFor(c.p, c.e, c.tense);
    var wl = this.nearWords(c);
    if (c.word && wl.indexOf(c.word) < 0) wl.unshift(c.word);
    var single = function (labels, key) {
      return labels.map(function (l) {
        var on = c[key] === l, st = self.chip(on);
        return { label: l, on: on, bg: st.bg, fg: st.fg, border: st.border, pick: function () { var o = {}; o[key] = on ? '' : l; setCur(o); } };
      });
    };
    // What's causing it: the causes you pick most come first; the rest wait behind More. Your own always show.
    var BUILT = this.causeList(), MINE = (s.mine && s.mine.causes) || [], used = {};
    this.history().forEach(function (x) { (x.causes || []).forEach(function (k) { used[k] = (used[k] || 0) + 1; }); });
    var ranked = BUILT.map(function (k, i) { return [k, i]; }).sort(function (a, b) { return (used[b[0]] || 0) - (used[a[0]] || 0) || a[1] - b[1]; }).map(function (a) { return a[0]; });
    var shownBuilt = s.causeMore ? ranked : ranked.filter(function (k, i) { return i < 8 || c.causes[k]; });
    var hiddenN = ranked.length - shownBuilt.length;
    var CAUSES = shownBuilt.concat(MINE).concat(['Something else']);
    var saveCause = function () {
      var st = self.state, t = self.cleanLabel(st.causeDraft, 30);
      if (!t) return;
      var mineNow = (st.mine && st.mine.causes) || [];
      var same = BUILT.concat(mineNow, ['Something else']).filter(function (x) { return x.toLowerCase() === t.toLowerCase(); })[0];
      var o = Object.assign({}, st.cur.causes); o[same || t] = true;
      self.setState({ mine: same ? st.mine : Object.assign({}, st.mine, { causes: mineNow.concat([t]) }), causeAdd: false, causeDraft: '', cur: Object.assign({}, st.cur, { causes: o }) });
    };
    var saveIdea = function () {
      var st = self.state, t = self.cleanLabel(st.ideaDraft, 40);
      if (!t) return;
      var have = self.findIdea(t) || self.findIdea(((st.mine && st.mine.ideas) || []).filter(function (x) { return x.toLowerCase() === t.toLowerCase(); })[0]);
      var title = have ? have.title : t;
      var mineNow = (st.mine && st.mine.ideas) || [];
      self.setState({ mine: have ? st.mine : Object.assign({}, st.mine, { ideas: mineNow.concat([t]) }), ideaAdd: false, ideaDraft: '', why: false }, function () {
        var i = self.offerList().map(function (x) { return x.title; }).indexOf(title);
        if (i >= 0) self.setState({ ideaIdx: i });
      });
    };
    var focusSoon = function (id) { setTimeout(function () { var el = document.getElementById(id); if (el) el.focus(); }, 80); };
    var removeMine = function (kind, t) {
      return function () { var o = {}; o[kind] = (self.state.mine[kind] || []).filter(function (x) { return x !== t; }); self.setState({ mine: Object.assign({}, self.state.mine, o) }); };
    };

    var idea = this.currentIdea();
    // Saved, after a good check-in: how often its cause came with good check-ins this week.
    var goodLine = '';
    if (!s.editDay && s.last && L.p >= 60 && L.causes && L.causes.length) {
      var wkGood = this.history().filter(function (x) { return x.ago <= 6 && x.p >= 60; }), bestN = 1;
      L.causes.forEach(function (c) {
        if (c === 'Something else') return;
        var n = wkGood.filter(function (x) { return (x.causes || []).indexOf(c) >= 0; }).length;
        if (n > bestN) { bestN = n; goodLine = 'That\u2019s ' + n + ' good check-ins about ' + c.toLowerCase() + ' this week.'; }
      });
    }
    // Saved, after a harder check-in: say where the first idea comes from.
    var first = L.p < 40 && !s.editDay && s.last ? this.offerList()[0] : null;
    var offerText = first && first.mineKind === 'helped' ? 'Something that helped you before when you ' + this.famPhrase(s.fam) + '. Or skip it, that\u2019s fine.' :
      first && first.mineKind === 'link' ? 'Something linked to your good days. Or skip it, that\u2019s fine.' :
      'One small thing that might help when you feel ' + L.word.toLowerCase() + '. Or skip it, that\u2019s fine.';
    var waiting = !s.breathOnly && s.fam === 'Waiting for news';

    // Breathe
    var B = C.breath, ph = s.br.phase;
    var brScale = (ph === 'in' || ph === 'hold') ? 1.1 : ph === 'done' ? 1 : 0.86;
    var brDur = ph === 'in' ? B.inS + 's' : ph === 'out' ? B.outS + 's' : ph === 'hold' ? '0.3s' : '1.2s';

    var afterP = s.after === 'Better' ? L.p + 14 : s.after === 'Worse' ? L.p - 8 : L.p;
    var REPLY = { Better: 'Good. If it keeps helping, it\u2019ll come first next time you feel like this.', Same: 'That happens. It still counts that you tried.', Worse: 'Sorry it didn\u2019t help. You could try something else, or talk to someone.' };

    // Your day
    var selIdx = s.daySel < 0 ? list.length - 1 : Math.min(s.daySel, list.length - 1);
    var lights = list.map(function (x, i) {
      var col = self.colorFor(x.p, x.e, x.tense), on = i === selIdx;
      return {
        time: x.t, on: on, aria: x.t + ', ' + x.word, delay: (0.1 + i * 0.05).toFixed(2) + 's',
        color: self.paint(x.p, x.e, x.tense), halo: 'rgba(' + col.join(',') + ',0.5)',
        ring: on ? '2px solid #F4F2FA' : '2px solid transparent',
        bg: on ? 'rgba(255,255,255,0.08)' : 'transparent', timeColor: on ? '#F4F2FA' : '#C9C6DA',
        pick: function () { self.setState({ daySel: i }); }
      };
    });
    var sx = list[selIdx];
    var daySel = sx ? {
      title: sx.t + ' \u00b7 ' + sx.word + (sx.strength ? ' (' + sx.strength.toLowerCase() + ')' : ''),
      about: sx.causes.length ? 'About ' + sx.causes.join(', ').toLowerCase() : 'No cause picked',
      tried: sx.tried && sx.result ? this.resultLine(sx.tried, sx.result) : (sx.note ? 'Note: ' + sx.note : 'Nothing else noted')
    } : { title: '', about: '', tried: '' };

    // Looking back
    var Y = now.getFullYear(), Mo = now.getMonth(), today = now.getDate(), yday = today - 1;
    var lead = (new Date(Y, Mo, 1).getDay() + 6) % 7, dim = new Date(Y, Mo + 1, 0).getDate();
    var avgToday = null;
    if (list.length) {
      var ap = 0, ae = 0;
      list.forEach(function (x) { ap += x.p; ae += x.e; });
      avgToday = { p: Math.round(ap / list.length), e: Math.round(ae / list.length), tense: dayTense };
    }
    // Yesterday has no check-in in the sample (play-test task 6). After 'Delete everything' the past is empty too.
    var dayOf = function (n) { return self.dayFor(n, today, yday, avgToday); };
    var cells = [], total = Math.ceil((lead + dim) / 7) * 7;
    for (var k = 0; k < total; k++) {
      var n = k - lead + 1, past = n >= 1 && n <= today, future = n > today && n <= dim;
      var cell = { n: n, past: past, future: future, blank: !past && !future };
      if (past) {
        var v = dayOf(n), on = s.monthSel === n;
        var col = v ? this.colorFor(v.p, v.e, v.tense) : null;
        var whole = n === today && !s.days[n] && list.length > 1;
        cell.color = col ? (whole ? this.paintMix(this.dayMix(this.pointsOf(dayPts), dayTense)) : this.paint(v.p, v.e, v.tense)) : 'transparent';
        cell.halo = col ? 'rgba(' + col.join(',') + ',0.5)' : 'rgba(0,0,0,0)';
        cell.ring = on ? '2px solid #F4F2FA' : '2px solid transparent';
        cell.bg = on ? 'rgba(255,255,255,0.08)' : 'transparent';
        cell.numColor = on ? '#F4F2FA' : '#C9C6DA'; cell.on = on;
        cell.delay = (k * 0.015).toFixed(3) + 's';
        cell.aria = DOW[new Date(Y, Mo, n).getDay()] + ' ' + n + ' ' + MONTHS[Mo] + ', ' + (v ? (v.word || this.stateFor(v.p, v.e, v.tense)) : 'no check-in');
        cell.pick = (function (d) { return function () { self.setState({ monthSel: d }); }; })(n);
      }
      cells.push(cell);
    }
    var msel = Math.min(Math.max(1, s.monthSel), today), mv = dayOf(msel);
    var selTitle = msel === today ? 'Today' : msel === yday ? 'Yesterday' : DOW[new Date(Y, Mo, msel).getDay()] + ' ' + msel;
    var selDesc = msel === today ? (list.length ? list.map(function (x) { return x.word.toLowerCase(); }).join(', then ') : 'No check-ins yet') :
      s.days[msel] ? s.days[msel].word + (s.days[msel].causes.length ? ', about ' + s.days[msel].causes.join(' and ').toLowerCase() : '') + ' (you added this)' :
      !mv ? (msel === yday ? 'No check-in. You can still add how it felt.' : 'No check-in that day. That\u2019s fine, there\u2019s nothing to catch up on.') :
      this.stateFor(mv.p, mv.e, mv.tense) + (mv.causes && mv.causes.length ? ', mostly about ' + mv.causes[0].toLowerCase() : '');
    // What came up most on harder and on good days, from what each day was about.
    var hard = { n: 0, c: {} }, good = { n: 0, c: {} }, wk = {}, logged = 0;
    for (var dd = 1; dd < today; dd++) {
      var dv = dayOf(dd);
      if (!dv) continue;
      logged++;
      var bk = dv.p < 45 ? hard : dv.p >= 65 ? good : null;
      if (!bk) continue;
      bk.n++;
      (dv.causes || []).forEach(function (k) { bk.c[k] = (bk.c[k] || 0) + 1; });
      if (bk === hard) { var wd = new Date(Y, Mo, dd).getDay(); wk[wd] = (wk[wd] || 0) + 1; }
    }
    var topOf = function (b) {
      return Object.keys(b.c).sort(function (x, y) { return b.c[y] - b.c[x]; }).slice(0, 2).map(function (k) {
        return { title: k, count: b.c[k] + ' of ' + b.n + ' days' };
      });
    };
    // What lifts you and what weighs on you: causes that came with good or harder check-ins, last four weeks.
    var lk = this.links(this.history());
    var linkList = function (arr, total) {
      return arr.slice(0, 3).map(function (x) { return { title: x.c, count: x.n + ' of ' + total + ' times' }; });
    };
    var lifts = linkList(lk.lifts, lk.good), weighs = linkList(lk.weighs, lk.hard);
    var patterns = lifts.length > 0 || weighs.length > 0;
    if (patterns && !lifts.length) lifts = [{ title: 'Nothing yet', count: 'Shows once a cause comes up twice' }];
    if (patterns && !weighs.length) weighs = [{ title: 'Nothing yet', count: 'Shows once a cause comes up twice' }];
    var DOWS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
    var wkTop = Object.keys(wk).sort(function (x, y) { return wk[y] - wk[x]; })[0];
    var hardTop = topOf(hard)[0];
    var wonder = (logged >= this.patternMin() && wkTop != null && wk[wkTop] >= 2) ? DOWS[wkTop] + ' were harder ' + wk[wkTop] + ' times this month' + (hardTop ? ', mostly about ' + hardTop.title.toLowerCase() : '') + '. Is something about ' + DOWS[wkTop] + '?' :
      lk.weighs[0] ? lk.weighs[0].c + ' came up in ' + lk.weighs[0].n + ' of your ' + lk.hard + ' harder check-ins. Worth a thought?' :
      lk.lifts[0] ? lk.lifts[0].c + ' came up in ' + lk.lifts[0].n + ' of your ' + lk.good + ' good check-ins. Worth making room for?' :
      'Links show up here once a cause comes up twice with a good or a harder feeling.';

    var base = this.helpsBase();
    Object.keys(s.results).forEach(function (t) { var r = s.results[t], b = base[t] || [0, 0]; base[t] = [b[0] + r.used, b[1] + r.helped]; });
    var helps = Object.keys(base).map(function (t) {
      var b = base[t];
      return { title: t, count: 'Seemed to help ' + b[1] + ' of ' + b[0] + ' times' + (b[0] < 3 ? '. Too few tries to be sure.' : ''), pct: Math.round(b[1] / Math.max(1, b[0]) * 100) + '%', color: '#FFD98A' };
    });
    helps = helps.concat(this.helpsExtra());

    var fams = Object.keys(C.families).map(function (f) {
      var on = s.mapFam === f, st = self.chip(on);
      return { label: f, on: on, bg: st.bg, fg: st.fg, border: st.border, pick: function () { self.setState({ mapFam: f }); } };
    });

    return {
      bg: bg, anim: s.anim, is: is,
      // first run
      demo: { p: dm[0], e: dm[1], tense: dm[2], name: this.stateFor(dm[0], dm[1], dm[2]), tone: this.tone(dm[0], dm[1]) },
      intro: C.intro,
      skip: function () { self.go('home', 'fade'); },
      toIntro2: go('intro2', 'fwd'), toIntro3: go('intro3', 'fwd'),
      pickCountry: function () { self.toast('In the real app you pick your country here.'); },
      // home
      home: {
        greeting: HELLO[part], dateLine: DOW[now.getDay()] + ' ' + PART[part],
        lastLine: list.length > 1 ? 'Today\u2019s light holds your ' + list.length + ' check-ins' + (dayWords.length === 1 ? ', ' + (list.length === 2 ? 'both ' : 'all ') + dayWords[0] : ': ' + andList(dayWords)) + '.' :
          lastC ? 'You felt ' + lastC.word.toLowerCase() + ' at ' + lastC.t + '.' + (lastC.tried && lastC.result ? ' ' + this.resultLine(lastC.tried, lastC.result) : '') : 'How are you right now?',
        p: dayP, e: dayE, tense: list.length ? dayTense : false, points: dayPts
      },
      toHome: go('home', 'back'),
      goFeel: function () { self.setState({ cur: self.blank(), editDay: 0, causeMore: false, causeAdd: false, causeDraft: '' }); self.go('feel', 'fwd'); },
      goDay: go('day', 'up'),
      goHelp: go('help', 'up'),
      goSettings: function () { self.setState({ set: Object.assign({}, self.state.set, { ask: false }) }); self.go('settings', 'fwd'); },
      set: this.settingsVals(dayWords.length, list.length, dayOf, today),
      exportPdf: function () { self.toast('In the real app this saves your diary as a PDF to Files, ready to read or print.'); },
      exportCsv: function () { self.toast('In the real app this saves every check-in as a spreadsheet (CSV).'); },
      askDelete: function () { self.setState({ set: Object.assign({}, self.state.set, { ask: true }) }); },
      keepDiary: function () { self.setState({ set: Object.assign({}, self.state.set, { ask: false }) }); },
      doDelete: function () {
        self.setState({ checkins: [], last: null, days: {}, results: {}, goods: [], mine: { causes: [], ideas: [] }, wiped: true, daySel: -1, set: Object.assign({}, self.state.set, { ask: false }) });
        self.go('home', 'back');
        self.toast('Everything is deleted. Your diary starts fresh.');
      },
      // step 1
      cur: { p: c.p, e: c.e, tense: c.tense },
      pad: {
        x: (10 + c.p * 0.8) + '%', y: (10 + (100 - c.e) * 0.8) + '%',
        trans: c.drag ? 'none' : 'left .22s cubic-bezier(.2,.8,.2,1), top .22s cubic-bezier(.2,.8,.2,1)',
        scale: c.press ? 1.08 : 1,
        scaleDur: c.press ? '.14s' : '.36s',
        scaleEase: c.press ? 'cubic-bezier(.2,0,0,1)' : 'cubic-bezier(.34,1.56,.64,1)',
        hint: !c.moved,
        name: c.moved ? this.stateFor(c.p, c.e, c.tense) : 'Drag the light, or tap where you are',
        nameSize: c.moved ? '24px' : '17px', nameColor: c.moved ? this.tone(c.p, c.e) : '#C9C6DA',
        label: 'Mood pad. Pleasant ' + c.p + ' of 100, energy ' + c.e + ' of 100. Arrow keys move the light.'
      },
      padDown: function (ev) {
        if (ev.currentTarget.setPointerCapture && ev.pointerId != null) { try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (err) {} }
        placeLight(ev, { press: true, drag: false });
      },
      padMove: function (ev) { if (self.state.cur.press) placeLight(ev, { drag: true }); },
      padUp: function () { if (self.state.cur.press) setCur({ press: false, drag: false }); },
      padKey: function (ev) {
        var d = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[ev.key];
        if (!d) return;
        ev.preventDefault();
        var cc = self.state.cur;
        setCur({ p: clamp(cc.p + d[0]), e: clamp(cc.e + d[1]), moved: true, drag: false });
      },
      calm: Object.assign({ on: !c.tense }, this.chip(!c.tense)),
      tense: Object.assign({ on: c.tense }, this.chip(c.tense)),
      pickCalm: function () { setCur({ tense: false, word: '' }); },
      pickTense: function () { setCur({ tense: true, word: '' }); },
      goMore: go('more', 'fwd'),
      saveNow: function () { self.save(); },
      // step 2
      word: {
        current: c.word || placeName, caption: c.word ? 'Your word' : 'Where you put the light',
        list: wl.map(function (l) { var on = c.word === l, st = self.chip(on); return { label: l, on: on, bg: st.bg, fg: st.fg, border: st.border, pick: function () { setCur({ word: on ? '' : l }); } }; })
      },
      strengths: single(['A little', 'Quite', 'Very'], 'strength'),
      causes: CAUSES.map(function (l) {
        var on = !!c.causes[l], st = self.chip(on);
        return { label: l, on: on, bg: st.bg, fg: st.fg, border: st.border, pick: function () {
          var o = Object.assign({}, self.state.cur.causes); o[l] = !on;
          // 'Something else' opens the note, so you can say what it was.
          if (l === 'Something else' && !on) {
            setCur({ causes: o, noteOpen: true });
            setTimeout(function () {
              var t = document.getElementById('pt-note');
              if (t) t.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
            }, 60);
          } else setCur({ causes: o });
        } };
      }),
      causeAdd: { open: !!s.causeAdd, text: s.causeDraft || '' },
      causeMore: { show: hiddenN > 0 || !!s.causeMore, open: !!s.causeMore, label: s.causeMore ? 'Fewer' : 'More (' + hiddenN + ')' },
      toggleCauseAdd: function () { var on = !self.state.causeAdd; self.setState({ causeAdd: on }); if (on) focusSoon('pt-cause-in'); },
      toggleCauseMore: function () { self.setState({ causeMore: !self.state.causeMore }); },
      setCauseDraft: function (ev) { self.setState({ causeDraft: ev.target.value }); },
      saveCause: saveCause,
      causeKey: function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); saveCause(); } },
      note: { open: c.noteOpen, text: c.note, hint: c.causes['Something else'] ? 'What was it?' : 'Anything you want to remember' },
      toggleNote: function () { setCur({ noteOpen: !self.state.cur.noteOpen }); },
      setNote: function (ev) { setCur({ note: ev.target.value }); },
      backFeel: go('feel', 'back'),
      saveMore: function () { self.save(); },
      // safety
      safety: { question: C.safety, whyOpen: s.safeWhy },
      toggleSafeWhy: function () { self.setState({ safeWhy: !self.state.safeWhy }); },
      safeYes: go('help', 'up'),
      safeNo: go('saved', 'fwd'),
      // saved
      last: {
        p: L.p, e: L.e, tense: L.tense, tone: this.tone(L.p, L.e),
        detail: L.word + (L.causes && L.causes.length ? ', about ' + L.causes.join(' and ').toLowerCase() : ''),
        link: goodLine, hasLink: !!goodLine,
        where: s.editDay ? 'Yesterday shows this in Looking back now.' : part === 'evening' || part === 'night' ? 'It\u2019s in Your day now.' : 'You\u2019ll see it in Your day tonight.'
      },
      offer: { show: L.p < 40 && !s.editDay, text: offerText },
      goIdea: function () { self.setState({ ideaIdx: 0, breathOnly: false, ideaAdd: false, ideaDraft: '' }); self.go('idea', 'fwd'); },
      // idea
      mood: { p: L.p, e: L.e, tense: L.tense },
      idea: {
        forLine: waiting ? 'This is waiting worry. It\u2019s normal. You don\u2019t have to solve it right now.' : s.fam === 'Overthinking' && !s.breathOnly ? 'For overthinking, and feeling ' + L.word.toLowerCase() : 'For feeling ' + L.word.toLowerCase(),
        title: idea.title, meta: idea.own ? 'Your own idea' : idea.time + ' \u00b7 ' + (idea.mineKind === 'link' ? 'From your own check-ins' : 'Evidence: ' + idea.evidence),
        mine: idea.mine || '', hasMine: !!idea.mine,
        evidenceLine: idea.own ? 'From your own experience. Say how it went after you try it, so the app can learn.' : idea.mineKind === 'link' ? 'Your check-ins show a link, not proof. Evidence for the method: ' + idea.evidence + '. ' + idea.source + '.' :
          'Evidence: ' + idea.evidence + '. ' + idea.source + '. Helps somewhat, on average, for many people.',
        steps: idea.steps.map(function (t, i) { return { n: i + 1, text: t }; }),
        why: idea.why, evidence: idea.evidence, source: idea.source,
        caution: idea.caution, hasCaution: !!idea.caution,
        whyOpen: s.why, chevron: s.why ? '180deg' : '0deg'
      },
      toggleWhy: function () { self.setState({ why: !self.state.why }); },
      ideaAdd: { open: !!s.ideaAdd, text: s.ideaDraft || '' },
      toggleIdeaAdd: function () { var on = !self.state.ideaAdd; self.setState({ ideaAdd: on }); if (on) focusSoon('pt-idea-in'); },
      setIdeaDraft: function (ev) { self.setState({ ideaDraft: ev.target.value }); },
      saveIdea: saveIdea,
      ideaKey: function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); saveIdea(); } },
      // settings: your own causes and ideas
      mineList: {
        none: !MINE.length && !((s.mine && s.mine.ideas) || []).length,
        hasCauses: MINE.length > 0, hasIdeas: ((s.mine && s.mine.ideas) || []).length > 0,
        causes: MINE.map(function (t) { return { label: t, aria: 'Remove ' + t, remove: removeMine('causes', t) }; }),
        ideas: ((s.mine && s.mine.ideas) || []).map(function (t) { return { label: t, aria: 'Remove ' + t, remove: removeMine('ideas', t) }; })
      },
      startIdea: function () { self.go(self.currentIdea().kind === 'breath' ? 'breathe' : 'doing', 'fwd'); },
      nextIdea: function () { self.setState({ ideaIdx: self.state.ideaIdx + 1, why: false }); },
      toAfter: function () { self.setState({ after: '' }); self.go('after', 'fwd'); },
      // breathe
      br: {
        scale: brScale, dur: brDur,
        e: clamp(L.e + ((ph === 'in' || ph === 'hold') ? 12 : 0)),
        isReady: ph === 'ready', isIn: ph === 'in', isHold: ph === 'hold', isOut: ph === 'out', isDone: ph === 'done',
        count: ph === 'ready' ? '' : 'Breath ' + s.br.n + ' of ' + B.count,
        hint: ph === 'done' ? 'That was about a minute.' : B.hint,
        btn: ph === 'done' ? 'Continue' : 'I\u2019m done',
        btnBg: ph === 'done' ? '#F4F2FA' : 'transparent', btnFg: ph === 'done' ? '#1B1D33' : '#F4F2FA',
        btnBorder: ph === 'done' ? '0' : '1px solid rgba(255,255,255,0.36)'
      },
      // after
      after: {
        p: clamp(afterP), e: L.e, tense: s.after === 'Better' ? false : L.tense,
        opts: ['Better', 'Same', 'Worse'].map(function (l) {
          var on = s.after === l, st = self.chip(on);
          return { label: l, on: on, bg: st.bg, fg: st.fg, border: st.border, pick: function () { self.setState({ after: l }); } };
        }),
        reply: REPLY[s.after] || '', worse: s.after === 'Worse'
      },
      tryElse: function () { self.setState({ ideaIdx: self.state.ideaIdx + 1, breathOnly: false }); self.go('idea', 'back'); },
      afterDone: function () {
        var st = self.state, it = self.currentIdea();
        if (st.after) {
          var r = Object.assign({}, st.results), o = r[it.title] || { used: 0, helped: 0 };
          r[it.title] = { used: o.used + 1, helped: o.helped + (st.after === 'Better' ? 1 : 0) };
          var cl = st.checkins.slice();
          if (cl.length) cl[cl.length - 1] = Object.assign({}, cl[cl.length - 1], { tried: it.title, result: st.after });
          self.setState({ results: r, checkins: cl });
        }
        self.go('home', 'back');
      },
      // your day
      day: {
        date: DOW[now.getDay()] + ' ' + now.getDate() + ' ' + MONTHS[now.getMonth()],
        has: list.length > 0, none: list.length === 0,
        lights: lights, sel: daySel, story: this.story(list),
        p: dayP, e: dayE, tense: dayTense, points: dayPts,
        colourLine: 'Today in colour: ' + andList(dayWords) + '.'
      },
      good: { draft: s.goodDraft, has: s.goods.length > 0, list: s.goods.map(function (g) { return { text: g }; }), summary: this.goodSummary(), hasSummary: !!this.goodSummary() },
      setGood: function (ev) { self.setState({ goodDraft: ev.target.value }); },
      saveGood: function () {
        var t = (self.state.goodDraft || '').trim();
        if (!t) { self.toast('Type something small first, like \u201cnice coffee\u201d.'); return; }
        self.setState({ goods: self.state.goods.concat([t]), goodDraft: '' });
      },
      dayBack: go('home', 'fade'),
      goMonth: go('month', 'fwd'),
      goIdeas: function () { self.setState({ mapFam: self.state.fam }); self.go('ideas', 'fwd'); },
      goDayBack: go('day', 'back'),
      month: {
        name: MONTHS[Mo], cells: cells, selTitle: selTitle, selDesc: selDesc, helps: helps,
        patterns: patterns, hard: weighs, good: lifts, wonder: wonder, noHelps: helps.length === 0,
        canEdit: yday >= 1 && msel === yday, editLabel: s.days[yday] ? 'Change it again' : 'Add how yesterday felt'
      },
      editYesterday: function () { self.editYesterday(); },
      forDay: { on: !!s.editDay, label: 'Yesterday, ' + DOW[new Date(Y, Mo, Math.max(1, yday)).getDay()], how: s.editDay ? 'how you felt' : 'how you feel' },
      closeFeel: function () { var d = self.state.editDay; self.setState({ editDay: 0 }); self.go(d ? 'month' : 'home', 'back'); },
      savedDone: function () { var d = self.state.editDay; self.setState({ editDay: 0 }); self.go(d ? 'month' : 'home', 'back'); },
      rootH: (Number(this.props.height) || 844) + 'px',
      map: { fams: fams, helps: C.families[s.mapFam].helps, costs: C.families[s.mapFam].costs },
      // help
      closeHelp: function () { self.setState({ editDay: 0 }); var p = self.state.prev; self.go(p && p !== 'help' && p !== 'safety' && p !== 'breathe' ? p : 'home', 'fade'); },
      callLine: function () { self.toast('In the real app this calls [CRISIS LINE NAME].'); },
      textLine: function () { self.toast('In the real app this opens a text to [CRISIS LINE NAME].'); },
      chatLine: function () { self.toast('In the real app this opens the web chat.'); },
      emergency: function () { self.toast('In the real app this calls [NUMBER].'); },
      messageSomeone: function () { self.toast('In the real app this opens a message to someone you picked.'); },
      helpBreathe: function () { self.setState({ breathOnly: true }); self.go('breathe', 'fwd'); },
      toast: { show: !!s.toast, text: s.toast }
    };
  }
}

return Component;
})();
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

(function () {
  try {
    DC.register("Glow", GlowComponent, "\n\n<div style=\"width:{{boxPx}};height:{{boxPx}};display:flex;align-items:center;justify-content:center;background:{{bg}};color:#F4F2FA;font-family:Nunito,system-ui,sans-serif;pointer-events:none\">\n  <svg role=\"img\" aria-label=\"{{label}}\" aria-hidden=\"{{hidden}}\" width=\"{{size}}\" height=\"{{size}}\" viewBox=\"0 0 200 200\" style=\"overflow:visible;display:block\">\n    <defs>\n      <radialGradient id=\"h{{uid}}\">\n        <stop offset=\"0.3\" stop-color=\"{{cB}}\" stop-opacity=\"{{haloA}}\"></stop>\n        <stop offset=\"1\" stop-color=\"{{cB}}\" stop-opacity=\"0\"></stop>\n      </radialGradient>\n      <!-- The glow: a soft sphere filled with wide fields of colour that melt into each other and circle slowly,\n           a family of three colours for each mood nearby, shaded deeper at the edge and lighter at the top left. -->\n      <linearGradient id=\"g{{uid}}\" x1=\"0.15\" y1=\"0.1\" x2=\"0.85\" y2=\"0.95\">\n        <stop offset=\"0\" stop-color=\"{{cA}}\"></stop>\n        <stop offset=\"0.5\" stop-color=\"{{cB}}\"></stop>\n        <stop offset=\"1\" stop-color=\"{{cC}}\"></stop>\n      </linearGradient>\n      <radialGradient id=\"l{{uid}}\" cx=\"0.5\" cy=\"0.5\" r=\"0.5\">\n        <stop offset=\"0\" stop-color=\"{{light}}\" stop-opacity=\"{{lightA}}\"></stop>\n        <stop offset=\"1\" stop-color=\"{{light}}\" stop-opacity=\"0\"></stop>\n      </radialGradient>\n      <radialGradient id=\"k{{uid}}\" cx=\"0.5\" cy=\"0.5\" r=\"0.5\">\n        <stop offset=\"0\" stop-color=\"#FFFFFF\" stop-opacity=\"{{hiA}}\"></stop>\n        <stop offset=\"1\" stop-color=\"#FFFFFF\" stop-opacity=\"0\"></stop>\n      </radialGradient>\n      <clipPath id=\"c{{uid}}\">\n        <path d=\"{{d0}}\">\n          <animate attributeName=\"d\" values=\"{{morphValues}}\" keyTimes=\"{{morphTimes}}\" keySplines=\"{{morphSplines}}\" calcMode=\"spline\" dur=\"{{morphDur}}\" repeatCount=\"indefinite\"></animate>\n        </path>\n      </clipPath>\n      <filter id=\"b{{uid}}\" x=\"-80%\" y=\"-80%\" width=\"260%\" height=\"260%\"><feGaussianBlur stdDeviation=\"{{haloBlur}}\"></feGaussianBlur></filter>\n      <filter id=\"m{{uid}}\" filterUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" width=\"200\" height=\"200\"><feGaussianBlur stdDeviation=\"15\"></feGaussianBlur></filter>\n      <radialGradient id=\"v{{uid}}\" cx=\"0.44\" cy=\"0.4\" r=\"0.64\">\n        <stop offset=\"0.62\" stop-color=\"#120E2A\" stop-opacity=\"0\"></stop>\n        <stop offset=\"1\" stop-color=\"#120E2A\" stop-opacity=\"{{rimA}}\"></stop>\n      </radialGradient>\n    </defs>\n    <g>\n      <animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{floatValues}}\" dur=\"{{floatDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform>\n      <circle cx=\"100\" cy=\"100\" r=\"99\" fill=\"url(#h{{uid}})\">\n        <animate attributeName=\"opacity\" values=\"{{haloValues}}\" dur=\"9s\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animate>\n      </circle>\n      <g transform=\"translate(100 100)\">\n        <g>\n          <animateTransform attributeName=\"transform\" type=\"scale\" values=\"{{scaleValues}}\" keyTimes=\"{{scaleTimes}}\" keySplines=\"{{scaleSplines}}\" calcMode=\"spline\" dur=\"{{scaleDur}}\" repeatCount=\"indefinite\"></animateTransform>\n          <g transform=\"translate(-100 -100)\">\n            <path d=\"{{d0}}\" fill=\"{{cB}}\" opacity=\"{{blurA}}\" filter=\"url(#b{{uid}})\">\n              <animate attributeName=\"d\" values=\"{{morphValues}}\" keyTimes=\"{{morphTimes}}\" keySplines=\"{{morphSplines}}\" calcMode=\"spline\" dur=\"{{morphDur}}\" repeatCount=\"indefinite\"></animate>\n            </path>\n            <path d=\"{{d0}}\" fill=\"url(#g{{uid}})\">\n              <animate attributeName=\"d\" values=\"{{morphValues}}\" keyTimes=\"{{morphTimes}}\" keySplines=\"{{morphSplines}}\" calcMode=\"spline\" dur=\"{{morphDur}}\" repeatCount=\"indefinite\"></animate>\n            </path>\n            <g clip-path=\"url(#c{{uid}})\">\n              <g filter=\"url(#m{{uid}})\">\n                <g>\n                  <animateTransform attributeName=\"transform\" type=\"rotate\" values=\"{{spin}}\" dur=\"{{spinDur}}\" repeatCount=\"indefinite\"></animateTransform>\n                  <circle cx=\"{{p2.cx}}\" cy=\"{{p2.cy}}\" r=\"{{p2.r}}\" fill=\"{{p2.c}}\" opacity=\"{{p2.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p2.mv}}\" dur=\"{{p2.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p1.cx}}\" cy=\"{{p1.cy}}\" r=\"{{p1.r}}\" fill=\"{{p1.c}}\" opacity=\"{{p1.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p1.mv}}\" dur=\"{{p1.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p0.cx}}\" cy=\"{{p0.cy}}\" r=\"{{p0.r}}\" fill=\"{{p0.c}}\" opacity=\"{{p0.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p0.mv}}\" dur=\"{{p0.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p5.cx}}\" cy=\"{{p5.cy}}\" r=\"{{p5.r}}\" fill=\"{{p5.c}}\" opacity=\"{{p5.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p5.mv}}\" dur=\"{{p5.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p4.cx}}\" cy=\"{{p4.cy}}\" r=\"{{p4.r}}\" fill=\"{{p4.c}}\" opacity=\"{{p4.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p4.mv}}\" dur=\"{{p4.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p3.cx}}\" cy=\"{{p3.cy}}\" r=\"{{p3.r}}\" fill=\"{{p3.c}}\" opacity=\"{{p3.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p3.mv}}\" dur=\"{{p3.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p8.cx}}\" cy=\"{{p8.cy}}\" r=\"{{p8.r}}\" fill=\"{{p8.c}}\" opacity=\"{{p8.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p8.mv}}\" dur=\"{{p8.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p7.cx}}\" cy=\"{{p7.cy}}\" r=\"{{p7.r}}\" fill=\"{{p7.c}}\" opacity=\"{{p7.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p7.mv}}\" dur=\"{{p7.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p6.cx}}\" cy=\"{{p6.cy}}\" r=\"{{p6.r}}\" fill=\"{{p6.c}}\" opacity=\"{{p6.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p6.mv}}\" dur=\"{{p6.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p11.cx}}\" cy=\"{{p11.cy}}\" r=\"{{p11.r}}\" fill=\"{{p11.c}}\" opacity=\"{{p11.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p11.mv}}\" dur=\"{{p11.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p10.cx}}\" cy=\"{{p10.cy}}\" r=\"{{p10.r}}\" fill=\"{{p10.c}}\" opacity=\"{{p10.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p10.mv}}\" dur=\"{{p10.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p9.cx}}\" cy=\"{{p9.cy}}\" r=\"{{p9.r}}\" fill=\"{{p9.c}}\" opacity=\"{{p9.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p9.mv}}\" dur=\"{{p9.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p14.cx}}\" cy=\"{{p14.cy}}\" r=\"{{p14.r}}\" fill=\"{{p14.c}}\" opacity=\"{{p14.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p14.mv}}\" dur=\"{{p14.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p13.cx}}\" cy=\"{{p13.cy}}\" r=\"{{p13.r}}\" fill=\"{{p13.c}}\" opacity=\"{{p13.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p13.mv}}\" dur=\"{{p13.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p12.cx}}\" cy=\"{{p12.cy}}\" r=\"{{p12.r}}\" fill=\"{{p12.c}}\" opacity=\"{{p12.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p12.mv}}\" dur=\"{{p12.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p17.cx}}\" cy=\"{{p17.cy}}\" r=\"{{p17.r}}\" fill=\"{{p17.c}}\" opacity=\"{{p17.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p17.mv}}\" dur=\"{{p17.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p16.cx}}\" cy=\"{{p16.cy}}\" r=\"{{p16.r}}\" fill=\"{{p16.c}}\" opacity=\"{{p16.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p16.mv}}\" dur=\"{{p16.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p15.cx}}\" cy=\"{{p15.cy}}\" r=\"{{p15.r}}\" fill=\"{{p15.c}}\" opacity=\"{{p15.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p15.mv}}\" dur=\"{{p15.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p20.cx}}\" cy=\"{{p20.cy}}\" r=\"{{p20.r}}\" fill=\"{{p20.c}}\" opacity=\"{{p20.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p20.mv}}\" dur=\"{{p20.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p19.cx}}\" cy=\"{{p19.cy}}\" r=\"{{p19.r}}\" fill=\"{{p19.c}}\" opacity=\"{{p19.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p19.mv}}\" dur=\"{{p19.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p18.cx}}\" cy=\"{{p18.cy}}\" r=\"{{p18.r}}\" fill=\"{{p18.c}}\" opacity=\"{{p18.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p18.mv}}\" dur=\"{{p18.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p23.cx}}\" cy=\"{{p23.cy}}\" r=\"{{p23.r}}\" fill=\"{{p23.c}}\" opacity=\"{{p23.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p23.mv}}\" dur=\"{{p23.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p22.cx}}\" cy=\"{{p22.cy}}\" r=\"{{p22.r}}\" fill=\"{{p22.c}}\" opacity=\"{{p22.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p22.mv}}\" dur=\"{{p22.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                  <circle cx=\"{{p21.cx}}\" cy=\"{{p21.cy}}\" r=\"{{p21.r}}\" fill=\"{{p21.c}}\" opacity=\"{{p21.o}}\"><animateTransform attributeName=\"transform\" type=\"translate\" values=\"{{p21.mv}}\" dur=\"{{p21.mvDur}}\" repeatCount=\"indefinite\" calcMode=\"spline\" keyTimes=\"0;0.5;1\" keySplines=\"{{sine2}}\"></animateTransform></circle>\n                </g>\n              </g>\n              <circle cx=\"100\" cy=\"100\" r=\"64\" fill=\"url(#v{{uid}})\"></circle>\n              <circle cx=\"86\" cy=\"80\" r=\"44\" fill=\"url(#l{{uid}})\"></circle>\n              <circle cx=\"80\" cy=\"72\" r=\"20\" fill=\"url(#k{{uid}})\"></circle>\n            </g>\n            <path d=\"{{d0}}\" fill=\"none\" stroke=\"{{edge}}\" stroke-opacity=\"0.3\" stroke-width=\"1\">\n              <animate attributeName=\"d\" values=\"{{morphValues}}\" keyTimes=\"{{morphTimes}}\" keySplines=\"{{morphSplines}}\" calcMode=\"spline\" dur=\"{{morphDur}}\" repeatCount=\"indefinite\"></animate>\n            </path>\n          </g>\n        </g>\n      </g>\n    </g>\n  </svg>\n</div>\n");
    DC.register("Mood", MoodApp, "\n\n<div class=\"pt\" style=\"width:100%;height:100%;position:relative;overflow:hidden;background:{{bg}};color:#F4F2FA;font-family:Nunito,system-ui,sans-serif\">\n\n  <!-- First run, 1 of 3 -->\n  <sc-if value=\"{{is.intro1}}\" hint-placeholder-val=\"{{ true }}\">\n    <section class=\"scr\" aria-label=\"Welcome, 1 of 3\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 24px 28px;display:flex;flex-direction:column\">\n      <div style=\"display:flex;justify-content:flex-end;height:44px\">\n        <button class=\"press\" onClick=\"{{skip}}\" style=\"min-height:44px;padding:0 0 0 16px;border:0;background:transparent;color:#C9C6DA;font-size:16px;font-weight:700\">Skip</button>\n      </div>\n      <div style=\"flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px\">\n        <dc-import name=\"Glow\" p=\"{{demo.p}}\" e=\"{{demo.e}}\" tense=\"{{demo.tense}}\" size=\"230\" uid=\"pti\" bg=\"transparent\" hint-size=\"250px,250px\"></dc-import>\n        <p aria-live=\"polite\" style=\"margin:0;min-height:24px;font-size:17px;line-height:24px;font-weight:700;color:{{demo.tone}}\">{{demo.name}}</p>\n      </div>\n      <div class=\"rise\" style=\"display:flex;flex-direction:column;gap:10px;margin-bottom:28px\">\n        <h1 style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">Meet your glow</h1>\n        <p style=\"margin:0;font-size:17px;line-height:25px;color:#C9C6DA\">It shows how you feel: red when you&#39;re angry, blue when you&#39;re low, teal when you&#39;re calm, gold when you&#39;re good. It glows brighter with more energy and ripples when you&#39;re tense.</p>\n      </div>\n      <div aria-hidden=\"true\" style=\"display:flex;justify-content:center;gap:8px;margin-bottom:16px\"><span style=\"width:22px;height:6px;border-radius:3px;background:#F4F2FA\"></span><span style=\"width:6px;height:6px;border-radius:3px;background:rgba(255,255,255,0.3)\"></span><span style=\"width:6px;height:6px;border-radius:3px;background:rgba(255,255,255,0.3)\"></span></div>\n      <button class=\"press\" onClick=\"{{toIntro2}}\" style=\"height:60px;border:0;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800\">Next</button>\n    </section>\n  </sc-if>\n\n  <!-- First run, 2 of 3 -->\n  <sc-if value=\"{{is.intro2}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Welcome, 2 of 3\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 24px 28px;display:flex;flex-direction:column\">\n      <div style=\"display:flex;justify-content:flex-end;height:44px\">\n        <button class=\"press\" onClick=\"{{skip}}\" style=\"min-height:44px;padding:0 0 0 16px;border:0;background:transparent;color:#C9C6DA;font-size:16px;font-weight:700\">Skip</button>\n      </div>\n      <div style=\"flex:1;display:flex;flex-direction:column;justify-content:center;gap:28px\">\n        <div class=\"rise\" style=\"display:flex;flex-direction:column;gap:10px\">\n          <h1 style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">Naming it helps</h1>\n          <p style=\"margin:0;font-size:17px;line-height:25px;color:#C9C6DA\">{{intro.why}}</p>\n        </div>\n        <ol style=\"margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:12px\">\n          <li class=\"rise d1\" style=\"display:flex;align-items:center;gap:14px;padding:16px;border-radius:20px;background:rgba(255,255,255,0.06)\"><span aria-hidden=\"true\" style=\"flex-shrink:0;width:32px;height:32px;border-radius:50%;background:#F4F2FA;color:#1B1D33;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:800\">1</span><span style=\"font-size:17px;line-height:22px;font-weight:700\">Move the light to how you feel</span></li>\n          <li class=\"rise d2\" style=\"display:flex;align-items:center;gap:14px;padding:16px;border-radius:20px;background:rgba(255,255,255,0.06)\"><span aria-hidden=\"true\" style=\"flex-shrink:0;width:32px;height:32px;border-radius:50%;background:#F4F2FA;color:#1B1D33;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:800\">2</span><span style=\"font-size:17px;line-height:22px;font-weight:700\">Pick a word if one fits, and what&#39;s causing it</span></li>\n          <li class=\"rise d3\" style=\"display:flex;align-items:center;gap:14px;padding:16px;border-radius:20px;background:rgba(255,255,255,0.06)\"><span aria-hidden=\"true\" style=\"flex-shrink:0;width:32px;height:32px;border-radius:50%;background:#F4F2FA;color:#1B1D33;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:800\">3</span><span style=\"font-size:17px;line-height:22px;font-weight:700\">Save. That&#39;s it.</span></li>\n        </ol>\n        <p style=\"margin:0;font-size:16px;line-height:24px;color:#C9C6DA\">{{intro.over}}</p>\n      </div>\n      <div aria-hidden=\"true\" style=\"display:flex;justify-content:center;gap:8px;margin:28px 0 16px\"><span style=\"width:6px;height:6px;border-radius:3px;background:rgba(255,255,255,0.3)\"></span><span style=\"width:22px;height:6px;border-radius:3px;background:#F4F2FA\"></span><span style=\"width:6px;height:6px;border-radius:3px;background:rgba(255,255,255,0.3)\"></span></div>\n      <button class=\"press\" onClick=\"{{toIntro3}}\" style=\"height:60px;border:0;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800\">Next</button>\n    </section>\n  </sc-if>\n\n  <!-- First run, 3 of 3 -->\n  <sc-if value=\"{{is.intro3}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Welcome, 3 of 3\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 24px 28px;display:flex;flex-direction:column\">\n      <div style=\"height:44px\"></div>\n      <div style=\"flex:1;display:flex;flex-direction:column;justify-content:center;gap:24px\">\n        <div class=\"rise\" style=\"display:flex;flex-direction:column;gap:10px\">\n          <h1 style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">Yours alone</h1>\n          <p style=\"margin:0;font-size:17px;line-height:25px;color:#C9C6DA\">{{intro.what}}</p>\n        </div>\n        <ul style=\"margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:14px\">\n          <li class=\"rise d1\" style=\"display:flex;align-items:center;gap:14px;font-size:17px;line-height:22px;font-weight:700\"><svg aria-hidden=\"true\" width=\"26\" height=\"26\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#FFD98A\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"5\" y=\"11\" width=\"14\" height=\"9\" rx=\"2.5\"></rect><path d=\"M8 11V8a4 4 0 0 1 8 0v3\"></path></svg>Everything stays on this phone</li>\n          <li class=\"rise d2\" style=\"display:flex;align-items:center;gap:14px;font-size:17px;line-height:22px;font-weight:700\"><svg aria-hidden=\"true\" width=\"26\" height=\"26\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#FFD98A\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"8\" r=\"3.5\"></circle><path d=\"M5 20c1.2-3.6 3.8-5.5 7-5.5s5.8 1.9 7 5.5\"></path><path d=\"M4 4l16 16\"></path></svg>No account</li>\n          <li class=\"rise d3\" style=\"display:flex;align-items:center;gap:14px;font-size:17px;line-height:22px;font-weight:700\"><svg aria-hidden=\"true\" width=\"26\" height=\"26\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#FFD98A\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3\"></path></svg>Export or delete it anytime</li>\n        </ul>\n        <div class=\"rise d3\" style=\"padding:18px 20px;border-radius:20px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:10px\">\n          <p style=\"margin:0;font-size:17px;line-height:22px;font-weight:800\">If it ever gets too much</p>\n          <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">&#39;Need help now?&#39; is always on Home. Add your local helpline in Settings.</p>\n        </div>\n      </div>\n      <div aria-hidden=\"true\" style=\"display:flex;justify-content:center;gap:8px;margin:24px 0 16px\"><span style=\"width:6px;height:6px;border-radius:3px;background:rgba(255,255,255,0.3)\"></span><span style=\"width:6px;height:6px;border-radius:3px;background:rgba(255,255,255,0.3)\"></span><span style=\"width:22px;height:6px;border-radius:3px;background:#F4F2FA\"></span></div>\n      <button class=\"press\" onClick=\"{{skip}}\" style=\"height:60px;border:0;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800\">Start</button>\n    </section>\n  </sc-if>\n\n  <!-- Home -->\n  <sc-if value=\"{{is.home}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Home\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 24px 28px;display:flex;flex-direction:column\">\n      <div style=\"display:flex;align-items:center;justify-content:space-between;gap:12px;height:44px\">\n        <div style=\"display:flex;align-items:center;gap:4px;min-width:0\">\n          <button class=\"press\" aria-label=\"Settings\" onClick=\"{{goSettings}}\" style=\"width:44px;height:44px;margin-left:-10px;padding:0;border:0;border-radius:22px;background:transparent;color:#C9C6DA;display:flex;align-items:center;justify-content:center\"><svg aria-hidden=\"true\" width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 7h10M18 7h2M4 17h4M12 17h8\"></path><circle cx=\"16\" cy=\"7\" r=\"2\"></circle><circle cx=\"10\" cy=\"17\" r=\"2\"></circle></svg></button>\n          <p class=\"pt-date\" style=\"margin:0;font-size:15px;line-height:22px;font-weight:700;color:#C9C6DA;white-space:nowrap\">{{home.dateLine}}</p>\n        </div>\n        <button class=\"press pt-help\" onClick=\"{{goHelp}}\" style=\"flex:none;height:44px;padding:0 16px;border-radius:22px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:15px;font-weight:700;white-space:nowrap\">Need help now?</button>\n      </div>\n      <div style=\"flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px\">\n        <button aria-hidden=\"true\" tabIndex=\"-1\" onClick=\"{{goFeel}}\" style=\"padding:0;border:0;border-radius:50%;background:transparent\">\n          <dc-import name=\"Glow\" p=\"{{home.p}}\" e=\"{{home.e}}\" tense=\"{{home.tense}}\" points=\"{{home.points}}\" size=\"260\" uid=\"pth\" bg=\"transparent\" hint-size=\"280px,280px\"></dc-import>\n        </button>\n        <div class=\"rise\" style=\"display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center\">\n          <h1 style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">{{home.greeting}}</h1>\n          <p style=\"margin:0;max-width:320px;font-size:17px;line-height:25px;color:#C9C6DA\">{{home.lastLine}}</p>\n        </div>\n      </div>\n      <div style=\"display:flex;flex-direction:column;gap:12px\">\n        <button class=\"press\" onClick=\"{{goFeel}}\" style=\"height:60px;border:0;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800\">Check in</button>\n        <button class=\"press\" onClick=\"{{goDay}}\" style=\"display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:52px;border:0;border-radius:20px;background:transparent;color:#C9C6DA\">\n          <span aria-hidden=\"true\" style=\"display:block;width:40px;height:5px;border-radius:3px;background:rgba(255,255,255,0.3)\"></span>\n          <span style=\"display:flex;align-items:center;gap:6px;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M6 15l6-6 6 6\"></path></svg>Your day</span>\n        </button>\n      </div>\n    </section>\n  </sc-if>\n\n  <!-- Check-in, step 1 -->\n  <sc-if value=\"{{is.feel}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Check-in, step 1 of 2\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 24px 28px;display:flex;flex-direction:column\">\n      <div style=\"display:flex;align-items:center;justify-content:space-between;height:44px\">\n        <button class=\"press\" onClick=\"{{closeFeel}}\" style=\"display:flex;align-items:center;gap:6px;min-height:44px;margin-left:-5px;padding:0 12px 0 0;border:0;background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M6 6l12 12M18 6L6 18\"></path></svg>Close</button>\n        <div role=\"img\" aria-label=\"Step 1 of 2\" style=\"display:flex;gap:6px\"><span style=\"width:28px;height:6px;border-radius:3px;background:#F4F2FA\"></span><span style=\"width:28px;height:6px;border-radius:3px;background:rgba(255,255,255,0.25)\"></span></div>\n      </div>\n      <sc-if value=\"{{forDay.on}}\" hint-placeholder-val=\"{{ false }}\">\n        <p style=\"margin:8px 0 0;font-size:15px;line-height:22px;font-weight:800;color:#FFD98A\">{{forDay.label}}</p>\n      </sc-if>\n      <h1 style=\"margin:12px 0 16px;font-size:26px;line-height:32px;font-weight:800\">Move the light to<br>{{forDay.how}}</h1>\n      <button aria-label=\"{{pad.label}}\" onPointerDown=\"{{padDown}}\" onPointerMove=\"{{padMove}}\" onPointerUp=\"{{padUp}}\" onPointerCancel=\"{{padUp}}\" onKeyDown=\"{{padKey}}\" style=\"position:relative;display:block;width:100%;max-width:342px;height:auto;aspect-ratio:342 / 330;padding:0;border-radius:28px;border:1px solid rgba(255,255,255,0.3);background:linear-gradient(90deg, rgba(105,120,245,0.16), rgba(198,188,238,0.06), rgba(255,204,92,0.16)), linear-gradient(0deg, rgba(0,0,0,0.18), rgba(0,0,0,0));color:#BDBAD3;cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none;overflow:hidden\">\n        <span aria-hidden=\"true\" style=\"position:absolute;left:50%;top:16px;bottom:16px;width:1px;background:rgba(255,255,255,0.10)\"></span>\n        <span aria-hidden=\"true\" style=\"position:absolute;top:50%;left:16px;right:16px;height:1px;background:rgba(255,255,255,0.10)\"></span>\n        <span aria-hidden=\"true\" style=\"position:absolute;top:12px;left:0;right:0;text-align:center;font-size:14px;line-height:20px;font-weight:700\">More energy</span>\n        <span aria-hidden=\"true\" style=\"position:absolute;bottom:12px;left:0;right:0;text-align:center;font-size:14px;line-height:20px;font-weight:700\">Less energy</span>\n        <span aria-hidden=\"true\" style=\"position:absolute;left:{{pad.x}};top:{{pad.y}};width:140px;height:140px;margin:-70px 0 0 -70px;transition:{{pad.trans}};pointer-events:none\">\n          <span class=\"squish\" style=\"position:relative;display:block;width:140px;height:140px;transform:scale({{pad.scale}});transition-duration:{{pad.scaleDur}};transition-timing-function:{{pad.scaleEase}}\">\n            <sc-if value=\"{{pad.hint}}\" hint-placeholder-val=\"{{ true }}\">\n              <span class=\"ping\" style=\"position:absolute;left:28px;top:28px;width:84px;height:84px;border-radius:50%;border:2px solid rgba(255,255,255,0.55)\"></span>\n            </sc-if>\n            <dc-import name=\"Glow\" p=\"{{cur.p}}\" e=\"{{cur.e}}\" tense=\"{{cur.tense}}\" size=\"120\" uid=\"ptp\" bg=\"transparent\" hint-size=\"140px,140px\"></dc-import>\n          </span>\n        </span>\n      </button>\n      <div aria-hidden=\"true\" style=\"display:flex;justify-content:space-between;margin-top:8px;padding:0 4px;font-size:14px;line-height:20px;font-weight:700;color:#BDBAD3\"><span>&#8592; Unpleasant</span><span>Pleasant &#8594;</span></div>\n      <p aria-live=\"polite\" style=\"margin:10px 0 10px;min-height:30px;text-align:center;font-size:{{pad.nameSize}};line-height:30px;font-weight:800;color:{{pad.nameColor}};transition:color .3s cubic-bezier(.4,0,.2,1)\">{{pad.name}}</p>\n      <div role=\"radiogroup\" aria-label=\"Inside, do you feel calm or tense?\" style=\"display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:8px\">\n        <button class=\"press\" role=\"radio\" aria-checked=\"{{calm.on}}\" onClick=\"{{pickCalm}}\" style=\"height:52px;border-radius:26px;border:1px solid {{calm.border}};background:{{calm.bg}};color:{{calm.fg}};font-size:17px;font-weight:700\">Calm inside</button>\n        <button class=\"press\" role=\"radio\" aria-checked=\"{{tense.on}}\" onClick=\"{{pickTense}}\" style=\"height:52px;border-radius:26px;border:1px solid {{tense.border}};background:{{tense.bg}};color:{{tense.fg}};font-size:17px;font-weight:700\">Tense inside</button>\n      </div>\n      <div style=\"flex:1\"></div>\n      <div style=\"display:flex;flex-direction:column;gap:4px\">\n        <button class=\"press\" onClick=\"{{goMore}}\" style=\"height:60px;border:0;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800\">Next</button>\n        <button class=\"press\" onClick=\"{{saveNow}}\" style=\"min-height:44px;border:0;background:transparent;color:#C9C6DA;font-size:16px;font-weight:700\">Save now</button>\n      </div>\n    </section>\n  </sc-if>\n\n  <!-- Check-in, step 2 -->\n  <sc-if value=\"{{is.more}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Check-in, step 2 of 2\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 0 28px;display:flex;flex-direction:column\">\n      <div style=\"display:flex;align-items:center;justify-content:space-between;height:44px;padding:0 24px\">\n        <button class=\"press\" onClick=\"{{backFeel}}\" style=\"display:flex;align-items:center;gap:4px;min-height:44px;margin-left:-7px;padding:0 12px 0 0;border:0;background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M15 5l-7 7 7 7\"></path></svg>Back</button>\n        <div role=\"img\" aria-label=\"Step 2 of 2\" style=\"display:flex;gap:6px\"><span style=\"width:28px;height:6px;border-radius:3px;background:#F4F2FA\"></span><span style=\"width:28px;height:6px;border-radius:3px;background:#F4F2FA\"></span></div>\n      </div>\n      <div class=\"fade\" style=\"flex:1;min-height:0;overflow-y:auto;padding:16px 24px 24px;display:flex;flex-direction:column;gap:24px\">\n        <div style=\"display:flex;align-items:center;gap:12px\">\n          <dc-import name=\"Glow\" p=\"{{cur.p}}\" e=\"{{cur.e}}\" tense=\"{{cur.tense}}\" size=\"64\" fuzz=\"false\" uid=\"ptm\" bg=\"transparent\" hint-size=\"84px,84px\"></dc-import>\n          <div style=\"display:flex;flex-direction:column;align-items:flex-start\">\n            <p style=\"margin:0;font-size:14px;line-height:20px;font-weight:700;color:#C9C6DA\">{{word.caption}}</p>\n            <h1 aria-live=\"polite\" style=\"margin:0;font-size:26px;line-height:32px;font-weight:800\">{{word.current}}</h1>\n          </div>\n        </div>\n        <div style=\"display:flex;flex-direction:column;gap:12px\">\n          <div style=\"display:flex;align-items:baseline;justify-content:space-between;gap:12px\">\n            <h2 id=\"pt-word\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">Which word fits?</h2>\n            <span style=\"font-size:15px;line-height:22px;color:#C9C6DA\">If any</span>\n          </div>\n          <div role=\"radiogroup\" aria-labelledby=\"pt-word\" style=\"display:flex;flex-wrap:wrap;gap:8px\">\n            <sc-for list=\"{{word.list}}\" as=\"w\" hint-placeholder-count=\"8\">\n              <button class=\"press\" role=\"radio\" aria-checked=\"{{w.on}}\" onClick=\"{{w.pick}}\" style=\"height:44px;padding:0 16px;border-radius:22px;border:1px solid {{w.border}};background:{{w.bg}};color:{{w.fg}};font-size:16px;font-weight:700\">{{w.label}}</button>\n            </sc-for>\n          </div>\n        </div>\n        <div role=\"group\" aria-labelledby=\"pt-about\" style=\"display:flex;flex-direction:column;gap:12px\">\n          <div style=\"display:flex;align-items:baseline;justify-content:space-between;gap:12px\">\n            <h2 id=\"pt-about\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">What&#39;s causing it?</h2>\n            <span style=\"font-size:15px;line-height:22px;color:#C9C6DA\">If you know</span>\n          </div>\n          <div style=\"display:flex;flex-wrap:wrap;gap:8px\">\n            <sc-for list=\"{{causes}}\" as=\"c\" hint-placeholder-count=\"10\">\n              <button class=\"press\" aria-pressed=\"{{c.on}}\" onClick=\"{{c.pick}}\" style=\"height:44px;padding:0 16px;border-radius:22px;border:1px solid {{c.border}};background:{{c.bg}};color:{{c.fg}};font-size:16px;font-weight:700\">{{c.label}}</button>\n            </sc-for>\n            <button class=\"press\" aria-expanded=\"{{causeAdd.open}}\" onClick=\"{{toggleCauseAdd}}\" style=\"display:flex;align-items:center;gap:6px;height:44px;padding:0 16px 0 12px;border-radius:22px;border:1px dashed rgba(255,255,255,0.45);background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 5v14M5 12h14\"></path></svg>Add your own</button>\n            <sc-if value=\"{{causeMore.show}}\" hint-placeholder-val=\"{{ true }}\">\n              <button class=\"press\" aria-expanded=\"{{causeMore.open}}\" onClick=\"{{toggleCauseMore}}\" style=\"height:44px;padding:0 10px;border:0;background:transparent;color:#C9C6DA;font-size:16px;font-weight:700\">{{causeMore.label}}</button>\n            </sc-if>\n          </div>\n          <sc-if value=\"{{causeAdd.open}}\" hint-placeholder-val=\"{{ false }}\">\n            <div class=\"rise\" style=\"display:flex;gap:8px\">\n              <input id=\"pt-cause-in\" type=\"text\" maxlength=\"30\" aria-label=\"Your own cause\" value=\"{{causeAdd.text}}\" onChange=\"{{setCauseDraft}}\" onKeyDown=\"{{causeKey}}\" placeholder=\"In a word or two\" style=\"flex:1;min-width:0;height:44px;padding:0 16px;border-radius:16px;border:1px solid rgba(255,255,255,0.36);background:rgba(255,255,255,0.10);color:#F4F2FA;font-family:inherit;font-size:16px\">\n              <button class=\"press\" onClick=\"{{saveCause}}\" style=\"height:44px;padding:0 18px;border-radius:22px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:15px;font-weight:700\">Add</button>\n            </div>\n          </sc-if>\n        </div>\n        <div style=\"display:flex;flex-direction:column;gap:12px\">\n          <h2 id=\"pt-strong\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">How strong is it?</h2>\n          <div role=\"radiogroup\" aria-labelledby=\"pt-strong\" style=\"display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:8px\">\n            <sc-for list=\"{{strengths}}\" as=\"o\" hint-placeholder-count=\"3\">\n              <button class=\"press\" role=\"radio\" aria-checked=\"{{o.on}}\" onClick=\"{{o.pick}}\" style=\"height:52px;border-radius:26px;border:1px solid {{o.border}};background:{{o.bg}};color:{{o.fg}};font-size:17px;font-weight:700\">{{o.label}}</button>\n            </sc-for>\n          </div>\n        </div>\n        <div style=\"display:flex;flex-direction:column;gap:10px\">\n          <button aria-expanded=\"{{note.open}}\" onClick=\"{{toggleNote}}\" style=\"align-self:flex-start;display:flex;align-items:center;gap:6px;min-height:44px;padding:0 4px 0 0;border:0;background:transparent;color:#C9C6DA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 5v14M5 12h14\"></path></svg>Add a note</button>\n          <sc-if value=\"{{note.open}}\" hint-placeholder-val=\"{{ false }}\">\n            <label class=\"rise\" style=\"display:flex;flex-direction:column;gap:8px\">\n              <span style=\"font-size:15px;line-height:22px;color:#C9C6DA\">Only you will see this</span>\n              <textarea id=\"pt-note\" rows=\"3\" value=\"{{note.text}}\" onChange=\"{{setNote}}\" placeholder=\"{{note.hint}}\" style=\"width:100%;padding:14px 16px;border-radius:16px;border:1px solid rgba(255,255,255,0.36);background:rgba(255,255,255,0.10);color:#F4F2FA;font-family:inherit;font-size:16px;line-height:24px;resize:none\"></textarea>\n            </label>\n          </sc-if>\n        </div>\n      </div>\n      <div style=\"padding:12px 24px 0\">\n        <button class=\"press\" onClick=\"{{saveMore}}\" style=\"width:100%;height:60px;border:0;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800\">Save</button>\n      </div>\n    </section>\n  </sc-if>\n\n  <!-- Safety question: after the word 'hopeless' or worrying words in a note -->\n  <sc-if value=\"{{is.safety}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"An important question\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 24px 28px;display:flex;flex-direction:column;gap:16px\">\n      <div style=\"height:44px\"></div>\n      <div style=\"display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center\">\n        <dc-import name=\"Glow\" p=\"{{last.p}}\" e=\"{{last.e}}\" tense=\"{{last.tense}}\" size=\"84\" uid=\"pts\" bg=\"transparent\" hint-size=\"104px,104px\"></dc-import>\n        <p style=\"margin:0;font-size:15px;line-height:22px;font-weight:700;color:#C9C6DA\">Saved. Before you go</p>\n        <h1 style=\"margin:0;font-size:26px;line-height:32px;font-weight:800\">Can I ask you<br>something important?</h1>\n      </div>\n      <p id=\"pt-q\" style=\"margin:0;font-size:18px;line-height:26px;text-align:center\">{{safety.question}}</p>\n      <div role=\"group\" aria-labelledby=\"pt-q\" style=\"display:flex;flex-direction:column;gap:12px\">\n        <button class=\"press\" onClick=\"{{safeYes}}\" style=\"height:52px;border-radius:26px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:17px;font-weight:800\">Yes</button>\n        <button class=\"press\" onClick=\"{{safeNo}}\" style=\"height:52px;border-radius:26px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:17px;font-weight:800\">No</button>\n        <button class=\"press\" onClick=\"{{safeYes}}\" style=\"height:52px;border-radius:26px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:17px;font-weight:800\">Not sure</button>\n      </div>\n      <div style=\"display:flex;flex-direction:column;align-items:center;gap:8px\">\n        <button aria-expanded=\"{{safety.whyOpen}}\" onClick=\"{{toggleSafeWhy}}\" style=\"min-height:44px;padding:0 12px;border:0;background:transparent;color:#C9C6DA;font-size:16px;font-weight:700\">Why I ask</button>\n        <sc-if value=\"{{safety.whyOpen}}\" hint-placeholder-val=\"{{ false }}\">\n          <p class=\"rise\" style=\"margin:0;padding:14px 18px;border-radius:20px;background:rgba(255,255,255,0.06);font-size:15px;line-height:22px;text-align:center\">Asking straight out does not put the idea in anyone&#39;s head. It makes it easier to get the right help, fast.</p>\n        </sc-if>\n      </div>\n    </section>\n  </sc-if>\n\n  <!-- Saved -->\n  <sc-if value=\"{{is.saved}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Saved\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 24px 28px;display:flex;flex-direction:column;gap:24px\">\n      <div style=\"flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center\">\n        <div style=\"position:relative\">\n          <span class=\"ring\" aria-hidden=\"true\" style=\"position:absolute;left:50%;top:50%;width:170px;height:170px;margin:-85px 0 0 -85px;border-radius:50%;border:2px solid {{last.tone}}\"></span>\n          <div class=\"saved\"><dc-import name=\"Glow\" p=\"{{last.p}}\" e=\"{{last.e}}\" tense=\"{{last.tense}}\" size=\"200\" uid=\"ptv\" bg=\"transparent\" hint-size=\"220px,220px\"></dc-import></div>\n        </div>\n        <div role=\"status\" class=\"rise dA\" style=\"display:flex;flex-direction:column;align-items:center;gap:6px\">\n          <h1 style=\"margin:0;display:flex;align-items:center;gap:8px;font-size:32px;line-height:40px;font-weight:800\"><svg aria-hidden=\"true\" width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path class=\"draw\" d=\"M5 12.5l4.5 4.5L19 7.5\"></path></svg>Saved</h1>\n          <p style=\"margin:0;font-size:17px;line-height:24px;font-weight:700\">{{last.detail}}</p>\n          <sc-if value=\"{{last.hasLink}}\" hint-placeholder-val=\"{{ false }}\">\n            <p style=\"margin:0;font-size:16px;line-height:22px;font-weight:700;color:#FFD98A\">{{last.link}}</p>\n          </sc-if>\n          <p style=\"margin:0;font-size:16px;line-height:22px;color:#C9C6DA\">{{last.where}}</p>\n        </div>\n      </div>\n      <sc-if value=\"{{offer.show}}\" hint-placeholder-val=\"{{ true }}\">\n        <div class=\"rise dB\" style=\"padding:20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:12px\">\n          <div style=\"display:flex;flex-direction:column;gap:4px\">\n            <h2 style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">Want an idea for this?</h2>\n            <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">{{offer.text}}</p>\n          </div>\n          <button class=\"press\" onClick=\"{{goIdea}}\" style=\"align-self:flex-start;height:44px;padding:0 18px;border-radius:22px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:15px;font-weight:700\">Show me one idea</button>\n        </div>\n      </sc-if>\n      <button class=\"press\" onClick=\"{{savedDone}}\" style=\"height:60px;border:0;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800\">Done</button>\n    </section>\n  </sc-if>\n\n  <!-- One idea -->\n  <sc-if value=\"{{is.idea}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"One idea\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 0 28px;display:flex;flex-direction:column\">\n      <div style=\"display:flex;align-items:center;height:44px;padding:0 24px\">\n        <button class=\"press\" onClick=\"{{toHome}}\" style=\"display:flex;align-items:center;gap:6px;min-height:44px;margin-left:-5px;padding:0 12px 0 0;border:0;background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M6 6l12 12M18 6L6 18\"></path></svg>Close</button>\n      </div>\n      <div class=\"fade\" style=\"flex:1;min-height:0;overflow-y:auto;padding:8px 24px 24px;display:flex;flex-direction:column\">\n        <div style=\"margin:auto 0;display:flex;flex-direction:column;gap:18px\">\n          <div style=\"display:flex;align-items:center;gap:14px\">\n            <dc-import name=\"Glow\" p=\"{{mood.p}}\" e=\"{{mood.e}}\" tense=\"{{mood.tense}}\" size=\"96\" fuzz=\"false\" uid=\"ptd\" bg=\"transparent\" hint-size=\"116px,116px\"></dc-import>\n            <p style=\"margin:0;font-size:15px;line-height:22px;font-weight:700;color:#C9C6DA\">{{idea.forLine}}</p>\n          </div>\n          <div aria-live=\"polite\" style=\"display:flex;flex-direction:column;gap:6px\">\n            <h1 style=\"margin:0;font-size:26px;line-height:32px;font-weight:800\">{{idea.title}}</h1>\n            <p style=\"margin:0;font-size:15px;line-height:22px;font-weight:700;color:#C9C6DA\">{{idea.meta}}</p>\n            <sc-if value=\"{{idea.hasMine}}\" hint-placeholder-val=\"{{ false }}\">\n              <p style=\"margin:4px 0 0;font-size:15px;line-height:22px;font-weight:800;color:#FFD98A\">{{idea.mine}}</p>\n            </sc-if>\n          </div>\n          <ol style=\"margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:12px\">\n            <sc-for list=\"{{idea.steps}}\" as=\"st\" hint-placeholder-count=\"3\">\n              <li style=\"display:flex;gap:12px;align-items:flex-start\"><span aria-hidden=\"true\" style=\"flex-shrink:0;width:28px;height:28px;border-radius:50%;background:rgba(255,255,255,0.12);display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:800\">{{st.n}}</span><span style=\"padding-top:2px;font-size:17px;line-height:24px\">{{st.text}}</span></li>\n            </sc-for>\n          </ol>\n          <div style=\"display:flex;flex-direction:column;gap:8px\">\n            <button aria-expanded=\"{{idea.whyOpen}}\" onClick=\"{{toggleWhy}}\" style=\"align-self:flex-start;display:flex;align-items:center;gap:6px;min-height:44px;padding:0 4px 0 0;border:0;background:transparent;color:#FFD98A;font-size:16px;font-weight:800\">Why this works<svg aria-hidden=\"true\" width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\" style=\"transform:rotate({{idea.chevron}});transition:transform .24s cubic-bezier(.4,0,.2,1)\"><path d=\"M6 9l6 6 6-6\"></path></svg></button>\n            <sc-if value=\"{{idea.whyOpen}}\" hint-placeholder-val=\"{{ false }}\">\n              <div class=\"rise\" style=\"padding:16px 18px;border-radius:20px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:8px\">\n                <p style=\"margin:0;font-size:16px;line-height:24px\">{{idea.why}}</p>\n                <sc-if value=\"{{idea.hasCaution}}\" hint-placeholder-val=\"{{ false }}\"><p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">{{idea.caution}}</p></sc-if>\n                <p style=\"margin:0;font-size:14px;line-height:20px;color:#BDBAD3\">{{idea.evidenceLine}}</p>\n              </div>\n            </sc-if>\n          </div>\n          <div style=\"display:flex;flex-direction:column;gap:8px\">\n            <button aria-expanded=\"{{ideaAdd.open}}\" onClick=\"{{toggleIdeaAdd}}\" style=\"align-self:flex-start;display:flex;align-items:center;gap:6px;min-height:44px;padding:0 4px 0 0;border:0;background:transparent;color:#C9C6DA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 5v14M5 12h14\"></path></svg>Add your own idea</button>\n            <sc-if value=\"{{ideaAdd.open}}\" hint-placeholder-val=\"{{ false }}\">\n              <div class=\"rise\" style=\"display:flex;flex-direction:column;gap:8px\">\n                <span style=\"font-size:15px;line-height:22px;color:#C9C6DA\">Something that helps you. It joins your ideas, and moves up when it helps.</span>\n                <div style=\"display:flex;gap:8px\">\n                  <input id=\"pt-idea-in\" type=\"text\" maxlength=\"40\" aria-label=\"Your own idea\" value=\"{{ideaAdd.text}}\" onChange=\"{{setIdeaDraft}}\" onKeyDown=\"{{ideaKey}}\" placeholder=\"Like: play guitar\" style=\"flex:1;min-width:0;height:44px;padding:0 16px;border-radius:16px;border:1px solid rgba(255,255,255,0.36);background:rgba(255,255,255,0.10);color:#F4F2FA;font-family:inherit;font-size:16px\">\n                  <button class=\"press\" onClick=\"{{saveIdea}}\" style=\"height:44px;padding:0 18px;border-radius:22px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:15px;font-weight:700\">Add</button>\n                </div>\n              </div>\n            </sc-if>\n          </div>\n        </div>\n      </div>\n      <div style=\"display:flex;flex-direction:column;gap:4px;padding:0 24px\">\n        <button class=\"press\" onClick=\"{{startIdea}}\" style=\"height:60px;border:0;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800\">Start</button>\n        <button class=\"press\" onClick=\"{{nextIdea}}\" style=\"min-height:44px;border:0;background:transparent;color:#C9C6DA;font-size:16px;font-weight:700\">Something else</button>\n      </div>\n    </section>\n  </sc-if>\n\n  <!-- Doing an idea (not breathing) -->\n  <sc-if value=\"{{is.doing}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Doing it\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 24px 28px;display:flex;flex-direction:column\">\n      <div style=\"display:flex;align-items:center;height:44px\">\n        <button class=\"press\" onClick=\"{{toHome}}\" style=\"display:flex;align-items:center;gap:6px;min-height:44px;margin-left:-5px;padding:0 12px 0 0;border:0;background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M6 6l12 12M18 6L6 18\"></path></svg>Close</button>\n      </div>\n      <div style=\"flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;text-align:center\">\n        <dc-import name=\"Glow\" p=\"{{mood.p}}\" e=\"{{mood.e}}\" tense=\"false\" size=\"170\" uid=\"ptg\" bg=\"transparent\" hint-size=\"190px,190px\"></dc-import>\n        <div class=\"rise\" style=\"display:flex;flex-direction:column;gap:8px\">\n          <h1 style=\"margin:0;font-size:26px;line-height:32px;font-weight:800\">{{idea.title}}</h1>\n          <p style=\"margin:0;font-size:17px;line-height:24px;color:#C9C6DA\">Take your time. Come back here when you&#39;re done.</p>\n        </div>\n        <ol class=\"rise d3\" style=\"margin:0;padding:16px 20px;list-style:none;border-radius:20px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:8px;text-align:left;width:100%\">\n          <sc-for list=\"{{idea.steps}}\" as=\"st\" hint-placeholder-count=\"3\">\n            <li style=\"display:flex;gap:10px;font-size:16px;line-height:24px\"><span aria-hidden=\"true\" style=\"flex-shrink:0;font-weight:800;color:#FFD98A\">{{st.n}}</span><span>{{st.text}}</span></li>\n          </sc-for>\n        </ol>\n      </div>\n      <button class=\"press\" onClick=\"{{toAfter}}\" style=\"height:60px;border:0;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800\">I did it</button>\n    </section>\n  </sc-if>\n\n  <!-- Breathe: the glow and the words run on one clock -->\n  <sc-if value=\"{{is.breathe}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Breathe\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 24px 28px;display:flex;flex-direction:column\">\n      <div style=\"display:flex;align-items:center;justify-content:space-between;height:44px\">\n        <button class=\"press\" onClick=\"{{toHome}}\" style=\"display:flex;align-items:center;gap:6px;min-height:44px;margin-left:-5px;padding:0 12px 0 0;border:0;background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M6 6l12 12M18 6L6 18\"></path></svg>Close</button>\n        <p style=\"margin:0;font-size:15px;line-height:22px;font-weight:700;color:#C9C6DA\">{{br.count}}</p>\n      </div>\n      <div style=\"flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:28px\">\n        <div class=\"breath\" style=\"transform:scale({{br.scale}});transition-duration:{{br.dur}}\">\n          <dc-import name=\"Glow\" p=\"{{mood.p}}\" e=\"{{br.e}}\" tense=\"false\" mode=\"hold\" size=\"250\" uid=\"ptb\" bg=\"transparent\" hint-size=\"270px,270px\"></dc-import>\n        </div>\n        <div aria-live=\"polite\" style=\"min-height:88px;display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center\">\n          <sc-if value=\"{{br.isReady}}\" hint-placeholder-val=\"{{ true }}\"><p class=\"swap\" style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">Get comfortable</p></sc-if>\n          <sc-if value=\"{{br.isIn}}\" hint-placeholder-val=\"{{ false }}\"><p class=\"swap\" style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">Breathe in</p></sc-if>\n          <sc-if value=\"{{br.isHold}}\" hint-placeholder-val=\"{{ false }}\"><p class=\"swap\" style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">Hold</p></sc-if>\n          <sc-if value=\"{{br.isOut}}\" hint-placeholder-val=\"{{ false }}\"><p class=\"swap\" style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">And out, slowly</p></sc-if>\n          <sc-if value=\"{{br.isDone}}\" hint-placeholder-val=\"{{ false }}\"><p class=\"swap\" style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">Nicely done</p></sc-if>\n          <p style=\"margin:0;font-size:16px;line-height:24px;color:#C9C6DA\">{{br.hint}}</p>\n        </div>\n      </div>\n      <p style=\"margin:0 0 12px;text-align:center;font-size:14px;line-height:20px;color:#BDBAD3\">If this makes it worse, stop and look around you.</p>\n      <button class=\"press\" onClick=\"{{toAfter}}\" style=\"height:60px;border:{{br.btnBorder}};border-radius:30px;background:{{br.btnBg}};color:{{br.btnFg}};font-size:19px;font-weight:800\">{{br.btn}}</button>\n    </section>\n  </sc-if>\n\n  <!-- How is it now? -->\n  <sc-if value=\"{{is.after}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"How is it now?\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 24px 28px;display:flex;flex-direction:column;gap:16px\">\n      <div style=\"height:44px\"></div>\n      <div style=\"flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center\">\n        <dc-import name=\"Glow\" p=\"{{after.p}}\" e=\"{{after.e}}\" tense=\"{{after.tense}}\" size=\"180\" uid=\"pta\" bg=\"transparent\" hint-size=\"200px,200px\"></dc-import>\n        <h1 id=\"pt-now\" style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">How is it now?</h1>\n      </div>\n      <div role=\"radiogroup\" aria-labelledby=\"pt-now\" style=\"display:grid;grid-template-columns:repeat(3, minmax(0, 1fr));gap:8px\">\n        <sc-for list=\"{{after.opts}}\" as=\"o\" hint-placeholder-count=\"3\">\n          <button class=\"press\" role=\"radio\" aria-checked=\"{{o.on}}\" onClick=\"{{o.pick}}\" style=\"height:52px;border-radius:26px;border:1px solid {{o.border}};background:{{o.bg}};color:{{o.fg}};font-size:17px;font-weight:700\">{{o.label}}</button>\n        </sc-for>\n      </div>\n      <p aria-live=\"polite\" style=\"margin:0;min-height:48px;font-size:16px;line-height:24px;text-align:center;color:#C9C6DA\">{{after.reply}}</p>\n      <div style=\"min-height:48px\">\n        <sc-if value=\"{{after.worse}}\" hint-placeholder-val=\"{{ false }}\">\n          <div class=\"rise\" style=\"display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:8px\">\n            <button class=\"press\" onClick=\"{{tryElse}}\" style=\"height:48px;border-radius:24px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:15px;font-weight:700\">Try something else</button>\n            <button class=\"press\" onClick=\"{{goHelp}}\" style=\"height:48px;border-radius:24px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:15px;font-weight:700\">Talk to someone</button>\n          </div>\n        </sc-if>\n      </div>\n      <button class=\"press\" onClick=\"{{afterDone}}\" style=\"height:60px;border:0;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800\">Done</button>\n    </section>\n  </sc-if>\n\n  <!-- Your day -->\n  <sc-if value=\"{{is.day}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Your day\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 0 0;display:flex;flex-direction:column\">\n      <div style=\"position:relative;display:flex;align-items:center;justify-content:flex-end;height:44px;padding:0 24px\">\n        <span aria-hidden=\"true\" style=\"position:absolute;left:50%;top:6px;width:40px;height:5px;margin-left:-20px;border-radius:3px;background:rgba(255,255,255,0.3)\"></span>\n        <button class=\"press\" onClick=\"{{dayBack}}\" style=\"min-height:44px;padding:0 0 0 16px;border:0;background:transparent;color:#F4F2FA;font-size:16px;font-weight:800\">Done</button>\n      </div>\n      <div class=\"fade\" style=\"flex:1;min-height:0;overflow-y:auto;padding:4px 24px 32px;display:flex;flex-direction:column;gap:16px\">\n        <div style=\"display:flex;flex-direction:column;gap:4px;margin-bottom:4px\">\n          <h1 style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">Your day</h1>\n          <p style=\"margin:0;font-size:16px;line-height:22px;color:#C9C6DA\">{{day.date}}</p>\n        </div>\n        <sc-if value=\"{{day.has}}\" hint-placeholder-val=\"{{ true }}\">\n          <section aria-label=\"Today's check-ins\" class=\"rise\" style=\"padding:20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:16px\">\n            <div style=\"display:flex;flex-direction:column;align-items:center;gap:4px\">\n              <dc-import name=\"Glow\" p=\"{{day.p}}\" e=\"{{day.e}}\" tense=\"{{day.tense}}\" points=\"{{day.points}}\" size=\"150\" uid=\"pty\" bg=\"transparent\" hint-size=\"170px,170px\"></dc-import>\n              <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA;text-align:center\">{{day.colourLine}}</p>\n            </div>\n            <div style=\"position:relative;display:flex;justify-content:space-around;gap:4px\">\n              <span aria-hidden=\"true\" style=\"position:absolute;left:10%;right:10%;top:22px;height:2px;border-radius:1px;background:rgba(255,255,255,0.16)\"></span>\n              <sc-for list=\"{{day.lights}}\" as=\"l\" hint-placeholder-count=\"3\">\n                <button class=\"press dot\" aria-pressed=\"{{l.on}}\" aria-label=\"{{l.aria}}\" onClick=\"{{l.pick}}\" style=\"animation-delay:{{l.delay}};position:relative;flex:1;max-width:76px;display:flex;flex-direction:column;align-items:center;gap:8px;min-height:72px;padding:8px 0 4px;border:0;border-radius:16px;background:{{l.bg}};color:#C9C6DA\">\n                  <span style=\"display:block;width:28px;height:28px;border-radius:50%;background:{{l.color}};box-shadow:0 0 14px 3px {{l.halo}}, inset 0 0 0 1px rgba(255,255,255,0.35);outline:{{l.ring}};outline-offset:4px\"></span>\n                  <span style=\"font-size:14px;line-height:20px;font-weight:700;color:{{l.timeColor}}\">{{l.time}}</span>\n                </button>\n              </sc-for>\n            </div>\n            <div aria-live=\"polite\" style=\"padding-top:16px;border-top:1px solid rgba(255,255,255,0.10);display:flex;flex-direction:column;gap:4px\">\n              <p style=\"margin:0;font-size:17px;line-height:22px;font-weight:800\">{{day.sel.title}}</p>\n              <p style=\"margin:0;font-size:16px;line-height:24px;color:#C9C6DA\">{{day.sel.about}}</p>\n              <p style=\"margin:0;font-size:16px;line-height:24px;color:#C9C6DA\">{{day.sel.tried}}</p>\n            </div>\n          </section>\n          <section aria-labelledby=\"pt-story\" class=\"rise d1\" style=\"padding:20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:8px\">\n            <h2 id=\"pt-story\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">How today went</h2>\n            <p style=\"margin:0;font-size:16px;line-height:24px\">{{day.story}}</p>\n            <p style=\"margin:0;font-size:14px;line-height:20px;color:#BDBAD3\">Put together from your check-ins. No AI.</p>\n          </section>\n        </sc-if>\n        <sc-if value=\"{{day.none}}\" hint-placeholder-val=\"{{ false }}\">\n          <section class=\"rise\" style=\"padding:24px 20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;align-items:flex-start;gap:12px\">\n            <h2 style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">No check-ins yet today</h2>\n            <p style=\"margin:0;font-size:16px;line-height:24px;color:#C9C6DA\">Your day fills in as you check in.</p>\n            <button class=\"press\" onClick=\"{{goFeel}}\" style=\"height:44px;padding:0 18px;border-radius:22px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:15px;font-weight:700\">Check in</button>\n          </section>\n        </sc-if>\n        <section aria-labelledby=\"pt-good\" class=\"rise d2\" style=\"padding:20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:12px\">\n          <h2 id=\"pt-good\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\"><label for=\"pt-good-in\">Something good today?</label></h2>\n          <div style=\"display:flex;gap:8px\">\n            <input id=\"pt-good-in\" type=\"text\" value=\"{{good.draft}}\" onChange=\"{{setGood}}\" placeholder=\"Even something small\" style=\"flex:1;min-width:0;height:44px;padding:0 16px;border-radius:16px;border:1px solid rgba(255,255,255,0.36);background:rgba(255,255,255,0.10);color:#F4F2FA;font-family:inherit;font-size:16px\">\n            <button class=\"press\" onClick=\"{{saveGood}}\" style=\"height:44px;padding:0 18px;border-radius:22px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:15px;font-weight:700\">Save</button>\n          </div>\n          <sc-if value=\"{{good.has}}\" hint-placeholder-val=\"{{ false }}\">\n            <ul style=\"margin:0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:8px\">\n              <sc-for list=\"{{good.list}}\" as=\"g\" hint-placeholder-count=\"1\">\n                <li class=\"rise\" style=\"display:flex;align-items:center;min-height:36px;padding:0 14px;border-radius:18px;background:rgba(255,217,138,0.14);font-size:15px;font-weight:700\">{{g.text}}</li>\n              </sc-for>\n            </ul>\n          </sc-if>\n          <sc-if value=\"{{good.hasSummary}}\" hint-placeholder-val=\"{{ true }}\">\n            <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">{{good.summary}}</p>\n          </sc-if>\n        </section>\n        <nav aria-label=\"More\" class=\"rise d3\" style=\"display:flex;flex-direction:column\">\n          <button class=\"press\" onClick=\"{{goMonth}}\" style=\"display:flex;align-items:center;justify-content:space-between;min-height:56px;padding:0;border:0;border-bottom:1px solid rgba(255,255,255,0.10);background:transparent;color:#F4F2FA;font-size:17px;font-weight:700;text-align:left\">Looking back over the month<svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9 5l7 7-7 7\"></path></svg></button>\n          <button class=\"press\" onClick=\"{{goIdeas}}\" style=\"display:flex;align-items:center;justify-content:space-between;min-height:56px;padding:0;border:0;background:transparent;color:#F4F2FA;font-size:17px;font-weight:700;text-align:left\">Ideas for every feeling<svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9 5l7 7-7 7\"></path></svg></button>\n        </nav>\n      </div>\n    </section>\n  </sc-if>\n\n  <!-- Looking back -->\n  <sc-if value=\"{{is.month}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Looking back\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 0 0;display:flex;flex-direction:column\">\n      <div style=\"display:flex;align-items:center;height:44px;padding:0 24px\">\n        <button class=\"press\" onClick=\"{{goDayBack}}\" style=\"display:flex;align-items:center;gap:4px;min-height:44px;margin-left:-7px;padding:0 12px 0 0;border:0;background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M15 5l-7 7 7 7\"></path></svg>Back</button>\n      </div>\n      <div class=\"fade\" style=\"flex:1;min-height:0;overflow-y:auto;padding:4px 24px 32px;display:flex;flex-direction:column;gap:16px\">\n        <div style=\"display:flex;flex-direction:column;gap:4px;margin-bottom:4px\">\n          <h1 style=\"margin:0;font-size:32px;line-height:40px;font-weight:800\">Looking back</h1>\n          <p style=\"margin:0;font-size:16px;line-height:22px;color:#C9C6DA\">{{month.name}}</p>\n        </div>\n        <section aria-label=\"{{month.name}}\" style=\"padding:16px 12px 18px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:10px\">\n          <div aria-hidden=\"true\" style=\"display:grid;grid-template-columns:repeat(7, minmax(0, 1fr));text-align:center;font-size:14px;line-height:20px;font-weight:800;color:#BDBAD3\"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div>\n          <div style=\"display:grid;grid-template-columns:repeat(7, minmax(0, 1fr));row-gap:4px;justify-items:center\">\n            <sc-for list=\"{{month.cells}}\" as=\"c\" hint-placeholder-count=\"35\">\n              <sc-if value=\"{{c.past}}\" hint-placeholder-val=\"{{ true }}\">\n                <button class=\"press dot\" aria-pressed=\"{{c.on}}\" aria-label=\"{{c.aria}}\" onClick=\"{{c.pick}}\" style=\"animation-delay:{{c.delay}};width:44px;height:52px;padding:4px 0 0;border:0;border-radius:14px;background:{{c.bg}};display:flex;flex-direction:column;align-items:center;gap:3px\">\n                  <span style=\"display:block;width:22px;height:22px;border-radius:50%;background:{{c.color}};box-shadow:0 0 8px 1px {{c.halo}}, inset 0 0 0 1px rgba(255,255,255,0.35);outline:{{c.ring}};outline-offset:3px\"></span>\n                  <span style=\"font-size:14px;line-height:18px;font-weight:700;color:{{c.numColor}}\">{{c.n}}</span>\n                </button>\n              </sc-if>\n              <sc-if value=\"{{c.future}}\" hint-placeholder-val=\"{{ false }}\">\n                <div aria-hidden=\"true\" style=\"width:44px;height:52px;padding-top:5px;display:flex;flex-direction:column;align-items:center;gap:3px\">\n                  <span style=\"display:block;width:20px;height:20px;border-radius:50%;border:1px dashed rgba(255,255,255,0.36)\"></span>\n                  <span style=\"font-size:14px;line-height:18px;font-weight:700;color:#BDBAD3\">{{c.n}}</span>\n                </div>\n              </sc-if>\n              <sc-if value=\"{{c.blank}}\" hint-placeholder-val=\"{{ false }}\"><div aria-hidden=\"true\" style=\"width:44px;height:52px\"></div></sc-if>\n            </sc-for>\n          </div>\n          <div aria-live=\"polite\" style=\"margin:4px 8px 0;display:flex;flex-direction:column;align-items:flex-start;gap:10px\">\n            <p style=\"margin:0;font-size:16px;line-height:24px\"><strong style=\"font-weight:800\">{{month.selTitle}}</strong> \u00b7 {{month.selDesc}}</p>\n            <sc-if value=\"{{month.canEdit}}\" hint-placeholder-val=\"{{ false }}\">\n              <button class=\"press\" onClick=\"{{editYesterday}}\" style=\"height:44px;padding:0 18px;border-radius:22px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:15px;font-weight:700\">{{month.editLabel}}</button>\n            </sc-if>\n          </div>\n        </section>\n        <section aria-labelledby=\"pt-helps\" class=\"rise d2\" style=\"padding:20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:16px\">\n          <h2 id=\"pt-helps\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">What seems to help you</h2>\n          <sc-for list=\"{{month.helps}}\" as=\"h\" hint-placeholder-count=\"3\">\n            <div style=\"display:flex;flex-direction:column;gap:6px\">\n              <div style=\"display:flex;justify-content:space-between;gap:12px;font-size:16px;line-height:22px\"><span style=\"font-weight:700\">{{h.title}}</span></div>\n              <span aria-hidden=\"true\" style=\"display:block;height:8px;border-radius:4px;background:rgba(255,255,255,0.10)\"><span class=\"fill\" style=\"display:block;width:{{h.pct}};height:8px;border-radius:4px;background:{{h.color}}\"></span></span>\n              <span style=\"font-size:14px;line-height:20px;color:#C9C6DA\">{{h.count}}</span>\n            </div>\n          </sc-for>\n          <sc-if value=\"{{month.noHelps}}\" hint-placeholder-val=\"{{ false }}\">\n            <p style=\"margin:0;font-size:16px;line-height:24px\">Nothing here yet. After you try an idea and say how it went, it shows up here.</p>\n          </sc-if>\n          <p style=\"margin:0;font-size:14px;line-height:20px;color:#BDBAD3\">From what you said after trying each one. Fewer than 3 tries is too few to be sure.</p>\n        </section>\n        <section aria-labelledby=\"pt-wonder\" class=\"rise d3\" style=\"padding:20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:14px\">\n          <h2 id=\"pt-wonder\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">What lifts you, what weighs on you</h2>\n          <sc-if value=\"{{month.patterns}}\" hint-placeholder-val=\"{{ true }}\">\n            <div style=\"display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:16px\">\n              <div style=\"display:flex;flex-direction:column;gap:8px\">\n                <h3 style=\"margin:0;font-size:15px;line-height:20px;font-weight:800;color:#C9C6DA\">Lifts you</h3>\n                <sc-for list=\"{{month.good}}\" as=\"h\" hint-placeholder-count=\"2\">\n                  <p style=\"margin:0;display:flex;flex-direction:column\"><span style=\"font-size:16px;line-height:22px;font-weight:700\">{{h.title}}</span><span style=\"font-size:14px;line-height:20px;color:#C9C6DA\">{{h.count}}</span></p>\n                </sc-for>\n              </div>\n              <div style=\"display:flex;flex-direction:column;gap:8px\">\n                <h3 style=\"margin:0;font-size:15px;line-height:20px;font-weight:800;color:#C9C6DA\">Weighs on you</h3>\n                <sc-for list=\"{{month.hard}}\" as=\"h\" hint-placeholder-count=\"2\">\n                  <p style=\"margin:0;display:flex;flex-direction:column\"><span style=\"font-size:16px;line-height:22px;font-weight:700\">{{h.title}}</span><span style=\"font-size:14px;line-height:20px;color:#C9C6DA\">{{h.count}}</span></p>\n                </sc-for>\n              </div>\n            </div>\n          </sc-if>\n          <p style=\"margin:0;font-size:16px;line-height:24px\">{{month.wonder}}</p>\n          <p style=\"margin:0;font-size:14px;line-height:20px;color:#BDBAD3\">Hints, not proof, from what you said was causing good and harder check-ins over the last four weeks. After a harder one, the app may suggest more of what lifts you.</p>\n        </section>\n      </div>\n    </section>\n  </sc-if>\n\n  <!-- Ideas for every feeling -->\n  <sc-if value=\"{{is.ideas}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Ideas for every feeling\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 0 0;display:flex;flex-direction:column\">\n      <div style=\"display:flex;align-items:center;height:44px;padding:0 24px\">\n        <button class=\"press\" onClick=\"{{goDayBack}}\" style=\"display:flex;align-items:center;gap:4px;min-height:44px;margin-left:-7px;padding:0 12px 0 0;border:0;background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M15 5l-7 7 7 7\"></path></svg>Back</button>\n      </div>\n      <div class=\"fade\" style=\"flex:1;min-height:0;overflow-y:auto;padding:4px 24px 32px;display:flex;flex-direction:column;gap:16px\">\n        <div style=\"display:flex;flex-direction:column;gap:6px\">\n          <h1 style=\"margin:0;font-size:26px;line-height:32px;font-weight:800\">Ideas for every feeling</h1>\n          <p style=\"margin:0;font-size:16px;line-height:24px;color:#C9C6DA\">The same map for everyone. Pick a feeling to see what might help, and what helps now but costs later.</p>\n        </div>\n        <div role=\"radiogroup\" aria-label=\"Pick a feeling\" style=\"display:flex;flex-wrap:wrap;gap:8px\">\n          <sc-for list=\"{{map.fams}}\" as=\"f\" hint-placeholder-count=\"6\">\n            <button class=\"press\" role=\"radio\" aria-checked=\"{{f.on}}\" onClick=\"{{f.pick}}\" style=\"height:44px;padding:0 16px;border-radius:22px;border:1px solid {{f.border}};background:{{f.bg}};color:{{f.fg}};font-size:16px;font-weight:700\">{{f.label}}</button>\n          </sc-for>\n        </div>\n        <section aria-labelledby=\"pt-th\" style=\"display:flex;flex-direction:column;gap:10px;margin-top:8px\">\n          <h2 id=\"pt-th\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">Might help</h2>\n          <ul style=\"margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px\">\n            <sc-for list=\"{{map.helps}}\" as=\"i\" hint-placeholder-count=\"3\">\n              <li style=\"padding:16px;border-radius:20px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:6px\">\n                <div style=\"display:flex;justify-content:space-between;gap:10px;align-items:baseline\"><h3 style=\"margin:0;font-size:17px;line-height:22px;font-weight:800\">{{i.title}}</h3><span style=\"flex-shrink:0;font-size:14px;line-height:20px;font-weight:700;color:#C9C6DA\">{{i.time}}</span></div>\n                <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">{{i.why}}</p>\n                <p style=\"margin:0;font-size:14px;line-height:20px;font-weight:700;color:#BDBAD3\">Evidence: {{i.evidence}}</p>\n              </li>\n            </sc-for>\n          </ul>\n        </section>\n        <section aria-labelledby=\"pt-cl\" style=\"display:flex;flex-direction:column;gap:10px;margin-top:8px\">\n          <div style=\"display:flex;flex-direction:column;gap:4px\">\n            <h2 id=\"pt-cl\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">Helps now, costs later</h2>\n            <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">Fine now and then. Worth knowing the trade.</p>\n          </div>\n          <ul style=\"margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px\">\n            <sc-for list=\"{{map.costs}}\" as=\"i\" hint-placeholder-count=\"2\">\n              <li style=\"padding:16px;border-radius:20px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.03);display:flex;gap:12px;align-items:flex-start\">\n                <svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#FFD98A\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" style=\"flex-shrink:0;margin-top:2px\"><path d=\"M6 3h12M6 21h12M7 3v3c0 3 5 4 5 6s-5 3-5 6v3M17 3v3c0 3-5 4-5 6s5 3 5 6v3\"></path></svg>\n                <div style=\"display:flex;flex-direction:column;gap:4px;min-width:0\">\n                  <h3 style=\"margin:0;font-size:17px;line-height:22px;font-weight:800\">{{i.title}}</h3>\n                  <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">{{i.why}}</p>\n                </div>\n              </li>\n            </sc-for>\n          </ul>\n        </section>\n        <p style=\"margin:4px 0 0;font-size:14px;line-height:20px;color:#BDBAD3\">General ideas from psychology research, not treatment. If it keeps getting too much, talk to someone.</p>\n      </div>\n    </section>\n  </sc-if>\n\n  <!-- Settings (phone app): reminders through the calendar, privacy, your diary, help lines -->\n  <sc-if value=\"{{is.settings}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Settings\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 0 0;display:flex;flex-direction:column\">\n      <div style=\"display:flex;align-items:center;height:44px;padding:0 24px\">\n        <button class=\"press\" onClick=\"{{toHome}}\" style=\"display:flex;align-items:center;gap:4px;min-height:44px;margin-left:-7px;padding:0 12px 0 0;border:0;background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M15 6l-6 6 6 6\"></path></svg>Home</button>\n      </div>\n      <div class=\"fade\" style=\"flex:1;min-height:0;overflow-y:auto;padding:4px 24px 40px;display:flex;flex-direction:column;gap:16px\">\n        <h1 style=\"margin:0 0 4px;font-size:32px;line-height:40px;font-weight:800\">Settings</h1>\n\n        <section aria-labelledby=\"ap-rem\" class=\"rise\" style=\"padding:20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:12px\">\n          <h2 id=\"ap-rem\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">Reminders</h2>\n          <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">A gentle nudge to check in. Ignore it whenever you like; nothing is lost and nothing counts against you.</p>\n          <div style=\"display:flex;flex-direction:column\">\n            <sc-for list=\"{{app.rems}}\" as=\"r\" hint-placeholder-count=\"3\">\n              <div style=\"display:flex;flex-direction:column;border-top:1px solid rgba(255,255,255,0.08)\">\n                <div style=\"display:flex;align-items:center;gap:10px;min-height:56px\">\n                  <span style=\"flex:1;font-size:17px;line-height:22px;font-weight:700\">{{r.label}}</span>\n                  <input type=\"time\" aria-label=\"{{r.timeAria}}\" value=\"{{r.t}}\" onChange=\"{{r.setTime}}\" style=\"height:40px;padding:0 10px;border-radius:12px;border:1px solid rgba(255,255,255,0.24);background:rgba(255,255,255,0.06);color:{{r.timeColor}};font:inherit;font-size:16px;font-weight:700;color-scheme:dark\">\n                  <button role=\"switch\" aria-checked=\"{{r.on}}\" aria-label=\"{{r.aria}}\" onClick=\"{{r.toggle}}\" style=\"flex:none;position:relative;width:56px;height:44px;padding:0;border:0;background:transparent\"><span aria-hidden=\"true\" style=\"position:absolute;left:2px;top:6px;width:52px;height:32px;border-radius:16px;background:{{r.track}};transition:background .2s\"></span><span aria-hidden=\"true\" style=\"position:absolute;top:9px;left:{{r.knob}};width:26px;height:26px;border-radius:13px;background:#F4F2FA;box-shadow:0 1px 3px rgba(0,0,0,0.3);transition:left .2s cubic-bezier(.2,.8,.2,1)\"></span></button>\n                </div>\n                <sc-if value=\"{{r.show}}\" hint-placeholder-val=\"{{ true }}\">\n                  <a class=\"press\" href=\"{{r.cal}}\" target=\"_blank\" rel=\"noopener\" style=\"align-self:flex-start;display:flex;align-items:center;gap:8px;min-height:44px;margin:-4px 0 10px;padding:0 16px;border-radius:22px;border:1px solid rgba(255,255,255,0.36);color:#F4F2FA;font-size:15px;font-weight:700;text-decoration:none\"><svg aria-hidden=\"true\" width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"4\" y=\"5\" width=\"16\" height=\"15\" rx=\"3\"></rect><path d=\"M8 3v4M16 3v4M4 10h16M12 13v4M10 15h4\"></path></svg>Add to Google Calendar</a>\n                </sc-if>\n              </div>\n            </sc-for>\n          </div>\n          <div style=\"padding:14px 16px;border-radius:18px;background:rgba(255,217,138,0.10);display:flex;flex-direction:column;gap:8px\">\n            <p style=\"margin:0;font-size:15px;line-height:22px\">This version can&#39;t send notifications by itself, so your calendar does it. Add each reminder as a daily event and set its alert to &#39;at time of event&#39;.</p>\n            <button class=\"press\" onClick=\"{{exportIcs}}\" style=\"align-self:flex-start;min-height:44px;padding:0;border:0;background:transparent;color:#FFD98A;font-size:15px;font-weight:800;text-decoration:underline\">Another calendar app? Get a calendar file</button>\n          </div>\n        </section>\n\n        <section aria-labelledby=\"ap-priv\" class=\"rise d1\" style=\"padding:20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:12px\">\n          <h2 id=\"ap-priv\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">Privacy</h2>\n          <p style=\"margin:0;font-size:16px;line-height:24px\">Everything stays on this phone. No account, no cloud, no ads. Nothing leaves the phone unless you export it.</p>\n          <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">Your diary lives in Chrome on this phone. Clearing Chrome&#39;s data for this app deletes it, so export a copy now and then.</p>\n        </section>\n\n        <section aria-labelledby=\"ap-mine\" class=\"rise d2\" style=\"padding:20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:12px\">\n          <h2 id=\"ap-mine\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">Your own causes and ideas</h2>\n          <sc-if value=\"{{mineList.none}}\" hint-placeholder-val=\"{{ true }}\">\n            <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">Nothing yet. Add your own under What&#39;s causing it? in a check-in, or with Add your own idea on an idea.</p>\n          </sc-if>\n          <sc-if value=\"{{mineList.hasCauses}}\" hint-placeholder-val=\"{{ false }}\">\n            <p style=\"margin:0;font-size:15px;line-height:20px;font-weight:800\">Causes</p>\n            <div style=\"display:flex;flex-wrap:wrap;gap:8px\">\n              <sc-for list=\"{{mineList.causes}}\" as=\"m\" hint-placeholder-count=\"2\">\n                <button class=\"press\" aria-label=\"{{m.aria}}\" onClick=\"{{m.remove}}\" style=\"display:flex;align-items:center;gap:6px;height:44px;padding:0 12px 0 16px;border-radius:22px;border:1px solid rgba(255,255,255,0.36);background:rgba(255,255,255,0.10);color:#F4F2FA;font-size:16px;font-weight:700\">{{m.label}}<svg aria-hidden=\"true\" width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M6 6l12 12M18 6L6 18\"></path></svg></button>\n              </sc-for>\n            </div>\n          </sc-if>\n          <sc-if value=\"{{mineList.hasIdeas}}\" hint-placeholder-val=\"{{ false }}\">\n            <p style=\"margin:0;font-size:15px;line-height:20px;font-weight:800\">Ideas</p>\n            <div style=\"display:flex;flex-wrap:wrap;gap:8px\">\n              <sc-for list=\"{{mineList.ideas}}\" as=\"m\" hint-placeholder-count=\"2\">\n                <button class=\"press\" aria-label=\"{{m.aria}}\" onClick=\"{{m.remove}}\" style=\"display:flex;align-items:center;gap:6px;height:44px;padding:0 12px 0 16px;border-radius:22px;border:1px solid rgba(255,255,255,0.36);background:rgba(255,255,255,0.10);color:#F4F2FA;font-size:16px;font-weight:700\">{{m.label}}<svg aria-hidden=\"true\" width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M6 6l12 12M18 6L6 18\"></path></svg></button>\n              </sc-for>\n            </div>\n          </sc-if>\n          <p style=\"margin:0;font-size:14px;line-height:20px;color:#BDBAD3\">Tap one to remove it. Check-ins you already saved keep it.</p>\n        </section>\n        <section aria-labelledby=\"ap-diary\" class=\"rise d2\" style=\"padding:20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:12px\">\n          <h2 id=\"ap-diary\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">Your diary</h2>\n          <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">{{app.countLine}}</p>\n          <p style=\"margin:4px 0 0;font-size:15px;line-height:20px;font-weight:800\">Export a copy</p>\n          <div style=\"display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:10px\">\n            <button class=\"press\" aria-label=\"Export as a spreadsheet\" onClick=\"{{exportCsv}}\" style=\"height:48px;padding:0 18px;border-radius:24px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\">Spreadsheet</button>\n            <button class=\"press\" aria-label=\"Print or save as PDF\" onClick=\"{{exportPdf}}\" style=\"height:48px;padding:0 18px;border-radius:24px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\">PDF</button>\n          </div>\n          <div aria-live=\"polite\" style=\"display:flex;flex-direction:column;gap:12px\">\n          <sc-if value=\"{{set.askOff}}\" hint-placeholder-val=\"{{ true }}\">\n            <button class=\"press\" onClick=\"{{askDelete}}\" style=\"height:48px;padding:0 18px;border-radius:24px;border:1px solid rgba(255,150,150,0.55);background:transparent;color:#FFC2C2;font-size:16px;font-weight:700\">Delete everything</button>\n          </sc-if>\n          <sc-if value=\"{{set.askOn}}\" hint-placeholder-val=\"{{ false }}\">\n            <div role=\"group\" aria-labelledby=\"ap-del\" class=\"rise\" style=\"padding:16px;border-radius:20px;background:rgba(255,120,120,0.10);border:1px solid rgba(255,150,150,0.35);display:flex;flex-direction:column;gap:10px\">\n              <p id=\"ap-del\" style=\"margin:0;font-size:17px;line-height:22px;font-weight:800\">Delete everything?</p>\n              <p style=\"margin:0;font-size:15px;line-height:22px;color:#E4E1F0\">All your check-ins, notes and what helped will be gone from this phone. This can&#39;t be undone. Export first if you want a copy.</p>\n              <button class=\"press\" onClick=\"{{doDelete}}\" style=\"height:52px;border:0;border-radius:26px;background:#FFC2C2;color:#3A0F14;font-size:17px;font-weight:800\">Delete everything</button>\n              <button class=\"press\" onClick=\"{{keepDiary}}\" style=\"height:48px;padding:0 18px;border-radius:24px;border:1px solid rgba(255,255,255,0.36);background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\">Keep my diary</button>\n            </div>\n          </sc-if>\n          </div>\n        </section>\n\n        <section aria-labelledby=\"ap-lines\" class=\"rise d3\" style=\"padding:20px;border-radius:28px;background:rgba(255,255,255,0.06);display:flex;flex-direction:column;gap:14px\">\n          <h2 id=\"ap-lines\" style=\"margin:0;font-size:20px;line-height:26px;font-weight:800\">If it gets too much</h2>\n          <p style=\"margin:0;font-size:15px;line-height:22px;color:#C9C6DA\">These show on &#39;Need help now?&#39;. Find a free helpline for your country, then add it here.</p>\n          <a class=\"press\" href=\"https://findahelpline.com\" target=\"_blank\" rel=\"noopener\" style=\"align-self:flex-start;display:flex;align-items:center;min-height:44px;padding:0 18px;border-radius:22px;border:1px solid rgba(255,255,255,0.36);color:#F4F2FA;font-size:15px;font-weight:700;text-decoration:none\">Find a helpline</a>\n          <div style=\"display:flex;flex-direction:column;gap:6px\">\n            <label for=\"ap-line-name\" style=\"font-size:15px;line-height:20px;font-weight:800\">Your helpline</label>\n            <input id=\"ap-line-name\" type=\"text\" autocomplete=\"off\" placeholder=\"Name\" value=\"{{app.lineName}}\" onChange=\"{{setLineName}}\" style=\"height:44px;padding:0 16px;border-radius:16px;border:1px solid rgba(255,255,255,0.24);background:rgba(255,255,255,0.06);color:#F4F2FA;font:inherit;font-size:16px\">\n            <input type=\"tel\" autocomplete=\"off\" aria-label=\"Helpline number\" placeholder=\"Number\" value=\"{{app.lineNumber}}\" onChange=\"{{setLineNumber}}\" style=\"height:44px;padding:0 16px;border-radius:16px;border:1px solid rgba(255,255,255,0.24);background:rgba(255,255,255,0.06);color:#F4F2FA;font:inherit;font-size:16px\">\n          </div>\n          <div style=\"display:flex;flex-direction:column;gap:6px\">\n            <label for=\"ap-trust-name\" style=\"font-size:15px;line-height:20px;font-weight:800\">Someone you trust</label>\n            <input id=\"ap-trust-name\" type=\"text\" autocomplete=\"off\" placeholder=\"Name\" value=\"{{app.trustName}}\" onChange=\"{{setTrustName}}\" style=\"height:44px;padding:0 16px;border-radius:16px;border:1px solid rgba(255,255,255,0.24);background:rgba(255,255,255,0.06);color:#F4F2FA;font:inherit;font-size:16px\">\n            <input type=\"tel\" autocomplete=\"off\" aria-label=\"Their phone number\" placeholder=\"Phone number\" value=\"{{app.trustPhone}}\" onChange=\"{{setTrustPhone}}\" style=\"height:44px;padding:0 16px;border-radius:16px;border:1px solid rgba(255,255,255,0.24);background:rgba(255,255,255,0.06);color:#F4F2FA;font:inherit;font-size:16px\">\n          </div>\n          <div style=\"display:flex;flex-direction:column;gap:6px\">\n            <label for=\"ap-sos\" style=\"font-size:15px;line-height:20px;font-weight:800\">Emergency number</label>\n            <input id=\"ap-sos\" type=\"tel\" autocomplete=\"off\" value=\"{{app.emergency}}\" onChange=\"{{setEmergency}}\" style=\"height:44px;padding:0 16px;border-radius:16px;border:1px solid rgba(255,255,255,0.24);background:rgba(255,255,255,0.06);color:#F4F2FA;font:inherit;font-size:16px\">\n            <span style=\"font-size:14px;line-height:20px;color:#BDBAD3\">112 works across Europe and on most mobile phones. Change it if your country uses another.</span>\n          </div>\n        </section>\n        <p style=\"margin:4px 0 0;font-size:14px;line-height:20px;color:#BDBAD3;text-align:center\">A private diary. Not therapy or medical advice.</p>\n      </div>\n    </section>\n  </sc-if>\n\n  <!-- Crisis support (phone app): your own helpline and contact from Settings, and the emergency number -->\n  <sc-if value=\"{{is.help}}\" hint-placeholder-val=\"{{ false }}\">\n    <section class=\"scr\" aria-label=\"Help now\" style=\"animation:{{anim}};position:absolute;inset:0;padding:56px 24px 28px;display:flex;flex-direction:column;gap:16px;overflow-y:auto;background:linear-gradient(180deg, #121423, #0D0F1A)\">\n      <div style=\"display:flex;align-items:center;height:44px\">\n        <button class=\"press\" onClick=\"{{closeHelp}}\" style=\"display:flex;align-items:center;gap:6px;min-height:44px;margin-left:-5px;padding:0 12px 0 0;border:0;background:transparent;color:#F4F2FA;font-size:16px;font-weight:700\"><svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M6 6l12 12M18 6L6 18\"></path></svg>Close</button>\n      </div>\n      <div style=\"display:flex;align-items:center;gap:14px\">\n        <dc-import name=\"Glow\" p=\"45\" e=\"40\" tense=\"false\" size=\"80\" uid=\"ptx\" bg=\"transparent\" hint-size=\"100px,100px\"></dc-import>\n        <h1 style=\"margin:0;font-size:26px;line-height:32px;font-weight:800\">You don&#39;t have to get through this alone</h1>\n      </div>\n      <sc-if value=\"{{app.hasLine}}\" hint-placeholder-val=\"{{ false }}\">\n        <div style=\"display:flex;flex-direction:column;gap:12px\">\n          <p style=\"margin:0;font-size:16px;line-height:24px;color:#C9C6DA\">Talk to someone at {{app.lineName}}.</p>\n          <a class=\"press\" href=\"{{app.lineCall}}\" style=\"display:flex;align-items:center;justify-content:center;height:60px;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800;text-decoration:none\">Call {{app.lineName}}</a>\n          <a class=\"press\" href=\"{{app.lineText}}\" style=\"display:flex;align-items:center;justify-content:center;height:52px;border-radius:26px;border:1px solid rgba(255,255,255,0.36);color:#F4F2FA;font-size:17px;font-weight:700;text-decoration:none\">Text instead</a>\n        </div>\n      </sc-if>\n      <sc-if value=\"{{app.noLine}}\" hint-placeholder-val=\"{{ true }}\">\n        <div style=\"display:flex;flex-direction:column;gap:12px\">\n          <p style=\"margin:0;font-size:16px;line-height:24px;color:#C9C6DA\">Free, confidential helplines for your country, listed in one place. You can call, text or chat.</p>\n          <a class=\"press\" href=\"https://findahelpline.com\" target=\"_blank\" rel=\"noopener\" style=\"display:flex;align-items:center;justify-content:center;height:60px;border-radius:30px;background:#F4F2FA;color:#1B1D33;font-size:19px;font-weight:800;text-decoration:none\">Find a helpline now</a>\n        </div>\n      </sc-if>\n      <a class=\"press\" href=\"{{app.sosCall}}\" style=\"display:flex;align-items:center;justify-content:center;height:52px;border-radius:26px;border:1.5px solid #FFD98A;color:#FFD98A;font-size:17px;font-weight:800;text-decoration:none\">Emergency: call {{app.emergency}}</a>\n      <div style=\"display:flex;flex-direction:column;margin-top:4px\">\n        <button class=\"press\" onClick=\"{{helpBreathe}}\" style=\"display:flex;align-items:center;justify-content:space-between;min-height:56px;padding:0;border:0;border-bottom:1px solid rgba(255,255,255,0.10);background:transparent;color:#F4F2FA;font-size:17px;font-weight:700;text-align:left\">Breathe with me<svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9 5l7 7-7 7\"></path></svg></button>\n        <sc-if value=\"{{app.hasTrust}}\" hint-placeholder-val=\"{{ false }}\">\n          <a class=\"press\" href=\"{{app.trustText}}\" style=\"display:flex;align-items:center;justify-content:space-between;min-height:56px;color:#F4F2FA;font-size:17px;font-weight:700;text-decoration:none\">Message {{app.trustName}}<svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9 5l7 7-7 7\"></path></svg></a>\n        </sc-if>\n        <sc-if value=\"{{app.noTrust}}\" hint-placeholder-val=\"{{ true }}\">\n          <button class=\"press\" onClick=\"{{goSettings}}\" style=\"display:flex;align-items:center;justify-content:space-between;min-height:56px;padding:0;border:0;background:transparent;color:#F4F2FA;font-size:17px;font-weight:700;text-align:left\">Add someone you trust<svg aria-hidden=\"true\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9 5l7 7-7 7\"></path></svg></button>\n        </sc-if>\n      </div>\n      <div style=\"flex:1\"></div>\n      <p style=\"margin:0;font-size:14px;line-height:20px;color:#BDBAD3\">{{app.helpFoot}}</p>\n    </section>\n  </sc-if>\n\n  <!-- Toast for things a sketch can't do -->\n  <!-- Always present, so screen readers hear each message. -->\n  <div role=\"status\" aria-live=\"polite\" style=\"position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap\">{{toast.text}}</div>\n  <sc-if value=\"{{toast.show}}\" hint-placeholder-val=\"{{ false }}\">\n    <div aria-hidden=\"true\" class=\"rise\" style=\"position:absolute;left:24px;right:24px;bottom:108px;padding:14px 18px;border-radius:20px;background:#F4F2FA;color:#1B1D33;font-size:15px;line-height:22px;font-weight:700;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,0.35)\">{{toast.text}}</div>\n  </sc-if>\n</div>\n");
    DC.mount(document.getElementById("app"), "Mood", {});
  } catch (e) {
    document.getElementById("app").innerHTML = "<p style=\"color:#F4F2FA;padding:24px;font:16px system-ui\">Something went wrong starting the app: " + String(e && e.message || e).replace(/</g, "&lt;") + "</p>";
    throw e;
  }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});
})();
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
