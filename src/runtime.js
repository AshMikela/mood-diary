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
