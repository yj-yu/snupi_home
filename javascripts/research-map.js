/*
 * Research map on the About Us page.
 *
 * Reads research-map.json (built by Jekyll from _publications and
 * _data/research_map.yml) and draws it on one canvas: area labels, topic words
 * sized by paper count, one dot per paper, and contour lines of how densely the
 * lab has worked around each spot. Picking something gathers its papers.
 */
(function () {
  'use strict';

  var root = document.querySelector('[data-research-map]');
  if (!root || !window.fetch || !window.Path2D) return;

  var $ = function (s) { return root.querySelector(s); };
  var stage = $('.rmap-stage'), canvas = $('.rmap-canvas'), ctx = canvas.getContext('2d');
  var panel = $('.rmap-panel'), tip = $('.rmap-tip'), status = $('.rmap-status');
  var search = $('.rmap-search'), more = $('.rmap-more'), yearsBox = $('.rmap-years'), playBtn = $('.rmap-play');
  var base = root.dataset.base || '';
  var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var family = getComputedStyle(root).fontFamily;
  var INK = '#152746';

  var areas = [], topics = [], papers = [], projects = [], byId = {};
  var years = [], cut = 0, sel = null, trail = [], lens = 'all', query = '', hover = null;
  var W = 0, H = 0, dpr = 1, tall = false, wide = true, unit = 1;
  var cam = { x: 0, y: 0, k: 1, free: 0, tx: 0, ty: 0, tk: 1, tfree: 0 };
  var contours = [], fieldDirty = true, ground = 1, hub = { x: 0, y: 0, a: 1 };
  var ready = false, inView = false, frame = 0, last = 0, userZoom = false, playTimer = 0;

  /* ---------- data ---------- */

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function plural(n, one) { return n + ' ' + one + (n === 1 ? '' : 's'); }
  function award(venue) {
    var m = /\((best paper|outstanding|oral|spotlight)/i.exec(venue);
    if (!m) return '';
    var s = m[1].toLowerCase();
    return s === 'best paper' ? 'Best Paper' : s === 'outstanding' ? 'Outstanding Paper' : s === 'oral' ? 'Oral' : 'Spotlight';
  }

  // "CostNav: A Navigation Benchmark" is known as CostNav.
  function shortName(title) {
    var inside = /\(([A-Za-z0-9-]*[A-Z]{2}[A-Za-z0-9-]*)\)/.exec(title), head = title.split(':')[0].trim();
    return inside ? inside[1] : head.length > 1 && head.length < 34 ? head : title;
  }

  function node(kind, extra) {
    var n = { kind: kind, x: 0, y: 0, a: 0, ta: 1, b: 0, tb: 0, bx: 0, by: 0, tbx: 0, tby: 0, c: 0, tc: 0, cw: 0, ch: 0, tcw: 0, tch: 0, sx: 0, sy: 0, hw: 0, hh: 0, s: 0, ts: 1, w: 0, tw: 1 };
    for (var k in extra) n[k] = extra[k];
    return n;
  }

  function build(data) {
    areas = data.areas.map(function (a) { return node('area', { id: 'area-' + a.id, key: a.id, label: a.label, color: a.color, topics: [] }); });
    var areaOf = {};
    areas.forEach(function (a) { areaOf[a.key] = a; byId[a.id] = a; });

    // The same title can be listed twice (preprint and accepted paper): keep the newest.
    var seen = {};
    data.papers.forEach(function (p) { seen[p.t.toLowerCase().replace(/[^a-z0-9]/g, '')] = p; });
    papers = Object.keys(seen).map(function (k) {
      var p = seen[k];
      return node('paper', {
        id: 'paper-' + p.t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).replace(/-$/, ''),
        title: p.t, short: shortName(p.t), year: p.y, venue: p.v.replace(/\s*\((oral|outstanding|best paper|spotlight)\)/i, ''), award: award(p.v),
        img: p.i, keys: (p.k || []).map(function (s) { return String(s).toLowerCase(); }),
        authors: p.a || [], count: p.n, links: p.l || [], topics: []
      });
    });
    papers.sort(function (a, b) { return b.year - a.year; });
    papers.forEach(function (p) { byId[p.id] = p; });

    data.topics.forEach(function (t) {
      var keys = (t.keywords || []).map(function (s) { return s.toLowerCase(); });
      var names = (t.papers || []).map(function (s) { return s.toLowerCase(); });
      var mine = papers.filter(function (p) {
        var title = p.title.toLowerCase();
        return names.some(function (s) { return title.indexOf(s) === 0; }) || p.keys.some(function (k) { return keys.indexOf(k) >= 0; });
      });
      if (!mine.length || !areaOf[t.area]) return;
      var n = node('topic', { id: t.id, label: t.label, area: areaOf[t.area], color: areaOf[t.area].color, papers: mine, projects: [], near: [] });
      mine.forEach(function (p) { p.topics.push(n); });
      n.area.topics.push(n);
      topics.push(n); byId[n.id] = n;
    });
    topics.forEach(function (t) {
      t.near = topics.filter(function (o) { return o !== t; }).map(function (o) {
        return { t: o, n: o.papers.filter(function (p) { return t.papers.indexOf(p) >= 0; }).length };
      }).filter(function (o) { return o.n > 0; }).sort(function (a, b) { return b.n / Math.sqrt(b.t.papers.length) - a.n / Math.sqrt(a.t.papers.length); });
    });
    papers.forEach(function (p) {
      var votes = {};
      p.topics.forEach(function (t) { votes[t.area.key] = (votes[t.area.key] || 0) + 1 / Math.sqrt(t.papers.length); });
      var best = Object.keys(votes).sort(function (a, b) { return votes[b] - votes[a]; })[0];
      p.area = areaOf[best] || null;
      p.color = p.area ? p.area.color : '#5d6b82';
    });
    projects = data.projects.map(function (p, i) {
      var n = node('project', { id: 'project-' + (i + 1), title: p.title, partner: p.partner, type: p.kind === 'grants' ? 'Grant' : 'Industry collaboration', logo: p.logo, topics: (p.topics || []).map(function (id) { return byId[id]; }).filter(Boolean) });
      n.topics.forEach(function (t) { t.projects.push(n); });
      n.color = n.topics.length ? n.topics[0].color : INK;
      byId[n.id] = n;
      return n;
    });
    var first = Math.min.apply(null, papers.map(function (p) { return p.year; }));
    var end = Math.max.apply(null, papers.map(function (p) { return p.year; }));
    for (var y = first; y <= end; y++) years.push(y);
    cut = end;
  }

  function live(p) { return p.year <= cut; }

  /* ---------- layout ---------- */

  function setFont(px, weight) { ctx.font = weight + ' ' + px.toFixed(2) + 'px ' + family; }
  function sizeFor(n) { return n ? (tall ? 8.2 + 3.1 * Math.sqrt(n) : 10 + 6.4 * Math.sqrt(n)) * unit : 0; }
  function weightFor(n) { return n >= 5 ? 700 : 600; }

  function spots() {
    return tall
      ? { hub: [0.5, 0.46], agents: [0.5, 0.17], world: [0.25, 0.46], physical: [0.77, 0.41], efficient: [0.35, 0.64], human: [0.6, 0.82] }
      : { hub: [0.495, 0.47], agents: [0.25, 0.27], world: [0.17, 0.76], physical: [0.77, 0.19], efficient: [0.475, 0.79], human: [0.8, 0.64] };
  }

  // Push overlapping boxes apart. Items hold x, y, w, h and optional pin.
  function relax(items, box, gap, rounds, pull) {
    for (var r = 0; r < rounds; r++) {
      var hits = 0;
      for (var i = 0; i < items.length; i++) {
        var a = items[i];
        if (pull && !a.pin && r < rounds * 0.72) { a.x += (a.ax - a.x) * pull; a.y += (a.ay - a.y) * pull; }
        for (var j = i + 1; j < items.length; j++) {
          var b = items[j];
          var ox = (a.w + b.w) / 2 + gap - Math.abs(a.x - b.x), oy = (a.h + b.h) / 2 + gap * 0.6 - Math.abs(a.y - b.y);
          if (ox <= 0 || oy <= 0) continue;
          hits++;
          var fa = a.pin ? 0 : b.pin ? 1 : 0.5, fb = b.pin ? 0 : a.pin ? 1 : 0.5;
          if (ox < oy * 1.4) { var dx = a.x < b.x || (a.x === b.x && i % 2) ? -ox : ox; a.x += dx * fa; b.x -= dx * fb; }
          else { var dy = a.y < b.y || (a.y === b.y && i % 2) ? -oy : oy; a.y += dy * fa; b.y -= dy * fb; }
        }
        if (!a.pin) {
          a.x = Math.max(box[0] + a.w / 2, Math.min(box[2] - a.w / 2, a.x));
          a.y = Math.max(box[1] + a.h / 2, Math.min(box[3] - a.h / 2, a.y));
        }
      }
      if (!hits && !pull) return 0;
    }
    var left = 0;
    for (i = 0; i < items.length; i++) for (j = i + 1; j < items.length; j++) {
      if ((items[i].w + items[j].w) / 2 - Math.abs(items[i].x - items[j].x) > 1 && (items[i].h + items[j].h) / 2 - Math.abs(items[i].y - items[j].y) > 1) left++;
    }
    return left;
  }

  function areaLines(label) {
    var words = label.split(' ');
    if (words.length < 3) return tall && words.length === 2 ? words : [label];
    var bestAt = 1, best = 1e9;
    for (var i = 1; i < words.length; i++) {
      var d = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
      if (d < best) { best = d; bestAt = i; }
    }
    return [words.slice(0, bestAt).join(' '), words.slice(bestAt).join(' ')];
  }

  function layout() {
    var s = spots(), tries = 0, left = 1;
    unit = tall ? Math.max(0.9, W / 390) : Math.sqrt(W * H / (1240 * 720));
    if (!tall) unit = Math.min(1.12, unit);
    hub.x = s.hub[0] * W; hub.y = s.hub[1] * H; hub.r = (tall ? 27 : 38) * Math.min(1, unit);
    while (left && tries < 7) {
      var items = [{ x: hub.x, y: hub.y, w: hub.r * 2 + 14, h: hub.r * 2 + 10, pin: true }];
      areas.forEach(function (a) {
        a.x = s[a.key][0] * W; a.y = s[a.key][1] * H;
        a.px = (tall ? 11 : 13.5) * Math.max(0.92, Math.min(1, unit));
        a.lines = areaLines(a.label);
        setFont(a.px, 700);
        a.lw = Math.max.apply(null, a.lines.map(function (l) { return ctx.measureText(l).width; })) + a.px * 1.7;
        a.lh = a.lines.length * a.px * 1.25 + a.px * 1.05;
        items.push({ n: a, x: a.x, y: a.y, ax: a.x, ay: a.y, w: a.lw + 6, h: a.lh + 6, pin: true });
      });
      var place = {};
      areas.forEach(function (a) {
        a.topics.slice().sort(function (p, q) { return q.papers.length - p.papers.length; }).forEach(function (t, i) {
          var px = sizeFor(t.papers.length);
          setFont(px, weightFor(t.papers.length));
          var ang = i * 2.39996 + a.topics.length, rad = (tall ? 26 : 46) + (tall ? 15 : 27) * Math.sqrt(i) * unit;
          var it = { n: t, x: a.x + Math.cos(ang) * rad * 1.7, y: a.y + Math.sin(ang) * rad, w: ctx.measureText(t.label).width, h: px * 0.98 };
          place[t.id] = it; items.push(it);
        });
      });
      // Topics that share papers lean toward each other, across areas too.
      topics.forEach(function (t) {
        var it = place[t.id], x = 0, y = 0, sum = 0;
        t.near.slice(0, 6).forEach(function (o) { var q = place[o.t.id]; x += q.x * o.n; y += q.y * o.n; sum += o.n; });
        it.ax = sum ? t.area.x * 0.74 + x / sum * 0.26 : t.area.x;
        it.ay = sum ? t.area.y * 0.74 + y / sum * 0.26 : t.area.y;
      });
      left = relax(items, [tall ? 8 : 34, tall ? 14 : 34, W - (tall ? 8 : 34), H - (tall ? 60 : 40)], tall ? 7 : 17 * unit, 420, 0.007);
      if (left) unit *= 0.95;
      tries++;
    }
    var walls = items.map(function (it) { if (it.n) { it.n.x = it.x; it.n.y = it.y; } return { x: it.x, y: it.y, w: it.w, h: it.h }; });

    // Papers sit between their topics, in the gaps the words leave.
    var gap = tall ? 7.5 : 12;
    papers.forEach(function (p, i) {
      var x = 0, y = 0, sum = 0;
      p.topics.forEach(function (t) { var w = 1 / Math.sqrt(t.papers.length); x += t.x * w; y += t.y * w; sum += w; });
      var ang = i * 2.39996;
      p.x = (sum ? x / sum : hub.x) + Math.cos(ang) * 16; p.y = (sum ? y / sum : hub.y) + Math.sin(ang) * 16;
      p.r = (tall ? 2.5 : 3.6) * (p.award ? 1.35 : 1); p.phase = i * 1.7;
    });
    for (var r = 0; r < 160; r++) {
      papers.forEach(function (p, i) {
        for (var j = i + 1; j < papers.length; j++) {
          var q = papers[j], dx = p.x - q.x, dy = p.y - q.y, d = Math.sqrt(dx * dx + dy * dy) || 0.1;
          if (d < gap) { var f = (gap - d) / d / 2; p.x += dx * f; p.y += dy * f; q.x -= dx * f; q.y -= dy * f; }
        }
        walls.forEach(function (w) {
          var ox = w.w / 2 + 5 - Math.abs(p.x - w.x), oy = w.h / 2 + 4 - Math.abs(p.y - w.y);
          if (ox > 0 && oy > 0) { if (ox < oy) p.x += p.x < w.x ? -ox : ox; else p.y += p.y < w.y ? -oy : oy; }
        });
        p.x = Math.max(7, Math.min(W - 7, p.x)); p.y = Math.max(7, Math.min(H - 7, p.y));
      });
    }
    // Any paper still touching a word moves to the nearest clear spot.
    function clear(x, y, self) {
      return x > 8 && y > 8 && x < W - 8 && y < H - 8 &&
        walls.every(function (w) { return Math.abs(x - w.x) > w.w / 2 + self.r + 1.5 || Math.abs(y - w.y) > w.h / 2 + self.r; }) &&
        papers.every(function (q) { return q === self || Math.hypot(x - q.x, y - q.y) > self.r + q.r + 2.5; });
    }
    papers.forEach(function (p) {
      for (var i = 0; i < 900; i++) {
        var d = 1.9 * Math.sqrt(i), t = i * 2.39996, x = p.x + Math.cos(t) * d, y = p.y + Math.sin(t) * d;
        if (clear(x, y, p)) { p.x = x; p.y = y; break; }
      }
    });
    projects.forEach(function (p) {
      p.x = 0; p.y = 0; p.r = 4;
      p.topics.forEach(function (t) { p.x += t.x / p.topics.length; p.y += t.y / p.topics.length; });
    });
    fieldDirty = true;
  }

  /* ---------- contour lines ---------- */

  function traceField(f, gw, gh, level) {
    // Marching squares, joined into closed loops. The border of f is zero.
    var next = {}, path = new Path2D(), step = grid.step, x, y;
    function link(a, b) { next[a] = b; }
    for (y = 0; y < gh - 1; y++) for (x = 0; x < gw - 1; x++) {
      var i = y * gw + x, c = (f[i] > level ? 8 : 0) | (f[i + 1] > level ? 4 : 0) | (f[i + gw + 1] > level ? 2 : 0) | (f[i + gw] > level ? 1 : 0);
      if (c === 0 || c === 15) continue;
      var t = i * 2, l = i * 2 + 1, rt = (i + 1) * 2 + 1, bt = (i + gw) * 2;
      switch (c) {
        case 1: link(l, bt); break; case 2: link(bt, rt); break; case 3: link(l, rt); break; case 4: link(rt, t); break;
        case 5: link(l, t); link(rt, bt); break; case 6: link(bt, t); break; case 7: link(l, t); break; case 8: link(t, l); break;
        case 9: link(t, bt); break; case 10: link(t, rt); link(bt, l); break; case 11: link(t, rt); break;
        case 12: link(rt, l); break; case 13: link(rt, bt); break; case 14: link(bt, l); break;
      }
    }
    function at(e) {
      var i = e >> 1, gx = i % gw, gy = (i / gw) | 0, v = f[i], o = e & 1 ? f[i + gw] : f[i + 1], m = (level - v) / (o - v || 1);
      return [(gx + (e & 1 ? 0 : m)) * step + grid.x0, (gy + (e & 1 ? m : 0)) * step + grid.y0];
    }
    for (var key in next) {
      if (next[key] === undefined) continue;
      var loop = [], e = +key;
      while (next[e] !== undefined) { loop.push(at(e)); var n = next[e]; next[e] = undefined; e = n; }
      if (loop.length < 6) continue;
      var a = loop[loop.length - 1], b = loop[0];
      path.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      for (var q = 0; q < loop.length; q++) {
        var p0 = loop[q], p1 = loop[(q + 1) % loop.length];
        path.quadraticCurveTo(p0[0], p0[1], (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2);
      }
      path.closePath();
    }
    return path;
  }
  var grid = { step: 10, x0: 0, y0: 0 };
  var LEVELS = [0.3, 0.75, 1.35, 2.1, 3.1, 4.4];

  function buildContours() {
    var pad = 90, step = grid.step = tall ? 7 : 10;
    grid.x0 = -pad; grid.y0 = -pad;
    var gw = Math.ceil((W + pad * 2) / step) + 1, gh = Math.ceil((H + pad * 2) / step) + 1;
    contours = areas.map(function (a) {
      var f = new Float32Array(gw * gh);
      function drop(x, y, sigma, w) {
        if (w < 0.01) return;
        var r = Math.ceil(sigma * 2.7 / step), cx = (x + pad) / step, cy = (y + pad) / step, k = step * step / (2 * sigma * sigma);
        for (var j = Math.max(1, Math.floor(cy - r)); j <= Math.min(gh - 2, cy + r); j++)
          for (var i = Math.max(1, Math.floor(cx - r)); i <= Math.min(gw - 2, cx + r); i++)
            f[j * gw + i] += w * Math.exp(-((i - cx) * (i - cx) + (j - cy) * (j - cy)) * k);
      }
      var sg = tall ? 17 : 32 * unit;
      papers.forEach(function (p) {
        if (!p.topics.length || p.w < 0.01) return;
        var own = p.topics.filter(function (t) { return t.area === a; }).length / p.topics.length;
        if (own) drop(p.x, p.y, sg, p.w * own);
      });
      a.topics.forEach(function (t) { drop(t.x, t.y, sg * 1.25, Math.min(1, t.s / 14) * 0.62); });
      return { color: a.color, area: a, paths: LEVELS.map(function (l) { return traceField(f, gw, gh, l); }) };
    });
  }

  /* ---------- what is shown where ---------- */

  function gather(cards, centre, opts) {
    // Lay cards out around a centre box, in screen pixels from the middle of the free space.
    var fw = cam.tfree - 24, fh = H - 24, n = cards.length;
    if (!n) return;
    var share = opts.share || 0.4, cw = Math.sqrt(fw * fh * share / n * 1.5);
    cw = Math.max(tall ? 50 : 70, Math.min(opts.max || 168, cw));
    var ch = cw / 1.5, items = [], left = 1, tries = 0;
    while (left && tries < 6) {
      items = centre ? [{ x: 0, y: 0, w: centre.w, h: centre.h, pin: true }] : [];
      cards.forEach(function (c, i) {
        var x, y;
        if (opts.home) { x = c.x - W / 2; y = c.y - H / 2; }
        else if (opts.text && fw < 640) {
          // Narrow screens: rows above and below the card, never beside it.
          x = 0; y = (i % 2 ? 1 : -1) * (centre.h / 2 + 34 + Math.floor(i / 2) * 44);
        } else {
          var ang = -Math.PI / 2 + i / n * Math.PI * 2 + (n > 9 && i % 2 ? 0.12 : 0), ring = n > 9 && i % 2 ? 0.74 : 1;
          x = Math.cos(ang) * fw * 0.36 * ring; y = Math.sin(ang) * fh * 0.36 * ring;
        }
        items.push({ n: c, x: x, y: y, w: opts.text ? c.pickW : cw, h: opts.text ? c.pickH : ch });
      });
      left = relax(items, [-fw / 2, -fh / 2, fw / 2, fh / 2], opts.gap || 14, 260);
      if (opts.text) break;
      if (left) { cw *= 0.9; ch = cw / 1.5; }
      tries++;
    }
    items.forEach(function (it) {
      if (!it.n) return;
      put(it.n, it.x, it.y);
      if (!opts.text) { it.n.tc = 1; it.n.tcw = cw; it.n.tch = ch; }
    });
  }
  function put(n, x, y) {
    n.tb = 1; n.tbx = x; n.tby = y;
    if (n.b < 0.02) { n.bx = x; n.by = y; }
  }
  function matches(n) {
    return (n.label || n.title).toLowerCase().indexOf(query) >= 0;
  }

  function arrange() {
    var all = areas.concat(topics, papers, projects);
    all.forEach(function (n) { n.tb = 0; n.tc = 0; n.ta = 1; n.grow = 1; });
    papers.forEach(function (p) { p.tw = live(p) ? 1 : 0; p.ta = p.tw; });
    topics.forEach(function (t) {
      t.n = t.papers.filter(live).length;
      t.ts = sizeFor(t.n);
      if (!t.n) t.ta = 0;
    });
    projects.forEach(function (p) { p.ta = 0; });
    hub.ta = 1; ground = 1;

    var open = !!sel || !!query;
    cam.tfree = open && wide ? W - 388 : W;
    if (!userZoom || sel) { cam.tk = 1; cam.tx = W / 2; cam.ty = H / 2; }
    if (!sel && open && wide) cam.tk = cam.tfree / W;

    var mode = sel ? sel.kind : query ? 'query' : lens;
    if (mode === 'topic' || mode === 'paper' || mode === 'project') {
      all.forEach(function (n) { n.ta = n.kind === 'paper' ? n.ta * 0.16 : 0; });
      hub.ta = 0; ground = 0.55;
      cam.tk = 1.55; cam.tx = sel.x; cam.ty = sel.y;
      sel.ta = 1; put(sel, 0, 0);
    }
    if (mode === 'topic') {
      sel.grow = Math.max(1, Math.min(1.5, (tall ? 24 : 38) / (sel.ts || 20)));
      setFont(sel.ts * sel.grow, 700);
      var word = ctx.measureText(sel.label).width, scale = Math.min(1, cam.tfree * 0.5 / word);
      sel.grow *= scale;
      var mine = sel.papers.filter(live);
      mine.forEach(function (p) { p.ta = 1; });
      gather(mine, { w: word * scale + 26, h: sel.ts * sel.grow + 24 }, { share: mine.length < 5 ? 0.26 : 0.4 });
    } else if (mode === 'paper' || mode === 'project') {
      sel.tc = 1;
      sel.tcw = Math.min(cam.tfree * 0.52, mode === 'paper' ? 340 : 230); sel.tch = sel.tcw / (mode === 'paper' ? 1.5 : 1.9);
      sel.topics.forEach(function (t) {
        t.ta = 1; t.ts = Math.max(t.ts, 0) || sizeFor(1);
        t.grow = Math.max(0.6, Math.min(2, (tall ? 15 : 22) / t.ts));
        setFont(t.ts * t.grow, 700);
        t.pickW = ctx.measureText(t.label).width + 10; t.pickH = t.ts * t.grow * 1.4;
      });
      gather(sel.topics, { w: sel.tcw + 24, h: sel.tch + 24 }, { text: true, gap: 16 });
    } else if (mode === 'area') {
      var box = [1e9, 1e9, -1e9, -1e9];
      all.forEach(function (n) {
        var mineToo = n === sel || (n.kind === 'topic' && n.area === sel) || (n.kind === 'paper' && n.topics.some(function (t) { return t.area === sel; }));
        if (!mineToo) n.ta *= n.kind === 'paper' ? 0.14 : 0.08;
        else if (n.kind !== 'paper') {
          var w = n.kind === 'area' ? n.lw : n.ts * n.label.length * 0.52, h = n.kind === 'area' ? n.lh : n.ts;
          box = [Math.min(box[0], n.x - w / 2), Math.min(box[1], n.y - h / 2), Math.max(box[2], n.x + w / 2), Math.max(box[3], n.y + h / 2)];
        }
      });
      cam.tx = (box[0] + box[2]) / 2; cam.ty = (box[1] + box[3]) / 2;
      cam.tk = Math.min(2.1, (cam.tfree - 50) / (box[2] - box[0]), (H - 60) / (box[3] - box[1]));
      hub.ta = 0.15;
    } else if (mode === 'query') {
      all.forEach(function (n) {
        var hit = matches(n) || (n.kind === 'paper' && n.topics.some(matches));
        if (n.kind === 'project') return;
        if (!hit) n.ta *= n.kind === 'paper' ? 0.15 : n.kind === 'area' ? 0.4 : 0.12;
      });
      hub.ta = 0.2;
    } else if (mode === 'awards' || mode === 'projects') {
      var set = mode === 'awards' ? papers.filter(function (p) { return p.award && live(p); }) : projects;
      all.forEach(function (n) { n.ta *= n.kind === 'topic' ? 0.2 : n.kind === 'paper' ? 0.2 : n.kind === 'area' ? 0.5 : 1; });
      set.forEach(function (n) { n.ta = 1; if (mode === 'projects') n.topics.forEach(function (t) { t.ta = 0.85; }); });
      hub.ta = 0;
      gather(set, null, { home: true, share: tall ? 0.36 : 0.27, max: 146, gap: tall ? 8 : 18 });
    }
    if (hover && !hover.tb && (mode === 'all' || mode === 'area' || mode === 'query')) spotlight(all);
    canvas.style.touchAction = userZoom && !sel ? 'none' : 'pan-y';
    if (calm) snap(all);
    wake();
  }

  function spotlight(all) {
    var keep = [hover];
    if (hover.kind === 'topic') keep = keep.concat(hover.papers, hover.near.map(function (o) { return o.t; }));
    if (hover.kind === 'paper') keep = keep.concat(hover.topics);
    if (hover.kind === 'area') keep = keep.concat(hover.topics, papers.filter(function (p) { return p.area === hover; }));
    all.forEach(function (n) {
      if (keep.indexOf(n) < 0) n.ta = Math.min(n.ta, n.kind === 'area' ? 0.35 : 0.13);
      else if (hover.kind === 'topic' && n.kind === 'topic' && n !== hover) n.ta = Math.min(n.ta, 0.62);
    });
    hub.ta = 0.35;
  }

  function snap(all) {
    all.forEach(function (n) { n.a = n.ta; n.b = n.tb; n.bx = n.tbx; n.by = n.tby; n.c = n.tc; n.cw = n.tcw; n.ch = n.tch; n.s = n.ts; n.w = n.tw; n.g = n.grow; });
    hub.a = hub.ta; cam.x = cam.tx; cam.y = cam.ty; cam.k = cam.tk; cam.free = cam.tfree; cam.g = ground;
    fieldDirty = true;
  }

  /* ---------- drawing ---------- */

  var pics = {};
  function picture(src) {
    var p = pics[src];
    if (p) return p;
    p = pics[src] = new Image();
    p.decoding = 'async';
    p.onload = function () { p.ok = performance.now(); wake(); };
    p.src = src;
    return p;
  }
  function figure(n) { return n.kind === 'project' ? base + '/images/fundings/' + n.logo : base + '/images/papers/' + encodeURI(n.img); }

  function move(o, key, target, f, eps) {
    var d = o[target] - o[key];
    if (Math.abs(d) < eps) { o[key] = o[target]; return false; }
    o[key] += d * f;
    return true;
  }
  function ease(t) { return t * t * (3 - 2 * t); }

  function step(now) {
    frame = 0;
    if (!ready || !inView || document.hidden) return;
    var dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
    var fast = 1 - Math.exp(-dt * 9), mid = 1 - Math.exp(-dt * 6), busy = false, growing = false;
    if (cam.g === undefined) cam.g = 1;
    cam.tg = ground;
    ['x', 'y', 'free'].forEach(function (k) { busy = move(cam, k, 't' + k, mid, 0.05) || busy; });
    busy = move(cam, 'k', 'tk', mid, 0.0005) || busy;
    busy = move(cam, 'g', 'tg', mid, 0.004) || busy;
    busy = move(hub, 'a', 'ta', fast, 0.004) || busy;
    areas.concat(topics, papers, projects).forEach(function (n) {
      busy = move(n, 'a', 'ta', fast, 0.004) || busy;
      busy = move(n, 'b', 'tb', mid, 0.002) || busy;
      busy = move(n, 'bx', 'tbx', mid, 0.05) || busy;
      busy = move(n, 'by', 'tby', mid, 0.05) || busy;
      busy = move(n, 'c', 'tc', mid, 0.002) || busy;
      busy = move(n, 'cw', 'tcw', mid, 0.05) || busy;
      busy = move(n, 'ch', 'tch', mid, 0.05) || busy;
      if (n.g === undefined) n.g = 1;
      busy = move(n, 'g', 'grow', mid, 0.002) || busy;
      if (n.kind === 'topic') growing = move(n, 's', 'ts', mid, 0.05) || growing;
      if (n.kind === 'paper') growing = move(n, 'w', 'tw', mid, 0.01) || growing;
    });
    if (growing || fieldDirty) { buildContours(); fieldDirty = false; }
    draw(now);
    var loading = Object.keys(pics).some(function (k) { return pics[k].ok && now - pics[k].ok < 400; });
    // Dots drift a little while the map is open. Skipped for reduced motion.
    if (busy || growing || loading || !calm) wake();
  }
  function wake() { if (!frame && ready) frame = requestAnimationFrame(step); }

  function place(n) {
    var e = ease(Math.max(0, Math.min(1, n.b))), cx = cam.free / 2, cy = H / 2;
    var x = (n.x - cam.x) * cam.k + cx, y = (n.y - cam.y) * cam.k + cy;
    n.sx = x + (cx + n.bx - x) * e; n.sy = y + (cy + n.by - y) * e;
  }
  function curve(a, b, bend) {
    var mx = (a.sx + b.sx) / 2, my = (a.sy + b.sy) / 2, dx = b.sx - a.sx, dy = b.sy - a.sy;
    ctx.beginPath(); ctx.moveTo(a.sx, a.sy);
    ctx.quadraticCurveTo(mx - dy * bend, my + dx * bend, b.sx, b.sy); ctx.stroke();
  }
  function rounded(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function draw(now) {
    var zoomText = Math.pow(cam.k, 0.8);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    ctx.save();
    ctx.translate(cam.free / 2, H / 2); ctx.scale(cam.k, cam.k); ctx.translate(-cam.x, -cam.y);
    contours.forEach(function (c) {
      var on = cam.g * (0.3 + 0.7 * c.area.a);
      if (sel && sel.kind !== 'area') on = cam.g * 0.7;
      ctx.fillStyle = ctx.strokeStyle = c.color; ctx.lineWidth = 0.9 / cam.k;
      c.paths.forEach(function (p, i) {
        ctx.globalAlpha = 0.034 * on; ctx.fill(p);
        ctx.globalAlpha = (0.17 + i * 0.035) * on; ctx.stroke(p);
      });
    });
    ctx.restore();

    areas.forEach(place); topics.forEach(place); papers.forEach(place); projects.forEach(place);
    hub.sx = (hub.x - cam.x) * cam.k + cam.free / 2; hub.sy = (hub.y - cam.y) * cam.k + H / 2;
    if (!calm) papers.forEach(function (p) {
      var f = 1 - p.c; p.sx += Math.sin(now / 1900 + p.phase) * 1.7 * f; p.sy += Math.cos(now / 2300 + p.phase * 1.3) * 1.7 * f;
    });

    // Branches: lab to area to topic.
    ctx.lineCap = 'round';
    areas.forEach(function (a) {
      ctx.strokeStyle = a.color;
      ctx.globalAlpha = 0.6 * Math.min(a.a, hub.a); ctx.lineWidth = tall ? 2 : 3;
      if (ctx.globalAlpha > 0.01) curve(hub, a, 0.1);
      a.topics.forEach(function (t) {
        ctx.globalAlpha = 0.24 * Math.min(a.a, t.a) * (1 - t.b); ctx.lineWidth = 0.7 + Math.sqrt(t.n || 0) * 0.42;
        if (ctx.globalAlpha > 0.008) curve(a, t, 0.12);
      });
    });

    // Threads from the topic or paper in focus to what belongs to it.
    var focus = sel && sel.kind !== 'area' ? sel : hover;
    if (focus && focus.kind !== 'area') {
      var others = focus.kind === 'topic' ? (focus.a > 0.3 ? focus.papers : []) : focus.topics;
      others.forEach(function (o, i) {
        ctx.strokeStyle = focus.kind === 'topic' ? focus.color : o.color; ctx.lineWidth = 1.3;
        ctx.globalAlpha = 0.5 * Math.min(1, o.a * 1.1) * focus.a; if (ctx.globalAlpha > 0.01) curve(focus, o, i % 2 ? 0.14 : -0.14);
      });
    }
    if (!sel && !query && lens === 'projects') projects.forEach(function (p) {
      p.topics.forEach(function (t) { ctx.strokeStyle = t.color; ctx.lineWidth = 1.2; ctx.globalAlpha = 0.42 * p.a * p.c; if (ctx.globalAlpha > 0.01) curve(p, t, 0.1); });
    });

    papers.forEach(function (p) { if (p.a > 0.01 && p.c < 0.98) dot(p); });

    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    topics.forEach(function (t) {
      var px = t.s * (t.b > 0.01 ? t.g * t.b + zoomText * (1 - t.b) : zoomText);
      t.hw = 0;
      if (t.a < 0.01 || px < 1.5) return;
      var lit = t === hover || t === sel;
      setFont(px, weightFor(t.n || 1) === 700 || t.b > 0.5 ? 700 : 600);
      t.hw = t.label.length * px * 0.27; t.hh = px * 0.62;
      ctx.globalAlpha = t.a * 0.9; ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(3, px * 0.2); ctx.strokeText(t.label, t.sx, t.sy);
      ctx.globalAlpha = t.a; ctx.fillStyle = t.color; ctx.fillText(t.label, t.sx, t.sy);
      if (lit && !t.tb) { var w = ctx.measureText(t.label).width; ctx.fillRect(t.sx - w / 2, t.sy + px * 0.56, w, Math.max(1.5, px * 0.07)); }
    });

    areas.forEach(function (a) {
      a.hw = 0;
      if (a.a < 0.01) return;
      var z = Math.min(1.35, zoomText), w = a.lw * z, h = a.lh * z, px = a.px * z;
      a.hw = w / 2; a.hh = h / 2;
      ctx.globalAlpha = a.a; ctx.fillStyle = a.color; rounded(a.sx - w / 2, a.sy - h / 2, w, h, 7 * z); ctx.fill();
      if (a === hover) { ctx.strokeStyle = a.color; ctx.lineWidth = 1.5; rounded(a.sx - w / 2 - 4, a.sy - h / 2 - 4, w + 8, h + 8, 10 * z); ctx.stroke(); }
      ctx.fillStyle = '#fff'; setFont(px, 700);
      a.lines.forEach(function (l, i) { ctx.fillText(l, a.sx, a.sy + (i - (a.lines.length - 1) / 2) * px * 1.25 + px * 0.04); });
    });

    if (hub.a > 0.01) {
      var r = hub.r * Math.min(1.3, cam.k);
      ctx.globalAlpha = hub.a; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(hub.sx, hub.sy, r + 4, 0, 7); ctx.fill();
      ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(hub.sx, hub.sy, r, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; setFont(r * 0.42, 700);
      ctx.fillText('SNU', hub.sx, hub.sy - r * 0.24); ctx.fillText('PI Lab', hub.sx, hub.sy + r * 0.26);
    }

    papers.concat(projects).forEach(function (n) { if (n !== hover && n.c > 0.02 && n.a > 0.01) card(n, now); });
    if (hover && hover.c > 0.02) card(hover, now);
    ctx.globalAlpha = 1;
  }

  function dot(p) {
    var r = p.r * Math.min(1.7, Math.pow(cam.k, 0.6)) * p.w * (p === hover ? 1.8 : 1);
    p.hw = p.hh = Math.max(tall ? 11 : 8, r + 3);
    if (r < 0.2) return;
    ctx.globalAlpha = p.a * (1 - p.c);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.sx, p.sy, r + 1.4, 0, 7); ctx.fill();
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.sx, p.sy, r, 0, 7); ctx.fill();
    if (p.award) { ctx.strokeStyle = '#d99a1c'; ctx.lineWidth = 1.7; ctx.beginPath(); ctx.arc(p.sx, p.sy, r + 2.4, 0, 7); ctx.stroke(); }
  }

  function card(n, now) {
    var c = ease(n.c), lift = n === hover ? 1.06 : 1, w = Math.max(6, n.cw * c * lift), h = Math.max(6, n.ch * c * lift);
    var x = n.sx - w / 2, y = n.sy - h / 2, r = Math.min(6, w / 3);
    n.hw = w / 2; n.hh = h / 2;
    ctx.globalAlpha = n.a * Math.min(1, c * 2);
    ctx.save();
    ctx.shadowColor = 'rgba(21,39,70,' + (n === hover ? 0.26 : 0.13) + ')'; ctx.shadowBlur = (n === hover ? 22 : 12) * dpr; ctx.shadowOffsetY = 4 * dpr;
    ctx.fillStyle = '#fff'; rounded(x, y, w, h, r); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = n === hover ? n.color : '#cfdbec'; ctx.lineWidth = n === hover ? 2 : 1; rounded(x, y, w, h, r); ctx.stroke();
    var img = picture(figure(n));
    if (img.ok && w > 20) {
      var pad = Math.max(3, w * (n.kind === 'project' ? 0.1 : 0.04)), foot = n.kind === 'project' ? (n === sel ? 0 : 27) : captioned(n, w) ? (n.award ? 29 : 17) : 0;
      var iw = w - pad * 2, ih = h - pad * 2 - foot, s = Math.min(iw / img.naturalWidth, ih / img.naturalHeight);
      ctx.globalAlpha *= Math.min(1, (now - img.ok) / 350 + (calm ? 1 : 0));
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, n.sx - img.naturalWidth * s / 2, y + pad + (ih - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
    }
    ctx.globalAlpha = n.a * c;
    if (n.kind === 'project') {
      if (n === sel || w < 84) return;
      setFont(10, 700); ctx.fillStyle = INK;
      var words = n.title.split(' '), one = '';
      while (words.length && ctx.measureText(one + ' ' + words[0]).width < w - 12) one += (one ? ' ' : '') + words.shift();
      ctx.fillText(one, n.sx, y + h - (words.length ? 23 : 16));
      if (words.length) ctx.fillText(fit(words.join(' '), w - 12), n.sx, y + h - 11);
      return;
    }
    if (captioned(n, w)) {
      setFont(10.5, 700); ctx.fillStyle = n.color;
      ctx.fillText(fit(n.short, w - 12), n.sx, y + h - (n.award ? 23 : 10));
      if (n.award) {
        ctx.fillStyle = '#fbe9c0'; ctx.fillRect(x + 1, y + h - 15, w - 2, 14);
        ctx.fillStyle = '#6b4600'; setFont(9.5, 700); ctx.fillText(n.award, n.sx, y + h - 7.5);
      }
    } else if (n.award) { ctx.fillStyle = '#d99a1c'; ctx.beginPath(); ctx.arc(x + w - 5, y + 5, 4, 0, 7); ctx.fill(); }
  }
  function captioned(n, w) { return n.kind === 'paper' && n !== sel && w >= 84; }
  function fit(text, w) {
    if (ctx.measureText(text).width <= w) return text;
    while (text.length > 3 && ctx.measureText(text + '...').width > w) text = text.slice(0, -1);
    return text.replace(/\s+$/, '') + '...';
  }

  /* ---------- panel ---------- */

  function venueLine(p) {
    var s = el('small');
    s.textContent = p.venue ? (p.venue.indexOf(String(p.year)) >= 0 ? p.venue : p.venue + ' ' + p.year) : 'Preprint ' + p.year;
    if (p.award) { s.append(', '); s.append(el('em', '', p.award)); }
    return s;
  }
  function thumb(n, cls) {
    var i = el('img', cls); i.src = figure(n); i.alt = ''; i.loading = 'lazy';
    return i;
  }
  function item(n) {
    var li = el('li'), b = el('button', 'rmap-item'), d = el('span');
    b.type = 'button'; b.dataset.id = n.id;
    b.append(thumb(n)); d.append(el('b', '', n.title));
    d.append(n.kind === 'project' ? el('small', '', n.partner + ', ' + n.type.toLowerCase()) : venueLine(n));
    b.append(d); li.append(b);
    b.addEventListener('mouseenter', function () { point(n, true); });
    b.addEventListener('mouseleave', function () { point(null, true); });
    return li;
  }
  function list(title, nodes) {
    if (!nodes.length) return;
    panel.append(el('h4', '', title));
    var ul = el('ul', 'rmap-items');
    nodes.forEach(function (n) { ul.append(item(n)); });
    panel.append(ul);
  }
  function chips(title, nodes) {
    if (!nodes.length) return;
    panel.append(el('h4', '', title));
    var box = el('div', 'rmap-chips');
    nodes.forEach(function (t) {
      var b = el('button', '', t.label); b.type = 'button'; b.dataset.id = t.id; b.style.setProperty('--hue', t.color); box.append(b);
    });
    panel.append(box);
  }
  function summary(list) {
    var ys = list.map(function (p) { return p.year; }), a = list.filter(function (p) { return p.award; }).length;
    var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys);
    return plural(list.length, 'paper') + (lo === hi ? ' in ' + lo : ' from ' + lo + ' to ' + hi) + (a ? ', ' + a + ' with an award, oral or spotlight' : '') + '.';
  }

  function showPanel(moveFocus) {
    var was = panel.hidden;
    panel.textContent = '';
    if (!sel && !query) { panel.hidden = true; more.hidden = true; return; }
    var top = el('div', 'rmap-panel-top'), h = el('h3'), box = el('div');
    var closeBtn = el('button', 'rmap-close', trail.length && sel ? 'Back' : 'Close'); closeBtn.type = 'button';
    closeBtn.addEventListener('click', function () { back(); });
    box.append(h); top.append(box, closeBtn); panel.append(top);
    if (sel) panel.style.setProperty('--hue', sel.color); else panel.style.removeProperty('--hue');

    if (!sel) {
      var ts = topics.filter(function (t) { return t.n && matches(t); }), ps = papers.filter(function (p) { return live(p) && matches(p); });
      h.textContent = 'Search results';
      if (!ts.length && !ps.length) panel.append(el('p', '', 'Nothing matches "' + search.value.trim() + '". Try a shorter word, such as video or robot.'));
      chips('Topics', ts); list(plural(ps.length, 'paper'), ps);
    } else if (sel.kind === 'topic') {
      var mine = sel.papers.filter(live);
      h.textContent = sel.label;
      if (mine.length) panel.append(el('p', '', summary(mine)));
      chips('Studied together with', sel.near.filter(function (o) { return o.t.n; }).slice(0, 6).map(function (o) { return o.t; }));
      list('Papers', mine); list('Projects', sel.projects);
    } else if (sel.kind === 'area') {
      var inArea = papers.filter(function (p) { return live(p) && p.topics.some(function (t) { return t.area === sel; }); });
      h.textContent = sel.label;
      if (inArea.length) panel.append(el('p', '', summary(inArea)));
      chips('Topics', sel.topics.filter(function (t) { return t.n; }).sort(function (a, b) { return b.n - a.n; }));
      list('Awards, orals and spotlights', inArea.filter(function (p) { return p.award; }));
      list(inArea.some(function (p) { return p.award; }) ? 'Other papers' : 'Papers', inArea.filter(function (p) { return !p.award; }));
    } else if (sel.kind === 'paper') {
      h.textContent = sel.title; h.className = 'is-long';
      var line = el('p'); line.append.apply(line, Array.prototype.slice.call(venueLine(sel).childNodes)); panel.append(line);
      panel.append(thumb(sel, 'rmap-figure'));
      if (sel.links.length) {
        var links = el('div', 'rmap-links');
        sel.links.forEach(function (l) {
          if (!/^https?:/.test(l.url)) return;
          var a = el('a', '', /paper|arxiv|pdf/i.test(l.title) ? 'Read on ' + (l.title === 'arXiv' ? 'arXiv' : 'the publisher site') : l.title);
          a.href = l.url; a.target = '_blank'; a.rel = 'noopener'; links.append(a);
        });
        panel.append(links);
      }
      panel.append(el('p', '', sel.authors.map(function (s) { return String(s).replace('_', ''); }).join(', ') + (sel.count > sel.authors.length ? ' and ' + (sel.count - sel.authors.length) + ' more' : '')));
      chips('Topics', sel.topics);
      var kin = papers.filter(function (p) { return p !== sel && live(p); }).map(function (p) {
        return { p: p, n: p.topics.reduce(function (s, t) { return s + (sel.topics.indexOf(t) >= 0 ? 1 / Math.sqrt(t.papers.length) : 0); }, 0) };
      }).filter(function (o) { return o.n > 0; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 4).map(function (o) { return o.p; });
      list('Closest papers', kin);
    } else {
      h.textContent = sel.title; h.className = 'is-long';
      panel.append(el('p', '', sel.type + ' with ' + sel.partner + '.'));
      chips('Topics', sel.topics);
      list('Papers on these topics', papers.filter(function (p) { return live(p) && p.topics.some(function (t) { return sel.topics.indexOf(t) >= 0; }); }));
    }
    panel.hidden = false; panel.scrollTop = 0; more.hidden = false;
    more.textContent = sel && sel.kind === 'paper' ? 'Read about it' : 'See the list';
    if (was) { panel.classList.remove('is-in'); void panel.offsetWidth; panel.classList.add('is-in'); }
    if (moveFocus) panel.focus({ preventScroll: true });
  }

  /* ---------- actions ---------- */

  function pick(n, opts) {
    opts = opts || {};
    if (n === sel) return;
    stopPlay();
    if (n && sel && !opts.back) trail.push(sel);
    if (!n) trail = [];
    if (n && ((n.kind === 'paper' && !live(n)) || (n.kind === 'topic' && !n.papers.some(live)))) setYear(years[years.length - 1], true);
    sel = n; hover = null; userZoom = false; tip.hidden = true;
    canvas.classList.remove('is-over');
    arrange(); showPanel(opts.focus);
    try { history.replaceState(null, '', n ? '#map/' + n.id : location.pathname + location.search); } catch (e) { /* file preview */ }
  }
  function back() {
    if (sel && trail.length) { pick(trail.pop(), { back: true, focus: true }); return; }
    if (sel) { pick(null); } else { query = ''; search.value = ''; arrange(); showPanel(); }
    if (wide) search.focus({ preventScroll: true });
  }
  function point(n, fromPanel) {
    if (n === hover) return;
    hover = n;
    canvas.classList.toggle('is-over', !!n);
    if (!fromPanel) panel.querySelectorAll('.rmap-item').forEach(function (b) { b.classList.toggle('is-hot', !!n && b.dataset.id === n.id); });
    arrange();
  }
  function setLens(name) {
    lens = name;
    root.querySelectorAll('[data-lens]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.lens === name)); });
  }
  function setYear(y, quiet) {
    cut = y;
    yearsBox.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('is-on', +b.dataset.year <= y); b.setAttribute('aria-pressed', String(+b.dataset.year === y));
    });
    if (!quiet) { arrange(); if (sel || query) showPanel(); }
  }
  function stopPlay() {
    if (!playTimer) return;
    clearInterval(playTimer); playTimer = 0; playBtn.textContent = 'Play the years'; setYear(years[years.length - 1]);
  }
  function play(ms) {
    var i = 0;
    clearInterval(playTimer); playBtn.textContent = 'Stop'; setYear(years[0]);
    playTimer = setInterval(function () { i++; if (i >= years.length) { stopPlay(); return; } setYear(years[i]); if (i === years.length - 1) stopPlay(); }, ms);
  }
  function zoom(f, px, py) {
    if (sel && sel.kind !== 'area') return;
    var k = Math.max(1, Math.min(4, cam.tk * f)), cx = cam.tfree / 2, cy = H / 2;
    if (px === undefined) { px = cx; py = cy; }
    var wx = (px - cx) / cam.tk + cam.tx, wy = (py - cy) / cam.tk + cam.ty;
    cam.tk = k; cam.tx = wx - (px - cx) / k; cam.ty = wy - (py - cy) / k;
    clampCam(); userZoom = k > 1.02;
    canvas.style.touchAction = userZoom ? 'none' : 'pan-y';
    if (calm) { cam.k = cam.tk; cam.x = cam.tx; cam.y = cam.ty; }
    wake();
  }
  function clampCam() { cam.tx = Math.max(0, Math.min(W, cam.tx)); cam.ty = Math.max(0, Math.min(H, cam.ty)); }

  function hit(x, y, touch) {
    var slack = touch ? 7 : 2, best = null, bestD = 1e9;
    projects.concat(papers, areas, topics).forEach(function (n) {
      if (n.a < 0.4 || n.ta < 0.3 || !n.hw) return;
      if (n.kind === 'project' && n.c < 0.5) return;
      if (n === sel) return;
      var dx = Math.abs(x - n.sx) - n.hw, dy = Math.abs(y - n.sy) - n.hh;
      if (dx > slack || dy > slack) return;
      var d = n.kind === 'paper' && n.c < 0.5 ? Math.hypot(x - n.sx, y - n.sy) : 6 + Math.max(0, dx, dy);
      if (n.c > 0.5) d = -1;
      if (d < bestD) { bestD = d; best = n; }
    });
    return best;
  }

  function showTip(n, x, y) {
    if (!n || (n.kind !== 'paper' && n.kind !== 'project' && n.kind !== 'topic')) { tip.hidden = true; return; }
    tip.textContent = n.kind === 'topic' ? plural(n.n, 'paper') : n.title;
    if (n.kind === 'paper') { var s = el('span'); s.append.apply(s, Array.prototype.slice.call(venueLine(n).childNodes)); tip.append(s); }
    if (n.kind === 'project') tip.append(el('span', '', n.partner));
    tip.hidden = false;
    var w = tip.offsetWidth, h = tip.offsetHeight;
    var left = Math.max(4, Math.min(cam.free - w - 4, x - w / 2)), up = y - h - 18;
    if (n.kind === 'topic') { up = n.sy - n.hh - h - 8; }
    tip.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(up < 4 ? y + 22 : up) + 'px)';
  }

  function listen() {
    var fingers = {}, start = null, moved = false, gap = 0;
    function at(e) { var r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
    canvas.addEventListener('pointerdown', function (e) {
      if (e.button) return;
      fingers[e.pointerId] = at(e); start = at(e); moved = Object.keys(fingers).length > 1; gap = 0;
    });
    canvas.addEventListener('pointermove', function (e) {
      var p = at(e), ids = Object.keys(fingers);
      if (fingers[e.pointerId]) {
        var old = fingers[e.pointerId]; fingers[e.pointerId] = p;
        if (ids.length === 2) {
          var a = fingers[ids[0]], b = fingers[ids[1]], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
          if (gap) zoom(d / gap, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
          gap = d; moved = true; return;
        }
        if (!moved && Math.hypot(p[0] - start[0], p[1] - start[1]) > 6) { moved = true; try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* gone */ } }
        if (moved && userZoom && !(sel && sel.kind !== 'area')) {
          canvas.classList.add('is-drag'); tip.hidden = true;
          cam.tx -= (p[0] - old[0]) / cam.k; cam.ty -= (p[1] - old[1]) / cam.k; clampCam(); cam.x = cam.tx; cam.y = cam.ty; wake();
        }
        return;
      }
      if (e.pointerType === 'touch') return;
      var n = hit(p[0], p[1]); point(n); showTip(n, p[0], p[1]);
    });
    function up(e) {
      var known = fingers[e.pointerId]; delete fingers[e.pointerId]; canvas.classList.remove('is-drag');
      if (!known || moved || e.type !== 'pointerup') return;
      var p = at(e), n = hit(p[0], p[1], e.pointerType === 'touch');
      if (n) pick(n); else if (sel) pick(null);
    }
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', function () { point(null); tip.hidden = true; });
    canvas.addEventListener('wheel', function (e) {
      if (!e.ctrlKey && !e.metaKey) return; // plain scrolling belongs to the page
      e.preventDefault(); var p = at(e); zoom(Math.exp(-e.deltaY * 0.008), p[0], p[1]);
    }, { passive: false });

    root.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.id) {
        pick(byId[b.dataset.id], { focus: true });
        if (b.closest('.rmap-list')) root.querySelector('.rmap-bar').scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
        else if (!wide) stage.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
      }
      if (b.dataset.zoom) {
        if (b.dataset.zoom === 'reset') { query = ''; search.value = ''; userZoom = false; setLens('all'); if (sel) pick(null); else { arrange(); showPanel(); } }
        else zoom(b.dataset.zoom === 'in' ? 1.45 : 1 / 1.45);
        if (!userZoom && b.dataset.zoom === 'out') arrange();
      }
      if (b.dataset.lens) { stopPlay(); query = ''; search.value = ''; userZoom = false; setLens(b.dataset.lens); if (sel) pick(null); else { arrange(); showPanel(); } }
      if (b.dataset.year) { var y = +b.dataset.year; stopPlay(); setYear(y); }
    });
    more.addEventListener('click', function () { panel.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' }); panel.focus({ preventScroll: true }); });
    playBtn.addEventListener('click', function () { if (playTimer) stopPlay(); else { if (sel) pick(null); play(900); } });
    search.addEventListener('input', function () {
      stopPlay(); query = search.value.trim().toLowerCase(); trail = []; setLens('all');
      if (sel) pick(null);
      arrange(); showPanel();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && inView && (sel || query)) { e.preventDefault(); back(); } });
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('hashchange', fromHash);
    var timer;
    new ResizeObserver(function () { clearTimeout(timer); timer = setTimeout(resize, 120); }).observe(stage);
  }

  function resize() {
    var w = stage.clientWidth; if (!w) return;
    wide = window.innerWidth > 1000; tall = w < 640;
    stage.classList.toggle('is-tall', tall);
    var h = stage.clientHeight, d = Math.min(2.5, window.devicePixelRatio || 1);
    if (w === W && h === H && d === dpr) return;
    W = w; H = h; dpr = d; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    userZoom = false; layout(); arrange();
    cam.x = cam.tx; cam.y = cam.ty; cam.k = cam.tk; cam.free = cam.tfree;
  }

  function controls() {
    var most = 0, counts = {};
    papers.forEach(function (p) { counts[p.year] = (counts[p.year] || 0) + 1; most = Math.max(most, counts[p.year]); });
    years.forEach(function (y) {
      var b = el('button'), bar = el('i'); b.type = 'button'; b.dataset.year = y;
      b.setAttribute('aria-label', 'Up to ' + y + ', ' + plural(counts[y] || 0, 'paper') + ' in ' + y);
      b.title = plural(counts[y] || 0, 'paper') + ' in ' + y;
      bar.style.height = (counts[y] || 0) / most * 48 + 'px';
      b.append(bar, el('span', '', y)); yearsBox.append(b);
    });
    $('.rmap-time').hidden = false;
    var listBox = $('.rmap-list-body');
    areas.forEach(function (a) {
      var d = el('div'); d.style.setProperty('--hue', a.color); d.append(el('h3', '', a.label));
      a.topics.slice().sort(function (p, q) { return q.papers.length - p.papers.length; }).forEach(function (t) {
        var b = el('button', '', t.label); b.type = 'button'; b.dataset.id = t.id; b.append(el('small', '', t.papers.length)); d.append(b);
      });
      listBox.append(d);
    });
  }
  function fromHash() {
    var m = /^#map\/(.+)$/.exec(location.hash), n = m && byId[decodeURIComponent(m[1])];
    if (n) { trail = []; pick(n, { back: true }); }
    return !!n;
  }

  /* ---------- start ---------- */

  function start(data) {
    build(data); controls(); ready = true; status.textContent = '';
    setYear(cut, true); resize(); listen();
    if (/^#map\//.test(location.hash) && fromHash()) { root.scrollIntoView(); }
    else if (!calm) {
      // Opens by growing through the years once, when most of the map is on screen.
      setYear(years[0]);
      new IntersectionObserver(function (es, o) {
        if (!es[es.length - 1].isIntersecting) return;
        o.disconnect();
        if (!sel && !query && lens === 'all' && !playTimer && cut === years[0]) play(300);
      }, { threshold: 0.35 }).observe(stage);
    }
    new IntersectionObserver(function (es) { inView = es[es.length - 1].isIntersecting; last = performance.now(); wake(); }).observe(stage);
  }
  var asked = false;
  function load() {
    if (asked) return; asked = true;
    fetch(root.dataset.src).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(start).catch(function (e) {
      console.error(e);
      status.textContent = 'The map could not be loaded. Reload the page, or browse the Publications page.';
    });
  }
  if (/^#map\//.test(location.hash)) load();
  else new IntersectionObserver(function (es, o) { if (es[es.length - 1].isIntersecting) { o.disconnect(); load(); } }, { rootMargin: '600px' }).observe(root);

  window.__researchMap = { nodes: function () { return areas.concat(topics, papers, projects); }, get sel() { return sel; }, get unit() { return unit; } };
})();
