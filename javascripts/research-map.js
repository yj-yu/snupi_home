/*
 * Research map on the About Us page, and its small version on Home.
 *
 * Reads research-map.json (built by Jekyll from _publications and
 * _data/research_map.yml) and draws it. Every paper is a star.
 * Nobody assigns papers to clusters: cluster() finds them from shared topics, so
 * they change by themselves as papers are added. Topic words sized by paper count
 * sit around each cluster, and lines join papers that share topics. Picking a
 * cluster opens it: its papers ride two rings around a small 3D scene. Picking a topic
 * gathers its papers. The scenes live in research-map-3d.js, loaded once the map is near.
 *
 * Four layers keep it light. `land` (glow and contour lines) and `under` (words and their
 * lines) are painted only when something on them changes. research-map-3d.js draws the
 * stars and scenes straight on the GPU every frame. The canvas on top holds cards, painted
 * once each and then moved as pictures. Without WebGL the stars go on the top canvas.
 *
 * With data-mini (Home page) only the main clusters (`home` in the yml) stand in a loose
 * row, each with its first word, and their selected papers float past one at a time. It
 * only links to the full map, so it has no panel, search or zoom.
 */
(function () {
  'use strict';

  var root = document.querySelector('[data-research-map]');
  if (!root || !window.fetch || !window.Path2D) return;

  var $ = function (s) { return root.querySelector(s); };
  var stage = $('.rmap-stage'), canvas = $('.rmap-canvas'), ctx = canvas.getContext('2d'), over = ctx;
  var land = layer(), under = layer();
  var panel = $('.rmap-panel'), tip = $('.rmap-tip'), status = $('.rmap-status');
  var search = $('.rmap-search'), more = $('.rmap-more');
  var base = root.dataset.base || '', mini = 'mini' in root.dataset;
  var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var family = getComputedStyle(root).fontFamily;
  var INK = '#152746', PAGE = pageColor(); // the canvas is transparent, so the map sits on the page itself
  var turn = { y: 0, x: 0, vy: 0, vx: 0, spin: 0 }, bridges = [];

  var areas = [], topics = [], papers = [], projects = [], byId = {};
  // On a phone nothing can be pointed at, so a tapped word keeps the map in place and lights
  // its lines (`lit`), while its papers are listed below.
  var lit = null;
  var sel = null, trail = [], lens = 'all', query = '', hover = null;
  var W = 0, H = 0, dpr = 1, tall = false, wide = true, unit = 1;
  var cam = { x: 0, y: 0, k: 1, free: 0, tx: 0, ty: 0, tk: 1, tfree: 0 };
  var contours = [], fieldDirty = true, ground = 1, glow = null;
  var ready = false, inView = false, frame = 0, last = 0, userZoom = false;

  function layer() {
    var c = document.createElement('canvas'); c.className = 'rmap-layer'; c.setAttribute('aria-hidden', 'true');
    stage.insertBefore(c, canvas); return c.getContext('2d');
  }
  function pageColor() {
    for (var e = root; e; e = e.parentElement) { var c = getComputedStyle(e).backgroundColor; if (c && c !== 'transparent' && !/, 0\)$/.test(c)) return c; }
    return '#fff';
  }

  /* ---------- data ---------- */

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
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
    function notes(title) {
      var hit = (data.selected || []).filter(function (s) { return title.toLowerCase().indexOf(s.paper.toLowerCase()) === 0; })[0];
      return hit ? hit.why : '';
    }
    // The same title can be listed twice (preprint and accepted paper): keep the newest.
    var seen = {};
    data.papers.forEach(function (p) { seen[p.t.toLowerCase().replace(/[^a-z0-9]/g, '')] = p; });
    papers = Object.keys(seen).map(function (k) {
      var p = seen[k];
      return node('paper', {
        id: 'paper-' + p.t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).replace(/-$/, ''),
        title: p.t, short: shortName(p.t), year: p.y, venue: p.v.replace(/\s*\((oral|outstanding|best paper|spotlight)\)/i, ''), award: award(p.v), note: notes(p.t),
        img: p.i, keys: (p.k || []).map(function (s) { return String(s).toLowerCase(); }),
        authors: p.a || [], count: p.n, links: p.l || [], topics: []
      });
    });
    papers.sort(function (a, b) { return b.year - a.year; });
    papers.forEach(function (p) { byId[p.id] = p; p.mark = p.award || p.note; });

    var starting = data.starting || [];
    data.topics.forEach(function (t) {
      var keys = (t.keywords || []).map(function (s) { return s.toLowerCase(); });
      var names = (t.papers || []).map(function (s) { return s.toLowerCase(); });
      var mine = papers.filter(function (p) {
        var title = p.title.toLowerCase();
        return names.some(function (s) { return title.indexOf(s) === 0; }) || p.keys.some(function (k) { return keys.indexOf(k) >= 0; });
      });
      if (!mine.length && !starting.some(function (s) { return s.topics.indexOf(t.id) >= 0; })) return;
      var n = node('topic', { id: t.id, label: t.label, broad: !!t.broad, lead: !!t.lead, host: t.host, bring: t.bring || [], papers: mine, projects: [], near: [] });
      mine.forEach(function (p) { p.topics.push(n); });
      topics.push(n); byId[n.id] = n;
    });
    var found = cluster();
    // A topic with a host names the host's cluster and brings its own papers along.
    topics.forEach(function (t) {
      if (!t.host || !byId[t.host]) return;
      var sizes = found.map(function (g) { return g.filter(function (p) { return byId[t.host].papers.indexOf(p) >= 0; }).length; }), to = found[sizes.indexOf(Math.max.apply(null, sizes))];
      t.papers.forEach(function (p) {
        if (to.indexOf(p) >= 0 || !t.bring.some(function (s) { return p.title.indexOf(s) === 0; })) return;
        found.forEach(function (g) { var i = g.indexOf(p); if (i >= 0) g.splice(i, 1); }); to.push(p);
      });
      t.seat = to; t.broad = false;
    });
    starting.forEach(addStarting);
    topics.forEach(function (t) {
      t.near = topics.filter(function (o) { return o !== t; }).map(function (o) {
        return { t: o, n: o.papers.filter(function (p) { return t.papers.indexOf(p) >= 0; }).length };
      }).filter(function (o) { return o.n > 0; }).sort(function (a, b) { return b.n / Math.sqrt(b.t.papers.length) - a.n / Math.sqrt(a.t.papers.length); });
    });
    areas = found.map(function (mine, i) {
      var a = node('area', { color: HUES[i % HUES.length], glow: BRIGHT[i % HUES.length], topics: [], papers: mine, links: [] });
      mine.forEach(function (p) { p.area = a; p.color = a.color; });
      return a;
    });
    topics.forEach(function (t) {
      if (t.home) return;
      // A topic word stands by the cluster that holds most of its papers.
      var n = areas.map(function (a) { return t.papers.filter(function (p) { return p.area === a; }).length; });
      t.area = areas[t.seat ? found.indexOf(t.seat) : n.indexOf(Math.max.apply(null, n))]; t.color = t.area.color;
      t.core = Math.pow(Math.max.apply(null, n), 2) / t.papers.length * (t.broad ? 0.3 : 1);
      t.area.topics.push(t);
    });
    starting.forEach(function (s, i) {
      var mine = papers.filter(function (p) { return p.start === s; }), a = node('area', { color: HUES[(found.length + i) % HUES.length], glow: BRIGHT[(found.length + i) % HUES.length], topics: topics.filter(function (t) { return t.home === s; }), papers: mine, links: [], start: s });
      mine.forEach(function (p) { p.area = a; p.color = a.color; });
      a.topics.forEach(function (t) { t.area = a; t.color = a.color; t.core = t.papers.length; });
      areas.push(a);
    });
    // A direction that is only starting: its experimental projects are its first stars.
    function addStarting(s) {
      s.topics.forEach(function (id) { if (byId[id]) byId[id].home = s; });
      s.projects.forEach(function (x) {
        var p = node('paper', { id: 'project-' + x.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title: x.title, short: x.title, year: 0, venue: '', award: '', note: '', mark: '', img: x.image, about: x.about, keys: [], authors: [], count: 0, links: [{ title: 'Open the project', url: x.url }], topics: [], start: s });
        x.topics.forEach(function (id) { if (byId[id]) { p.topics.push(byId[id]); byId[id].papers.unshift(p); } });
        papers.push(p); byId[p.id] = p;
      });
    }
    areas.forEach(function (a) {
      // In words, a cluster is called by the two topics most its own.
      a.topics.sort(function (p, q) { return q.lead - p.lead || q.core - p.core; });
      a.label = a.topics.filter(function (t) { return !t.broad; }).slice(0, 2).map(function (t, i) { return i && !/^[A-Z]{2}/.test(t.label) ? t.label.charAt(0).toLowerCase() + t.label.slice(1) : t.label; }).join(' and ') || 'Other papers';
      if (a.start) a.label = a.start.label;
      else if (a.topics[0] && a.topics[0].seat) a.label = a.topics[0].label;
      a.topics.slice().sort(function (p, q) { return q.papers.length - p.papers.length; }).forEach(function (t, i, l) { t.rank = i / l.length; t.out = 0; t.n = Math.max(1, t.broad ? Math.round(t.papers.length * 0.35) : t.papers.length); });
      var lead = a.topics[0];
      if (lead && lead.lead) {
        lead.n = Math.max.apply(null, a.topics.map(function (t) { return t.n; }));
        a.topics.forEach(function (t) { if (t !== lead) t.n = Math.min(t.n, Math.max(1, Math.round(lead.n * 0.6))); });
      }
      a.id = 'cluster-' + (a.topics.length ? a.topics[0].id : 'other'); byId[a.id] = a;
    });
    // Each cluster gets the 3D scene of the topic that is most its own.
    var free = (data.scenes || []).slice();
    areas.forEach(function (a) {
      if (a.start) { a.scene = { id: a.start.scene }; return; }
      a.topics.some(function (t) {
        var mine = free.filter(function (s) { return s.topics.indexOf(t.id) >= 0; })[0];
        if (mine) { a.scene = mine; free.splice(free.indexOf(mine), 1); }
        return !!mine;
      });
    });
    areas.forEach(constellation);
    // Clusters that share the most topics are joined by a faint arc.
    areas.forEach(function (a, i) {
      areas.slice(i + 1).forEach(function (b) {
        var n = 0;
        a.papers.concat(b.papers).forEach(function (p) { var other = p.area === a ? b : a; if (p.topics.some(function (t) { return t.area === other; })) n++; });
        if (n > 2) bridges.push({ a: a, b: b, n: n });
      });
    });
    projects = data.projects.map(function (p, i) {
      var n = node('project', { id: 'project-' + (i + 1), title: p.title, partner: p.partner, type: p.kind === 'grants' ? 'Grant' : 'Industry collaboration', logo: p.logo, topics: (p.topics || []).map(function (id) { return byId[id]; }).filter(Boolean) });
      n.topics.forEach(function (t) { t.projects.push(n); });
      n.color = n.topics.length ? n.topics[0].color : INK;
      byId[n.id] = n;
      return n;
    });
  }

  function kin(p, q) {
    return p.topics.reduce(function (s, t) { return s + (q.topics.indexOf(t) >= 0 ? (t.broad ? 0.15 : 1) / Math.sqrt(t.papers.length) : 0); }, 0);
  }

  // Groups papers so that links inside groups are stronger than chance would give
  // (modularity). Tries several orders with a fixed random seed and keeps the best,
  // so everybody sees the same clusters. FINE above 1 gives more, smaller clusters.
  var FINE = 1.3, 
    // Deep tones for words, their bright partners for light and the 3D scenes.
    HUES = ['#1f62d0', '#946200', '#c4461a', '#0b7d58', '#c0345a', '#0a7690', '#6448d0', '#ab2f8c', '#5a7410', '#4a6288'],
    BRIGHT = ['#3f8dff', '#ffbf2e', '#ff7d47', '#2ecb94', '#ff7c92', '#30bfda', '#8d78ff', '#f069c6', '#9fcb2b', '#8cabd6'];
  function cluster() {
    var n = papers.length, S = [], deg = new Float64Array(n), all = 0, best = null, seed = 7, i, j;
    var size = papers.map(function (p) { return Math.sqrt(p.topics.reduce(function (s, t) { return s + (t.broad ? 0.0225 : 1) / Math.sqrt(t.papers.length); }, 0)) || 1; });
    papers.forEach(function (p, i) {
      S.push(new Float64Array(n));
      papers.forEach(function (q, j) {
        if (i === j) return;
        var v = p.topics.reduce(function (s, t) { return s + (q.topics.indexOf(t) >= 0 ? (t.broad ? 0.0225 : 1) / Math.sqrt(t.papers.length) : 0); }, 0) / size[i] / size[j];
        S[i][j] = v; deg[i] += v; all += v;
      });
    });
    if (!all) return [papers.slice()];
    function random() { seed = seed * 16807 % 2147483647; return seed / 2147483647; }
    function settle(lab, order, sum) {
      for (var r = 0, moved = 1; r < 30 && moved; r++) {
        moved = 0;
        for (var q = 0; q < n; q++) {
          var i = order[q], e = new Float64Array(n), row = S[i], from = lab[i], to = from;
          for (var j = 0; j < n; j++) e[lab[j]] += row[j];
          sum[from] -= deg[i];
          var top = e[from] - FINE * deg[i] * sum[from] / all;
          for (var c = 0; c < n; c++) {
            if (!e[c]) continue;
            var gain = e[c] - FINE * deg[i] * sum[c] / all;
            if (gain > top + 1e-9) { top = gain; to = c; }
          }
          sum[to] += deg[i]; lab[i] = to;
          if (to !== from) moved++;
        }
      }
    }
    function join(lab, sum) {
      var ids = lab.filter(function (l, i) { return lab.indexOf(l) === i; }), at = {}, m = ids.length, E = new Float64Array(m * m), top = 1e-9, x = -1, y = -1, i, j;
      ids.forEach(function (l, i) { at[l] = i; });
      for (i = 0; i < n; i++) for (j = 0; j < n; j++) E[at[lab[i]] * m + at[lab[j]]] += S[i][j];
      for (i = 0; i < m; i++) for (j = i + 1; j < m; j++) { var v = E[i * m + j] - FINE * sum[ids[i]] * sum[ids[j]] / all; if (v > top) { top = v; x = ids[i]; y = ids[j]; } }
      if (x < 0) return false;
      for (i = 0; i < n; i++) if (lab[i] === y) lab[i] = x;
      sum[x] += sum[y]; sum[y] = 0;
      return true;
    }
    for (var t = 0; t < 16; t++) {
      var lab = papers.map(function (p, i) { return i; }), order = lab.slice(), sum = Float64Array.from(deg), q = 0;
      for (i = n - 1; i; i--) { j = Math.floor(random() * (i + 1)); var o = order[i]; order[i] = order[j]; order[j] = o; }
      settle(lab, order, sum); while (join(lab, sum)) settle(lab, order, sum);
      for (i = 0; i < n; i++) for (j = 0; j < n; j++) if (lab[i] === lab[j] && i !== j) q += S[i][j] - FINE * deg[i] * deg[j] / all;
      if (!best || q > best.q + 1e-9) best = { q: q, lab: lab, t: t };
    }
    var groups = {};
    best.lab.forEach(function (l, i) { (groups[l] = groups[l] || []).push(i); });
    groups = Object.keys(groups).map(function (l) { return groups[l]; }).sort(function (a, b) { return b.length - a.length || a[0] - b[0]; });
    // Two or three papers are not a cluster yet: they join the one closest to them.
    while (groups.length > 1 && groups[groups.length - 1].length < 4) {
      var few = groups.pop(), near = groups.map(function (g) {
        return few.reduce(function (s, i) { return s + g.reduce(function (u, j) { return u + S[i][j]; }, 0); }, 0) / Math.sqrt(g.length);
      });
      var host = groups[near.indexOf(Math.max.apply(null, near))]; few.forEach(function (i) { host.push(i); });
    }
    return groups.sort(function (a, b) { return b.length - a.length || a[0] - b[0]; }).map(function (g) { return g.map(function (i) { return papers[i]; }); });
  }

  // Join each cluster's papers into one constellation through the strongest shared topics.
  function constellation(a) {
    var inside = [], rest = a.papers.slice();
    if (rest.length) inside.push(rest.shift());
    while (rest.length) {
      var best = -1, from = null, to = null;
      inside.forEach(function (p) { rest.forEach(function (q) { var k = kin(p, q); if (k > best) { best = k; from = p; to = q; } }); });
      if (best > 0) a.links.push([from, to]);
      inside.push(to); rest.splice(rest.indexOf(to), 1);
    }
    // Then a net: every paper also reaches its closest relatives, up to three lines each.
    var ends = new Map(), pairs = [];
    function add(p) { ends.set(p, (ends.get(p) || 0) + 1); }
    a.links.forEach(function (l) { add(l[0]); add(l[1]); });
    a.papers.forEach(function (p, i) { a.papers.slice(i + 1).forEach(function (q) { var k = kin(p, q); if (k > 0 && !a.links.some(function (l) { return l.indexOf(p) >= 0 && l.indexOf(q) >= 0; })) pairs.push([p, q, k]); }); });
    pairs.sort(function (x, y) { return y[2] - x[2]; }).forEach(function (l) { if ((ends.get(l[0]) || 0) < 3 && (ends.get(l[1]) || 0) < 3) { a.links.push(l); add(l[0]); add(l[1]); } });
  }

  /* ---------- layout ---------- */

  function setFont(px, weight) { ctx.font = weight + ' ' + px.toFixed(2) + 'px ' + family; }
  function sizeFor(n) { return n ? (tall ? 8.6 + 1.9 * Math.sqrt(n) : 10.5 + 3.3 * Math.sqrt(n)) * unit : 0; }
  function weightFor(n) { return n >= 5 ? 700 : 600; }

  // Clusters stand in loose rows, the related ones next to each other, each with room
  // for its papers and words.
  function spots() {
    var n = areas.length, rows = tall ? Math.ceil(n / 2) : n > 6 ? 3 : n > 3 ? 2 : 1, plan = [], i, j;
    for (i = 0; i < rows; i++) plan.push(Math.floor(n / rows));
    // Extra clusters go to the outer rows first, so the rows interlock.
    for (i = 0; i < n % rows; i++) plan[i % 2 ? rows - 1 - (i >> 1) : i >> 1]++;
    var need = areas.map(function (a) { return 26 + a.papers.length * 1.1 + a.topics.reduce(function (s, t) { return s + 2.2 + t.papers.length * 0.35; }, 0); });
    function seat(order) {
      var at = [], k = 0, total = need.reduce(function (s, v) { return s + v; }, 0), tops = plan.map(function (c) { var s = 0; for (var q = 0; q < c; q++) s += need[order[k++]]; return s; }), y = 0;
      k = 0;
      plan.forEach(function (c, r) {
        var x = 0, h = 0.45 * tops[r] / total + 0.55 / rows;
        for (var q = 0; q < c; q++) {
          var w = 0.6 * need[order[k]] / tops[r] + 0.4 / c;
          at[order[k++]] = [x + w / 2, y + h / 2 + (c > 1 ? (q % 2 ? 0.012 : -0.012) : 0)]; x += w;
        }
        y += h;
      });
      var cost = plan.reduce(function (s, c, r) { return s + Math.pow(tops[r] / total - 1 / rows, 2) * 160; }, 0);
      bridges.forEach(function (b) { var p = at[areas.indexOf(b.a)], q = at[areas.indexOf(b.b)]; cost += b.n * Math.hypot((p[0] - q[0]) * W, (p[1] - q[1]) * H) / Math.max(W, H) * 0.35; });
      return { at: at, cost: cost };
    }
    var order = areas.map(function (a, i) { return i; }), best = seat(order), better = true;
    while (better) {
      better = false;
      for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
        var o = order.slice(); o[i] = order[j]; o[j] = order[i];
        var s = seat(o); if (s.cost < best.cost - 1e-9) { best = s; order = o; better = true; }
      }
    }
    return best.at;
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

  // The small version: main clusters in a loose row, up and down in turn, and in the free
  // place across from each one a paper floats. On phones each cluster has its own row.
  function garland() {
    var n = areas.length, cw = tall ? W / 2 : W / n, ch = tall ? (H - 14) / n : H, px = tall ? 13 : W < 900 ? 13 : 15;
    unit = 1;
    areas.forEach(function (a, i) {
      var t = a.topics[0], odd = i % 2;
      a.off = i >= n;
      a.R = tall ? Math.min(cw * 0.42, (ch - 26) / 2.3) : Math.min(cw * 0.4, H * 0.235);
      if (tall) { a.x = cw * (odd ? 1.5 : 0.5); a.y = (Math.min(i, n - 1) + 0.5) * ch - 10; a.fx = W - a.x; a.fy = a.y + 8; }
      else { a.x = (i + 0.5) * cw; a.y = odd ? H - a.R * 1.2 - 34 : a.R * 1.2 + 4; a.fx = a.x + (odd ? -8 : 8); a.fy = odd ? (a.y - a.R) / 2 + 4 : (a.y + a.R * 1.2 + 26 + H) / 2 - 4; }
      a.fw = tall ? Math.min(150, cw * 0.86) : Math.min(148, cw * 0.84);
      var side = a.fw / 2 + (tall ? 10 : 16); a.fx = Math.max(side, Math.min(W - side, a.fx));
      if (!t) return;
      setFont(px, 700);
      // A long name takes two lines.
      var room = cw * 0.98, words = t.label.split(' ');
      t.two = null;
      if (ctx.measureText(t.label).width > room && words.length > 1) { var last = words.pop(); t.two = [words.join(' '), last]; if (!tall && !odd) { a.fy += 4; a.fw *= 0.93; } }
      t.px = px * Math.min(1, room / ctx.measureText(t.two ? t.two[0] : t.label).width);
      t.x = a.x; t.y = a.y + a.R * 1.16 + (tall ? 8 : 12);
    });
  }
  // Each cluster sends out its selected papers one after another; a paper leaves its star,
  // floats for a while and returns.
  var SHOW = 7;
  function float(now) {
    areas.forEach(function (a, i) {
      if (a.off || !a.float.length) return;
      if (a.born < 1) return;
      var time = calm ? 0 : now / 1000, turnNo = Math.floor((time + i * SHOW / areas.length) / SHOW), p = a.float[turnNo % a.float.length];
      if (hover && hover === a.out) p = hover; // stay while someone reads it
      if (a.out !== p) { if (a.out) { a.out.tc = 0; a.out.tb = 0; } a.out = p; p.tc = 1; p.tcw = a.fw; p.tch = a.fw * 0.72; p.tb = 1; p.bx = a.x - W / 2; p.by = a.y - H / 2; }
      p.ta = 1; p.tcw = a.fw; p.tch = a.fw * 0.72; p.tc = 1; p.tb = 1;
      p.tbx = a.fx - W / 2 + (calm ? 0 : Math.sin(time * 0.5 + i * 2.1) * (tall ? 6 : 12)); p.tby = a.fy - H / 2 + (calm ? 0 : Math.sin(time * 0.72 + i * 1.3) * (tall ? 4 : 6));
      if (calm) { p.c = 1; p.b = 1; p.bx = p.tbx; p.by = p.tby; p.cw = p.tcw; p.ch = p.tch; p.a = 1; }
    });
  }

  // The words of a cluster are a constellation too: each has a star at the end that faces
  // the scene, and the shortest lines join them, keeping clear of the scene and the words.
  function wordStars(a) {
    var list = a.topics.filter(function (t) { return t.box; }), inside = list.slice(0, 1), rest = list.slice(1);
    list.forEach(function (t) { t.ox = t.side * (t.box.w - t.dot) / 2 + t.side * (t.dot - 3); });
    a.lines = [];
    function cost(p, q) {
      var x1 = p.x + p.ox, y1 = p.y, x2 = q.x + q.ox, y2 = q.y, c = Math.hypot(x2 - x1, y2 - y1), over = 0;
      for (var k = 1; k < 16; k++) {
        var x = x1 + (x2 - x1) * k / 16, y = y1 + (y2 - y1) * k / 16;
        if (Math.hypot(x - a.x, y - a.y) < a.R * 0.95) over += 14;
        if (topics.some(function (t) { return t.box && Math.abs(x - t.x) < (t.box.w - t.dot) / 2 && Math.abs(y - t.y) < t.box.h / 2; })) over += 30;
      }
      return c + over - Math.min(30, kinWords(p, q) * 10);
    }
    while (rest.length) {
      var best = 1e9, from, to;
      inside.forEach(function (p) { rest.forEach(function (q) { var c = cost(p, q); if (c < best) { best = c; from = p; to = q; } }); });
      a.lines.push([from, to]); inside.push(to); rest.splice(rest.indexOf(to), 1);
    }
  }
  // Words that share papers are joined as well, inside a cluster and across clusters. The
  // more papers they share, the stronger the line. The weakest ones wait until a word is
  // pointed at, so that the map stays calm.
  var webs = [];
  function wordWebs() {
    var list = topics.filter(function (t) { return t.box; }), far = new Map();
    webs = [];
    list.forEach(function (p, i) {
      list.slice(i + 1).forEach(function (q) {
        var n = kinWords(p, q), home = p.area === q.area;
        if (!n || home && p.area.lines.some(function (l) { return l.indexOf(p) >= 0 && l.indexOf(q) >= 0; })) return;
        webs.push({ p: p, q: q, n: n, home: home, faint: !home && n < 2, d: Math.hypot(p.x - q.x, p.y - q.y) });
      });
    });
    // Every word keeps at least one line to another cluster, where a paper makes one.
    webs.sort(function (x, y) { return y.n - x.n || x.d - y.d; }).forEach(function (l) {
      if (l.home) return;
      var p = far.get(l.p) || 0, q = far.get(l.q) || 0;
      if (l.faint && (!p || !q || p < 2 && q < 2)) l.faint = false;
      if (!l.faint) { far.set(l.p, p + 1); far.set(l.q, q + 1); }
    });
  }
  function kinWords(p, q) { return p.papers.filter(function (x) { return q.papers.indexOf(x) >= 0; }).length; }

  function layout() {
    var s = mini ? garland() : spots(), tries = 0, left = mini ? 0 : 1, taken;
    if (!mini) unit = tall ? Math.max(0.9, W / 390) * 1.12 : Math.min(1.3, 1.16 * Math.sqrt(W * H / (1240 * 740)));
    while (left && tries < 14) {
      taken = [{ x: tall ? 90 : 75, y: H - 30, w: tall ? 180 : 150, h: 60 }]; left = 0; // the zoom buttons
      areas.forEach(function (a, i) {
        a.R = (tall ? 29 : 52) * unit * Math.pow(Math.max(6, a.papers.length), 0.19);
        var m = a.R * 1.12 + 10, down = m + (tall ? 18 : 24);
        a.x = Math.max(m, Math.min(W - m, s[i][0] * W)); a.y = Math.max(down, Math.min(H - down, s[i][1] * H));
        taken.push({ x: a.x, y: a.y, w: a.R * 2.05, h: a.R * 2.1 });
      });
      // Words take the free place closest to their cluster, the biggest words first.
      topics.slice().sort(function (p, q) { return q.n - p.n; }).forEach(function (t) {
        var px = sizeFor(t.n), at = seatWord(t, px); if (at) { t.side = at.x < t.area.x ? 1 : -1; t.x = at.x - t.side * at.dot / 2; t.y = at.y; t.dot = at.dot; t.box = at; taken.push(at); } else left++;
      });
      if (left) unit *= 0.96;
      tries++;
    }
    function seatWord(t, px) {
      setFont(px, weightFor(t.n));
      var dot = 7 + px * 0.3, w = ctx.measureText(t.label).width + dot, h = px * 1.1, a = t.area, best = null, gap = tall ? 5 : 9, edge = tall ? 8 : 18;
      for (var k = 0; k < 64; k++) {
        var g = k / 64 * Math.PI * 2, cx = Math.cos(g), cy = Math.sin(g);
        for (var step = 0; step < 16; step++) {
          var d = a.R * 1.04 + step * (tall ? 7 : 11), x = a.x + cx * (d + w * 0.5 * Math.abs(cx)), y = a.y + cy * (d + h * 0.5);
          if (x - w / 2 < edge || x + w / 2 > W - edge || y - h / 2 < edge || y + h / 2 > H - edge) continue;
          if (taken.some(function (o) { return Math.abs(o.x - x) < (o.w + w) / 2 + gap && Math.abs(o.y - y) < (o.h + h) / 2 + gap * 0.45; })) continue;
          // Words nearer to another cluster than to their own would mislead.
          var own = Math.hypot(x - a.x, y - a.y), stray = areas.some(function (o) { return o !== a && Math.hypot(x - o.x, y - o.y) < own * 1.12; });
          var cost = d + Math.abs(cx) * 10 + (stray ? 90 : 0) - Math.abs(cy) * (tall ? 4 : 0);
          if (!best || cost < best.cost) best = { cost: cost, x: x, y: y, w: w, h: h, dot: dot };
          break;
        }
      }
      return best;
    }

    if (!mini) { areas.forEach(wordStars); wordWebs(); }
    // Each cluster is a ball of stars: linked papers pull together, all keep a distance.
    areas.forEach(function (a) {
      var n = a.papers.length;
      a.papers.forEach(function (p, i) {
        var y = n > 1 ? 1 - 2 * (i + 0.5) / n : 0, r = Math.sqrt(1 - y * y), g = i * 2.39996, f = 0.9;
        p.dx = Math.cos(g) * r; p.dy = y; p.dz = Math.sin(g) * r;
        // In the open cluster the papers ride one ring above and one below the scene.
        var two = n > 6, low = two ? i % 2 : 1, ring = two ? (low ? n >> 1 : n - (n >> 1)) : n, h = (two ? i >> 1 : i) / ring * Math.PI * 2 + low * Math.PI / ring;
        p.ux = Math.cos(h); p.uz = Math.sin(h); p.uy = low ? 0.8 : -0.8;
        p.dx *= f; p.dy *= f; p.dz *= f;
        p.r = (mini ? 1.3 : tall ? 1.9 : 2.8) * (p.mark ? 1.3 : 1); p.phase = i * 1.7;
      });
      var want = 1.5 / Math.pow(Math.max(2, n), 1 / 3);
      for (var k = 0; k < 90; k++) {
        a.links.forEach(function (l) { nudge(l[0], l[1], 0.06, want, true); });
        a.papers.forEach(function (p, i) { for (var j = i + 1; j < n; j++) nudge(p, a.papers[j], 0.5, want, false); });
        a.papers.forEach(function (p) { var d = Math.hypot(p.dx, p.dy, p.dz) || 1, to = 0.84 + 0.05 * (p.phase % 4); p.dx *= to / d; p.dy *= to / d; p.dz *= to / d; });
      }
      a.papers.forEach(function (p) { p.x = a.x + p.dx * a.R; p.y = a.y + p.dy * a.R; });
    });
    function nudge(p, q, f, want, pull) {
      var x = q.dx - p.dx, y = q.dy - p.dy, z = q.dz - p.dz, d = Math.hypot(x, y, z) || 0.01;
      if (pull ? d < want : d > want) return;
      var m = (d - want) / d * f * 0.5; p.dx += x * m; p.dy += y * m; p.dz += z * m; q.dx -= x * m; q.dy -= y * m; q.dz -= z * m;
    }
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
  var LEVELS = [0.16, 0.36, 0.62, 0.95, 1.4, 2];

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
      drop(a.x, a.y, a.R * 0.95, 1.5);
      a.topics.forEach(function (t) { drop(t.x - t.ts * 1.6, t.y, sg, 0.3); drop(t.x + t.ts * 1.6, t.y, sg, 0.3); });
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
    if (hover && hover.kind === 'area') hover.grow = 1.09;
    papers.forEach(function (p) { p.orb = false; });
    topics.forEach(function (t) { t.ts = t.px || sizeFor(t.n); });
    if (mini) all.forEach(function (n) { if ((n.area || n).off) n.ta = 0; });
    projects.forEach(function (p) { p.ta = 0; });
    ground = 1;

    var open = !!sel || !!query;
    cam.tfree = open && wide ? W - 388 : W;
    if (!userZoom || sel) { cam.tk = 1; cam.tx = W / 2; cam.ty = H / 2; }
    if (!sel && open && wide) cam.tk = cam.tfree / W;

    lit = tall && sel && sel.kind === 'topic' && sel.box ? sel : null;
    var mode = lit ? 'lit' : sel ? sel.kind : query ? 'query' : lens;
    if (mode === 'topic' || mode === 'paper' || mode === 'project') {
      all.forEach(function (n) { n.ta = n.kind === 'paper' ? n.ta * 0.16 : 0; });
      ground = 0.3;
      cam.tk = 1.55; cam.tx = sel.x; cam.ty = sel.y;
      sel.ta = 1; put(sel, 0, 0);
    }
    if (mode === 'topic') {
      sel.grow = Math.max(1, Math.min(1.5, (tall ? 24 : 38) / (sel.ts || 20)));
      setFont(sel.ts * sel.grow, 700);
      var word = ctx.measureText(sel.label).width, scale = Math.min(1, cam.tfree * 0.5 / word);
      sel.grow *= scale;
      var mine = sel.papers;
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
      // The cluster opens: its scene grows in the middle and the papers circle it.
      all.forEach(function (n) { n.ta = n.kind === 'paper' && n.area !== sel ? 0.12 : 0; });
      ground = 0.35; sel.ta = 1; sel.tb = 1; sel.tbx = 0; sel.tby = -H / 2 + (tall ? 30 : 38);
      cam.tk = 2.1; cam.tx = sel.x; cam.ty = sel.y;
      var each = Math.ceil(sel.papers.length / (sel.papers.length > 6 ? 2 : 1)), size = Math.max(tall ? 74 : 104, Math.min(tall ? 112 : 158, cam.tfree * 2.1 / each));
      sel.papers.forEach(function (p) { p.ta = 1; p.tb = 1; p.orb = true; p.tc = 1; p.tcw = size; p.tch = size / 1.5; });
    } else if (mode === 'query') {
      all.forEach(function (n) {
        var hit = matches(n) || (n.kind === 'paper' && n.topics.some(matches));
        if (n.kind === 'project') return;
        if (!hit) n.ta *= n.kind === 'paper' ? 0.15 : n.kind === 'area' ? 0.4 : 0.12;
      });
    } else if (mode === 'selected' || mode === 'projects') {
      var set = mode === 'selected' ? papers.filter(function (p) { return p.mark; }) : projects.concat(papers.filter(function (p) { return p.start; }));
      all.forEach(function (n) { n.ta *= n.kind === 'topic' ? 0.2 : n.kind === 'paper' ? 0.2 : n.kind === 'area' ? 0.6 : 1; });
      set.forEach(function (n) { n.ta = 1; if (mode === 'projects') n.topics.forEach(function (t) { t.ta = 0.85; }); });
      gather(set, null, { home: true, share: tall ? 0.4 : 0.36, max: 146, gap: tall ? 7 : 14 });
    }
    if (lit) spotlight(all, lit);
    else if (!mini && hover && !hover.tb && (mode === 'all' || mode === 'query')) spotlight(all, hover);
    canvas.style.touchAction = userZoom && !sel ? 'none' : 'pan-y';
    if (calm) snap(all);
    wake();
  }

  function spotlight(all, on) {
    var keep = [on];
    if (on.kind === 'topic') keep = keep.concat(on.papers, on.near.map(function (o) { return o.t; }));
    if (on.kind === 'paper') keep = keep.concat(on.topics);
    if (on.kind === 'area') keep = keep.concat(on.topics, on.papers);
    all.forEach(function (n) {
      if (keep.indexOf(n) < 0) n.ta = Math.min(n.ta, n.kind === 'area' ? 0.35 : 0.13);
      else if (on.kind === 'topic' && n.kind === 'topic' && n !== on) n.ta = Math.min(n.ta, 0.62);
    });
  }

  function snap(all) {
    all.forEach(function (n) { n.a = n.ta; n.b = n.tb; n.bx = n.tbx; n.by = n.tby; n.c = n.tc; n.cw = n.tcw; n.ch = n.tch; n.s = n.ts; n.w = n.tw; n.g = n.grow; });
    cam.x = cam.tx; cam.y = cam.ty; cam.k = cam.tk; cam.free = cam.tfree; cam.g = ground;
  }

  /* ---------- drawing ---------- */

  var pics = {}, loaded = 0;
  function picture(src) {
    var p = pics[src];
    if (p) return p;
    p = pics[src] = new Image();
    p.decoding = 'async';
    // Decoded away from the main thread, so a new picture never holds up a frame.
    p.onload = function () { var ok = function () { p.ok = 1; loaded++; wake(); }; p.decode ? p.decode().then(ok, ok) : ok(); };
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
    if (now - last < 11) { wake(); return; } // 60 frames a second are enough on faster screens
    var dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now; tune(dt);
    var fast = 1 - Math.exp(-dt * 9), mid = 1 - Math.exp(-dt * 6), busy = false, growing = false;
    if (cam.g === undefined) cam.g = 1;
    cam.tg = ground;
    ['x', 'y', 'free'].forEach(function (k) { busy = move(cam, k, 't' + k, mid, 0.05) || busy; });
    busy = move(cam, 'k', 'tk', mid, 0.0005) || busy;
    busy = move(cam, 'g', 'tg', mid, 0.004) || busy;
    if (!calm && !(hover && hover.kind === 'paper') && !turn.held) turn.spin += dt * (sel && sel.kind === 'area' ? 0.09 : 0.16);
    if (!turn.held) {
      turn.y += turn.vy * dt; turn.x += turn.vx * dt; turn.vy *= Math.exp(-dt * 2.6); turn.vx *= Math.exp(-dt * 2.6);
      if (!(sel && sel.kind === 'area')) turn.x *= Math.exp(-dt * 1.2);
      if (Math.abs(turn.vy) > 0.01) busy = true;
    }
    turn.x = Math.max(-0.9, Math.min(0.9, turn.x));
    if (sel && sel.kind === 'area') sel.papers.forEach(function (p) {
      spinTo(p, p.ux, p.uy, p.uz);
      p.tbx = p.vx * cam.tfree * 0.38; p.tby = 14 + p.uy * H * (tall ? 0.33 : 0.385) + (p.vy - p.uy) * H * 0.3 + p.vz * H * 0.045;
      if (p.b < 0.02) { p.bx = p.tbx; p.by = p.tby; }
    });
    if (mini) float(now);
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
      if (n.kind === 'topic') move(n, 's', 'ts', 1, 0.05);
      if (n.kind === 'paper') growing = move(n, 'w', 'tw', 1 - Math.exp(-dt * 2.6), 0.004) || growing;
    });
    areas.forEach(function (a) { if (a.arriving && a.born < 1) { a.born = Math.min(1, a.born + dt * 0.4); busy = true; } });
    // First the papers meet, then the scene stands up, then the words, the biggest first.
    topics.forEach(function (t) { t.out = calm ? 1 : Math.max(0, Math.min(1, ((t.area.born || 0) - 0.3 - 0.3 * t.rank) / 0.4)); });
    if (fieldDirty) { buildContours(); fieldDirty = false; seen.land = NaN; }
    draw(now);
    // The clusters keep turning while the map is in view. Skipped for reduced motion.
    if (busy || growing || waiting || !calm) wake();
  }
  function wake() { if (!frame && ready) frame = requestAnimationFrame(step); }

  // Turn a point of the unit ball by the current spin; vx, vy, vz face the viewer.
  function spinTo(n, x, y, z) {
    var g = turn.y + turn.spin, c = Math.cos(g), s = Math.sin(g), z1 = z * c - x * s, c2 = Math.cos(turn.x), s2 = Math.sin(turn.x);
    n.vx = x * c + z * s; n.vy = y * c2 - z1 * s2; n.vz = z1 * c2 + y * s2;
  }
  function place(n) {
    var e = ease(Math.max(0, Math.min(1, n.b))), cx = cam.free / 2, cy = H / 2, hx = n.x, hy = n.y;
    if (n.kind === 'topic' && n.out < 1) {
      // Words rise out of the middle of their cluster.
      var o = ease(n.out); hx = n.area.x + (hx - n.area.x) * o; hy = n.area.y + (hy - n.area.y) * o - Math.sin(o * Math.PI) * 14;
    }
    if (n.kind === 'paper') {
      if (!n.orb) spinTo(n, n.dx, n.dy, n.dz);
      var a = n.area, far = 1 + n.vz * 0.18, g = ease(Math.min(1, n.w));
      hx = a.x + n.vx * a.R * far; hy = a.y + n.vy * a.R * far;
      // Papers arrive from the middle of the sky the first time.
      if (g < 1) { var t = (1 - g) * 2.4; hx = W / 2 + (hx - W / 2) * g * Math.cos(t) - (hy - H / 2) * g * Math.sin(t); hy = H / 2 + (hy - H / 2) * g * Math.cos(t) + (n.x - W / 2) * g * Math.sin(t); }
      n.hx = hx; n.hy = hy;
    }
    var x = (hx - cam.x) * cam.k + cx, y = (hy - cam.y) * cam.k + cy;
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

  function halo(color) {
    // Soft round light, drawn once per colour and stamped for every star.
    glow = glow || {};
    if (glow[color]) return glow[color];
    var c = document.createElement('canvas'); c.width = c.height = 64;
    var g = c.getContext('2d'), l = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    l.addColorStop(0, color); l.addColorStop(0.18, color + '88'); l.addColorStop(0.5, color + '22'); l.addColorStop(1, color + '00');
    g.fillStyle = l; g.fillRect(0, 0, 64, 64);
    return (glow[color] = c);
  }
  function stamp(color, x, y, r, a) {
    if (a < 0.004) return;
    ctx.globalAlpha = Math.min(1, a); ctx.drawImage(halo(color), x - r, y - r, r * 2, r * 2);
  }

  // A cheap fingerprint of what a layer shows: the layer is painted again only when it changes.
  var seen = { land: NaN, under: NaN, over: NaN, crisp: false }, print = 0;
  function mix(v) { print = (Math.imul(print, 31) + Math.round((v || 0) * 200)) | 0; }
  function fresh(name) { if (seen[name] === print) return false; seen[name] = print; return true; }
  function begin(layer) {
    ctx = layer; ctx.setTransform(layer.ratio, 0, 0, layer.ratio, 0, 0);
    ctx.globalAlpha = 1; ctx.clearRect(0, 0, W, H); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  }

  function draw(now) {
    var gpu = solid && !solid.lost, zoomText = Math.pow(cam.k, 0.8);
    areas.forEach(place); topics.forEach(place); papers.forEach(place); projects.forEach(place);
    areas.forEach(function (a) { a.hw = a.hh = a.R * cam.k; });
    topics.forEach(function (t) {
      var born = Math.min(1, t.out * 1.6), px = t.s * (t.b > 0.01 ? t.g * t.b + zoomText * (1 - t.b) : zoomText);
      t.pxNow = px * (0.35 + 0.65 * ease(t.out)); t.on = t.pxNow < 1.5 ? 0 : t.a * born;
      t.hw = t.on < 0.01 ? 0 : t.label.length * t.pxNow * 0.27; t.hh = t.pxNow * 0.62;
    });
    papers.forEach(measure);

    drawLand(); drawUnder(now, gpu);
    if (gpu) compose(now); else waiting = false;
    drawOver(now, gpu);
  }

  function drawLand() {
    print = 7; [cam.x, cam.y, cam.k, cam.free, cam.g, sel && !lit ? 1 : 0].forEach(mix);
    areas.forEach(function (a) { mix(a.a); mix(a.b); mix(hover === a ? 1 : 0); });
    // While papers arrive the finished land only fades in, which costs no painting.
    var here = Math.round(papers.reduce(function (n, p) { return n + p.w; }, 0) / (papers.length || 1) * 100) / 100;
    if (here !== land.here) { land.here = here; land.canvas.style.opacity = here; }
    if (!fresh('land')) return;
    begin(land);
    ctx.save();
    ctx.translate(cam.free / 2, H / 2); ctx.scale(cam.k, cam.k); ctx.translate(-cam.x, -cam.y);
    areas.forEach(function (a) { stamp(a.glow, a.x, a.y, a.R * 3.4, 0.26 * cam.g * (sel && !lit ? 1 : 0.35 + 0.65 * a.a)); });
    contours.forEach(function (c) {
      var on = cam.g * (sel && !lit ? 0.8 : 0.35 + 0.65 * c.area.a);
      ctx.strokeStyle = c.color; ctx.lineWidth = 0.9 / cam.k;
      c.paths.forEach(function (p, i) { ctx.globalAlpha = (0.15 + i * 0.03) * on * (mini ? 0.5 : 0.42); ctx.stroke(p); });
    });
    ctx.restore();
    // The land fades out before the edge, so the map has no frame.
    var rim = mini ? 34 : tall ? 26 : 90;
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'destination-out';
    [[0, 0, rim, 0], [W, 0, W - rim, 0], [0, 0, 0, rim], [0, H, 0, H - rim]].forEach(function (q) {
      var g = ctx.createLinearGradient(q[0], q[1], q[2], q[3]); g.addColorStop(0, '#000'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(Math.min(q[0], q[2]), Math.min(q[1], q[3]), q[1] === q[3] ? rim : W, q[0] === q[2] ? rim : H);
    });
    ctx.globalCompositeOperation = 'source-over';
    bridges.forEach(function (l) {
      var on = Math.min(l.a.a, l.b.a) * (1 - Math.max(l.a.b, l.b.b));
      if (hover && hover.kind === 'area' && (l.a === hover || l.b === hover)) on = 4;
      ctx.strokeStyle = '#8fa8d8'; ctx.lineWidth = 0.5 + l.n * 0.09; ctx.globalAlpha = Math.min(0.6, 0.13 * on * (sel ? 0 : 1));
      if (ctx.globalAlpha > 0.004) curve(l.a, l.b, 0.12);
    });
  }

  function drawUnder(now, gpu) {
    var focus = sel && sel.kind !== 'area' ? sel : sel ? null : hover; if (focus && focus.kind === 'area') focus = null;
    var others = !focus ? [] : focus.kind === 'topic' ? (focus.a > 0.3 ? focus.papers : []) : focus.topics;
    var ring = papers.filter(function (n) { return n.orb && n.vz < 0 && n !== hover && n.c > 0.02 && n.a > 0.01; }), threads = !sel && !query && lens === 'projects' ? projects : [];
    print = 11; mix(cam.k); mix(gpu ? 1 : 0); mix(loaded);
    topics.forEach(function (t) { mix(t.on); if (t.on >= 0.01) { mix(t.sx); mix(t.sy); mix(t.pxNow); mix(t.b); mix(t === hover || t === lit ? 1 : 0); } });
    others.concat(ring, threads, focus || []).forEach(function (n) { mix(n.sx); mix(n.sy); mix(n.a); mix(n.c); });
    var moving = fresh('under');
    if (!moving && seen.crisp) return;
    seen.crisp = !moving;
    begin(under);
    // Threads from the topic or paper in focus to what belongs to it.
    others.forEach(function (o, i) {
      ctx.strokeStyle = focus.kind === 'topic' ? focus.color : o.color; ctx.lineWidth = 1.3;
      // On the open map a word's threads leave from its star, softer than its lines to other words.
      var home = (!sel || lit) && focus.kind === 'topic' && focus.box, at = home ? starAt(focus) : null;
      ctx.globalAlpha = (home ? 0.3 : 0.6) * Math.min(1, o.a * 1.1) * focus.a; if (ctx.globalAlpha > 0.01) curve(home ? { sx: at[0], sy: at[1] } : focus, o, i % 2 ? 0.14 : -0.14);
    });
    threads.forEach(function (p) {
      p.topics.forEach(function (t) { ctx.strokeStyle = t.color; ctx.lineWidth = 1.2; ctx.globalAlpha = 0.5 * p.a * p.c; if (ctx.globalAlpha > 0.01) curve(p, t, 0.1); });
    });
    if (!mini) wordLines();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    topics.forEach(function (t) {
      if (t.on < 0.01) return;
      var px = t.pxNow;
      setFont(px, weightFor(t.n) === 700 || t.b > 0.5 ? 700 : 600);
      // The pale edge around words is slow to paint, so it waits until they stand still.
      if (!moving || focus) { ctx.globalAlpha = t.on * 0.85; ctx.strokeStyle = PAGE; ctx.lineWidth = Math.max(3, px * 0.24); (t.two || [t.label]).forEach(function (s, i) { ctx.strokeText(s, t.sx, t.sy + i * px * 1.18); }); }
      ctx.globalAlpha = t.on * (t === hover || t === lit || t.b > 0.5 || t.n >= 5 ? 1 : 0.86); ctx.fillStyle = t.color; (t.two || [t.label]).forEach(function (s, i) { ctx.fillText(s, t.sx, t.sy + i * px * 1.18); });
      if ((t === hover || t === lit) && !t.tb) { var w = ctx.measureText(t.label).width; ctx.fillRect(t.sx - w / 2, t.sy + px * 0.6, w, Math.max(1.5, px * 0.07)); }
    });
    if (!mini && !gpu) topics.forEach(function (t, i) { wordStar(t, now, i); });
    ring.sort(function (a, b) { return a.vz - b.vz; }).forEach(card);
  }

  function drawOver(now, gpu) {
    var cards = papers.concat(projects).filter(function (n) { return n !== hover && n.c > 0.02 && n.a > 0.01 && !(n.orb && n.vz < 0); });
    if (hover && hover.c > 0.02) cards.push(hover);
    var heads = areas.filter(function (a) { return a.a * (a.b * 2 - 1) > 0.01; });
    print = 13; mix(gpu ? 1 : 0); mix(loaded); mix(hover ? 1 : 0); mix(cards.length);
    cards.concat(heads).forEach(function (n) { mix(n.sx); mix(n.sy); mix(n.a); mix(n.b); mix(n.c); mix(n.cw); mix(n.vz); });
    if (!fresh('over') && gpu) return;
    begin(over);
    if (!gpu) {
      areas.forEach(function (a) { a.links.forEach(function (l) { var on = linked(l); if (on < 0.01) return; ctx.strokeStyle = a.color; ctx.lineWidth = 0.9 * Math.sqrt(cam.k); ctx.globalAlpha = on; ctx.beginPath(); ctx.moveTo(l[0].sx, l[0].sy); ctx.lineTo(l[1].sx, l[1].sy); ctx.stroke(); }); });
      papers.forEach(function (p) { if (p.a > 0.01 && p.c < 0.98) star(p, now); });
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    cards.sort(function (a, b) { return (a === hover) - (b === hover) || (a.orb ? a.vz : 0) - (b.orb ? b.vz : 0); }).forEach(card);
    // A cluster carries no name in the sky; its topic words say what it is about. The
    // open cluster gets a heading.
    heads.forEach(function (a) {
      var px = tall ? 17 : 27, on = a.a * Math.max(0, a.b * 2 - 1);
      setFont(px, 700);
      var w = ctx.measureText(a.label).width, room = cam.free - 40; if (w > room) setFont(px * room / w, 700);
      ctx.globalAlpha = on * 0.9; ctx.strokeStyle = PAGE; ctx.lineWidth = px * 0.26; ctx.strokeText(a.label, a.sx, a.sy);
      ctx.globalAlpha = on; ctx.fillStyle = INK; ctx.fillText(a.label, a.sx, a.sy);
    });
  }
  function linked(l) {
    if ((l[0].b > 0.1) !== (l[1].b > 0.1)) return 0;
    return 0.42 * Math.min(l[0].a, l[1].a) * Math.min(l[0].w, l[1].w) * (1 - Math.max(l[0].c, l[1].c) * 0.65) * (0.6 + 0.2 * (l[0].vz + l[1].vz));
  }

  function starAt(t) {
    var z = Math.pow(cam.k, 0.8); // words grow a little slower than the map
    return [t.sx + t.ox * z, t.sy];
  }
  function grown(t) { return ease(Math.max(0, Math.min(1, t.out * 2 - 1))); }
  function shown(t) { return t.box ? t.a * grown(t) * Math.max(0, 1 - t.b * 3) : 0; }
  function wordLines() {
    var word = lit || (hover && hover.kind === 'topic' ? hover : null);
    webs.forEach(function (l) {
      var mine = word && (l.p === word || l.q === word);
      if (l.faint && !mine) return;
      var on = Math.min(shown(l.p), shown(l.q)); if (on < 0.01) return;
      var p = starAt(l.p), q = starAt(l.q), alpha = mine ? 0.95 : (l.home ? 0.24 : 0.34) + 0.08 * Math.min(4, l.n - 1);
      ctx.lineWidth = (mine ? 1.2 : tall ? 0.75 : 0.95) + 0.22 * Math.min(4, l.n - 1); ctx.globalAlpha = alpha * on * (word && !mine ? 0.4 : 1);
      if (l.home) ctx.strokeStyle = l.p.color;
      else { var g = ctx.createLinearGradient(p[0], p[1], q[0], q[1]); g.addColorStop(0, l.p.color); g.addColorStop(1, l.q.color); ctx.strokeStyle = g; }
      // Lines inside a cluster are straight; the ones between clusters swing in an arc.
      var bend = l.home ? 0 : p[0] < q[0] ? 0.12 : -0.12;
      ctx.beginPath(); ctx.moveTo(p[0], p[1]);
      var cx = (p[0] + q[0]) / 2 + (q[1] - p[1]) * bend; if (cam.k < 1.02) cx = Math.max(4, Math.min(W - 4, cx)); // arcs stay on the map
      ctx.quadraticCurveTo(cx, (p[1] + q[1]) / 2 - (q[0] - p[0]) * bend, q[0], q[1]); ctx.stroke();
    });
    areas.forEach(function (a) {
      ctx.strokeStyle = a.color; ctx.lineWidth = tall ? 0.9 : 1.15;
      (a.lines || []).forEach(function (l) {
        var on = Math.min(shown(l[0]), shown(l[1])); if (on < 0.01) return;
        var p = starAt(l[0]), q = starAt(l[1]), d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, gap = Math.min(d / 3, 5), x = (q[0] - p[0]) / d, y = (q[1] - p[1]) / d;
        // Lines grow from star to star and stop just short of them.
        ctx.globalAlpha = 0.55 * on * (word ? 0.5 : 1); on = Math.min(grown(l[0]), grown(l[1]));
        ctx.beginPath(); ctx.moveTo(p[0] + x * gap, p[1] + y * gap); ctx.lineTo(p[0] + x * (gap + (d - gap * 2) * on), p[1] + y * (gap + (d - gap * 2) * on)); ctx.stroke();
      });
    });
  }
  function wordStar(t, now, i) {
    var on = shown(t); if (on < 0.01) return;
    var p = starAt(t), r = wordRadius(t), pulse = calm ? 1 : 1 + 0.22 * Math.sin(now / 900 + i * 2.4);
    if (t === hover) pulse = 1.6;
    stamp(t.area.glow, p[0], p[1], r * 4.4 * pulse, on * 0.9);
    ctx.globalAlpha = on; ctx.fillStyle = t.color; ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 7); ctx.fill();
  }

  /* ---------- 3D scenes ---------- */

  var solid = null, pace = 0.016, slow = 0, share = 2, sharp = 0, waiting = false, stageTop = 0;
  // The map watches its own frame rate. A slow device first refreshes fewer scenes per
  // frame, then draws the moving layer less sharply; a fast one refreshes more scenes.
  // Some phones hold every page at 30 frames to save power: then nothing is given up.
  var goal = 1 / 60;
  function tune(dt) {
    pace += (dt - pace) * 0.05;
    if (!solid || ++slow < 60) return;
    slow = 0;
    if (pace > goal * 1.26) {
      if (share > 1) share--;
      else if (sharp > 1.25 && pace > goal * 1.45) sharpen(Math.max(1.25, sharp * 0.8));
      else if (goal < 0.02 && pace > 0.0315 && pace < 0.0352) { goal = 1 / 30; share = 3; sharpen(dpr); }
    } else if (pace < goal * 1.07) {
      if (share < 5) share++; else if (sharp < dpr && !raised) { raised = true; sharpen(dpr); } // one more try after a slow start
    }
  }
  var raised = false;
  function sharpen(to) { sharp = to; solid.size(W, H, sharp); }
  function loadScenes() {
    if (!root.dataset.scenes) return;
    import(root.dataset.scenes).then(function (m) {
      var big = Math.round(Math.min(1000, Math.min(W, H * 0.62) * dpr)), cell = Math.round(Math.min(400, Math.max.apply(null, areas.map(function (a) { return a.R; })) * 2.3 * dpr));
      solid = m.create(areas.map(function (a) { return a.scene ? a.scene.id : 'gem'; }), areas.map(function (a) { return a.glow; }), cell, big, wake);
      solid.canvas.className = 'rmap-layer'; solid.canvas.setAttribute('aria-hidden', 'true'); stage.insertBefore(solid.canvas, canvas);
      sharp = sharp || dpr; solid.size(W, H, sharp);
      seen.under = seen.over = NaN; whereAmI(); window.addEventListener('scroll', whereAmI, { passive: true });
      wake();
    }).catch(function (e) { console.warn('Research map without 3D scenes:', e); }); // no WebGL: stars and words still work
  }
  function whereAmI() { stageTop = stage.getBoundingClientRect().top; }
  function compose(now) {
    var near = null, far = 1e9, seats = [], opened = sel && sel.kind === 'area';
    if (!sel && cam.k > 1.5) areas.forEach(function (a) { var d = Math.hypot(a.sx - cam.free / 2, a.sy - H / 2); if (d < far) { far = d; near = a; } });
    waiting = false;
    areas.forEach(function (a, i) {
      var open = ease(Math.min(1, a.b)), on = sel && !lit && sel !== a ? 0 : a.a * (sel && !lit ? 1 : Math.max(0, Math.min(1, ((a.born || 0) - 0.15) * 5)));
      if (on < 0.02) return;
      if (!solid.ready(i)) { waiting = true; return; }
      var size = a.R * 2.4 * cam.k * (a.g || 1), full = Math.min(cam.free * 0.94, H * 0.56);
      var x = (a.x - cam.x) * cam.k + cam.free / 2, y = (a.y - cam.y) * cam.k + H / 2;
      size += (full - size) * open; x += (cam.free / 2 - x) * open; y += (H / 2 + 14 - y) * open;
      // Scenes outside the window rest.
      if (stageTop + y + size / 2 < 0 || stageTop + y - size / 2 > window.innerHeight || x + size / 2 < 0 || x - size / 2 > W) return;
      seats.push({ a: a, i: i, x: x, y: y, size: size, on: on, large: a === sel || a === near, age: a.shot === undefined ? -1 : a.shot });
    });
    // A few scenes are posed anew each frame, the ones waiting longest first.
    var left = calm ? 3 : share;
    seats.slice().sort(function (p, q) { return (q.large - p.large) || p.age - q.age; }).forEach(function (q) {
      var a = q.a, yaw = turn.y + (calm ? -0.35 : 0.5 * Math.sin(turn.spin * 1.6 + q.i * 1.3)), pitch = Math.max(-0.5, Math.min(0.9, turn.x * 0.8)), pose = yaw + pitch * 7 + (q.large ? 100 : 0);
      if (calm && a.pose === pose) return;
      if (left-- <= 0 && a.shot !== undefined && q.large === a.was) { waiting = true; return; }
      if (left < -1) { waiting = true; q.on = a.shot === undefined ? 0 : q.on; q.large = a.was; return; }
      solid.draw(q.i, calm ? 3.2 : now / 1000 + q.i * 1.7, yaw, pitch, q.large);
      a.shot = now; a.pose = pose; a.was = q.large;
    });
    seats.forEach(function (q) {
      if (q.on) q.a.m = calm ? 1 : Math.min(1, (q.a.m || 0) + 0.035);
      var m = ease(q.a.m || 0); q.size *= 0.7 + 0.3 * m; q.on *= m;
    });
    var behind = [], front = [], wire = [];
    areas.forEach(function (a) { a.links.forEach(function (l) { var on = linked(l); if (on >= 0.01) wire.push([l[0].sx, l[0].sy, l[1].sx, l[1].sy, rgb(a.color), on]); }); });
    papers.forEach(function (p) { if (p.a > 0.01 && p.c < 0.98) (p.vz < 0 && !p.b && !opened ? behind : front).push(paperStar(p, now)); });
    if (!mini) topics.forEach(function (t, i) { var q = keyStar(t, now, i); if (q) front.push(q); });
    solid.compose(wire, 0.9 * Math.sqrt(cam.k), behind, seats.filter(function (q) { return q.on > 0.01; }), front);
  }
  var tints = {};
  function rgb(hex) { return tints[hex] || (tints[hex] = [1, 3, 5].map(function (i) { return parseInt(hex.substr(i, 2), 16) / 255; })); }
  // Stars as numbers for the GPU: place, radius, ray length, colour, alpha, glow, ring, core.
  function paperStar(p, now) {
    return { x: p.sx, y: p.sy, r: p.rNow, ray: p.mark ? p.rNow * (calm ? 3.4 : 3.2 + 0.5 * Math.sin(now / 700 + p.phase)) : 0, c: rgb(p.color), a: p.aNow, g: rgb(p.area.glow), gr: p.rNow * 4.6, ga: p.aNow * 0.8, ring: p.start ? 0.9 : 0, core: 0.85 };
  }
  function keyStar(t, now, i) {
    var on = shown(t); if (on < 0.01) return null;
    var p = starAt(t), r = wordRadius(t);
    return { x: p[0], y: p[1], r: r, ray: 0, c: rgb(t.color), a: on, g: rgb(t.area.glow), gr: r * 4.4 * (t === hover ? 1.6 : calm ? 1 : 1 + 0.22 * Math.sin(now / 900 + i * 2.4)), ga: on * 0.9, ring: 0, core: 0 };
  }
  function measure(p) {
    p.rNow = p.r * Math.min(2, Math.pow(cam.k, 0.7)) * (0.78 + 0.34 * p.vz) * (p === hover ? 1.7 : 1) * Math.min(1, 0.4 + p.w);
    p.aNow = p.a * (1 - p.c) * Math.min(1, p.w * 3) * (0.72 + 0.28 * p.vz);
    if (p.c < 0.98) p.hw = p.hh = Math.max(tall ? 10 : 7, p.rNow + 3);
    if (p.c > 0.02) sizeCard(p);
  }
  function wordRadius(t) { return (tall ? 1.5 : 1.9) + Math.min(1.7, t.n * 0.14); }

  function star(p, now) {
    var r = p.rNow, a = p.aNow;
    stamp(p.area.glow, p.sx, p.sy, r * 4.6, a * 0.8);
    ctx.globalAlpha = a; ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.sx, p.sy, r, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.globalAlpha = a * 0.85; ctx.beginPath(); ctx.arc(p.sx, p.sy, r * 0.5, 0, 7); ctx.fill();
    if (p.start) { ctx.globalAlpha = a * 0.9; ctx.strokeStyle = p.color; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.arc(p.sx, p.sy, r * 2.3, 0, 7); ctx.stroke(); }
    if (p.mark) {
      var l = r * (calm ? 3.4 : 3.2 + 0.5 * Math.sin(now / 700 + p.phase)), t = r * 0.42;
      ctx.globalAlpha = a; ctx.fillStyle = p.color; ctx.beginPath();
      [[0, -l], [t, -t], [l, 0], [t, t], [0, l], [-t, t], [-l, 0], [-t, -t]].forEach(function (q, i) { ctx[i ? 'lineTo' : 'moveTo'](p.sx + q[0], p.sy + q[1]); });
      ctx.closePath(); ctx.fill();
    }
  }

  function sizeCard(n) {
    var c = ease(n.c), deep = n.orb ? 0.74 + 0.3 * n.vz : 1, lift = n === hover ? Math.max(1, deep) * 1.08 : deep;
    n.hw = Math.max(6, n.cw * c * lift) / 2; n.hh = Math.max(6, n.ch * c * lift) / 2;
  }
  // A card is painted once, with its shadow, picture and words, and then only moved and scaled.
  var EDGE = 26;
  function card(n) {
    sizeCard(n);
    var c = ease(n.c), w = n.hw * 2, h = n.hh * 2, img = picture(figure(n)), key = [Math.round(n.tcw), Math.round(n.tch), n === hover, n === sel, img.ok || 0, dpr].join();
    if (n.key !== key) { n.key = key; n.art = paint(n, n.tcw, n.tch, img, n.art); }
    var k = w / n.tcw, kh = h / n.tch;
    ctx.globalAlpha = n.a * Math.min(1, c * 2); ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(n.art, n.sx - w / 2 - EDGE * k, n.sy - h / 2 - EDGE * kh, (n.tcw + EDGE * 2) * k, (n.tch + EDGE * 2) * kh);
    var shade = n.orb && n !== hover ? Math.max(0, 0.36 - 0.44 * n.vz) * c : 0;
    if (shade > 0.01) { ctx.globalAlpha = n.a * shade; ctx.fillStyle = PAGE; rounded(n.sx - w / 2 - 1, n.sy - h / 2 - 1, w + 2, h + 2, 6 * k); ctx.fill(); }
  }
  function paint(n, w, h, img, art) {
    var back = ctx, sx = n.sx, alpha = n.a, d = dpr * (n === hover ? 1.08 : 1), x = EDGE, y = EDGE, r = Math.min(6, w / 3);
    art = art || document.createElement('canvas'); art.width = Math.ceil((w + EDGE * 2) * d); art.height = Math.ceil((h + EDGE * 2) * d);
    ctx = art.getContext('2d'); ctx.setTransform(d, 0, 0, d, 0, 0); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    n.sx = x + w / 2; n.a = 1;
    ctx.save();
    ctx.shadowColor = n === hover ? n.color : 'rgba(40,62,112,.28)'; ctx.shadowBlur = (n === hover ? 22 : 12) * d; ctx.shadowOffsetY = 4 * d;
    ctx.fillStyle = '#fff'; rounded(x, y, w, h, r); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = n.color; ctx.lineWidth = n === hover ? 3 : 1.5; rounded(x, y, w, h, r); ctx.stroke();
    if (img.ok) {
      var pad = Math.max(3, w * (n.kind === 'project' ? 0.1 : 0.04)), foot = n.kind === 'project' ? (n === sel ? 0 : 27) : captioned(n, w) ? (n.mark ? 29 : 17) : 0;
      var iw = w - pad * 2, ih = h - pad * 2 - foot, s = Math.min(iw / img.naturalWidth, ih / img.naturalHeight);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, n.sx - img.naturalWidth * s / 2, y + pad + (ih - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
    }
    caption(n, x, y, w, h, 1);
    ctx = back; n.sx = sx; n.a = alpha;
    return art;
  }
  function caption(n, x, y, w, h, c) {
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
      setFont(10.5, 700); ctx.fillStyle = INK;
      ctx.fillText(fit(n.short, w - 12), n.sx, y + h - (n.mark ? 23 : 10));
      if (n.mark) {
        ctx.fillStyle = n.award ? '#fbe9c0' : '#dbe6fb'; ctx.fillRect(x + 1, y + h - 15, w - 2, 14);
        ctx.fillStyle = n.award ? '#6b4600' : '#24427e'; setFont(9.5, 700); ctx.fillText(n.mark, n.sx, y + h - 7.5);
      }
    } else if (n.mark) { ctx.fillStyle = n.award ? '#d99a1c' : '#5f8fe8'; ctx.beginPath(); ctx.arc(x + w - 5, y + 5, 4, 0, 7); ctx.fill(); }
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
    if (p.start) { s.textContent = 'Experimental project'; return s; }
    s.textContent = p.venue ? (p.venue.indexOf(String(p.year)) >= 0 ? p.venue : p.venue + ' ' + p.year) : 'Preprint ' + p.year;
    if (p.mark) { s.append(', '); s.append(el('em', '', p.mark)); }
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
    if (!n.start) d.append(n.kind === 'project' ? el('small', '', n.partner + ', ' + n.type.toLowerCase()) : venueLine(n));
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
      var fs = areas.filter(matches), ts = topics.filter(matches), ps = papers.filter(matches);
      h.textContent = 'Search results';
      if (!fs.length && !ts.length && !ps.length) panel.append(el('p', '', 'Nothing matches "' + search.value.trim() + '". Try a shorter word, such as video or robot.'));
      chips('Clusters', fs); chips('Topics', ts); list('Papers', ps);
    } else if (sel.kind === 'topic') {
      var mine = sel.papers;
      h.textContent = sel.label;
      chips('Studied together with', sel.near.slice(0, 6).map(function (o) { return o.t; }));
      list('Papers', mine.filter(function (p) { return !p.start; })); list('Experimental projects', mine.filter(function (p) { return p.start; })); list('Projects', sel.projects);
    } else if (sel.kind === 'area') {
      var inArea = sel.papers;
      h.textContent = sel.label;
      chips('Topics', sel.topics.slice().sort(function (a, b) { return b.n - a.n; }));
      list('Selected papers', inArea.filter(function (p) { return p.mark; }));
      list(sel.start ? 'Experimental projects' : inArea.some(function (p) { return p.mark; }) ? 'Other papers' : 'Papers', inArea.filter(function (p) { return !p.mark; }));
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
      if (sel.start) panel.append(el('p', '', sel.about + '.'));
      else panel.append(el('p', '', sel.authors.map(function (s) { return String(s).replace('_', ''); }).join(', ') + (sel.count > sel.authors.length ? ', et al.' : '')));
      chips('Cluster', [sel.area]); chips('Topics', sel.topics);
      var near = papers.filter(function (p) { return p !== sel; }).map(function (p) { return { p: p, n: kin(p, sel) }; }).filter(function (o) { return o.n > 0; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 4).map(function (o) { return o.p; });
      list('Closest papers', near);
    } else {
      h.textContent = sel.title; h.className = 'is-long';
      panel.append(el('p', '', sel.type + ' with ' + sel.partner + '.'));
      chips('Topics', sel.topics);
      list('Papers on these topics', papers.filter(function (p) { return p.topics.some(function (t) { return sel.topics.indexOf(t) >= 0; }); }));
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
    if (n && sel && !opts.back) trail.push(sel);
    if (!n) trail = [];
    turn.x = turn.vx = turn.vy = 0;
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
  function zoom(f, px, py) {
    if (sel) return;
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
    projects.concat(papers, topics, areas).forEach(function (n) {
      if (n.a < 0.4 || n.ta < 0.3 || !n.hw) return;
      if (n.kind === 'project' && n.c < 0.5) return;
      if (n === sel || (n.orb && n.vz < -0.25)) return;
      if (n.kind === 'area') { if (!sel && bestD > 900 && Math.hypot(x - n.sx, y - n.sy) < n.hw) { best = n; bestD = 900; } return; }
      // A finger on a small cluster means the cluster; its stars can be picked after zooming in.
      if (touch && (!sel || lit) && !query && n.kind === 'paper' && n.c < 0.5 && cam.k < 1.9) return;
      var dx = Math.abs(x - n.sx) - n.hw, dy = Math.abs(y - n.sy) - n.hh;
      if (dx > slack || dy > slack) return;
      var d = n.kind === 'paper' && n.c < 0.5 ? Math.hypot(x - n.sx, y - n.sy) : 6 + Math.max(0, dx, dy);
      if (n.c > 0.5) d = -1 - (n.orb ? n.vz + 1 : 0);
      if (d < bestD) { bestD = d; best = n; }
    });
    return best;
  }

  function showTip(n, x, y) {
    if (!n || n.kind === 'topic') { tip.hidden = true; return; }
    tip.textContent = n.kind === 'area' ? n.label : n.title;
    if (n.kind === 'paper') { var s = el('span'); s.append.apply(s, Array.prototype.slice.call(venueLine(n).childNodes)); tip.append(s); }
    if (n.kind === 'project') tip.append(el('span', '', n.partner));
    tip.hidden = false;
    var w = tip.offsetWidth, h = tip.offsetHeight;
    var left = Math.max(4, Math.min(cam.free - w - 4, x - w / 2)), up = y - h - 18;
    if (n.kind === 'area') { left = Math.max(4, Math.min(cam.free - w - 4, n.sx - w / 2)); up = n.sy - n.hh - h - 8; if (n.kind === 'area' && up < 4) up = n.sy + n.hh + 8; }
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
        if (moved && !userZoom && (!sel || sel.kind === 'area')) {
          canvas.classList.add('is-drag'); tip.hidden = true; turn.held = true;
          var ry = (p[0] - old[0]) * 0.0085, rx = -(p[1] - old[1]) * 0.006, lapse = Math.max(8, e.timeStamp - turn.at || 16) / 1000;
          turn.y += ry; turn.x += rx; turn.vy = Math.max(-5, Math.min(5, ry / lapse)); turn.at = e.timeStamp; wake();
        } else if (moved && userZoom && !sel) {
          canvas.classList.add('is-drag'); tip.hidden = true;
          cam.tx -= (p[0] - old[0]) / cam.k; cam.ty -= (p[1] - old[1]) / cam.k; clampCam(); cam.x = cam.tx; cam.y = cam.ty; wake();
        }
        return;
      }
      if (e.pointerType === 'touch') return;
      var n = hit(p[0], p[1]); point(n); showTip(n, p[0], p[1]);
    });
    function up(e) {
      var known = fingers[e.pointerId]; delete fingers[e.pointerId]; canvas.classList.remove('is-drag'); turn.held = false; if (calm) turn.vy = 0; wake();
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
        else if (lit) window.scrollTo({ top: stage.getBoundingClientRect().top + window.scrollY + lit.y - window.innerHeight * 0.45, behavior: calm ? 'auto' : 'smooth' });
        else if (!wide) stage.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
      }
      if (b.dataset.zoom) {
        if (b.dataset.zoom === 'reset') { query = ''; search.value = ''; userZoom = false; setLens('all'); if (sel) pick(null); else { arrange(); showPanel(); } }
        else zoom(b.dataset.zoom === 'in' ? 1.45 : 1 / 1.45);
        if (!userZoom && b.dataset.zoom === 'out') arrange();
      }
      if (b.dataset.lens) { query = ''; search.value = ''; userZoom = false; setLens(b.dataset.lens); if (sel) pick(null); else { arrange(); showPanel(); } }
    });
    more.addEventListener('click', function () { panel.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' }); panel.focus({ preventScroll: true }); });
    search.addEventListener('input', function () {
      query = search.value.trim().toLowerCase(); trail = []; setLens('all');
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
    var h = stage.clientHeight, d = Math.min(2, window.devicePixelRatio || 1);
    if (w === W && h === H && d === dpr) return;
    W = w; H = h; dpr = d;
    // The land is soft, so it needs fewer pixels than the words.
    [[land, Math.min(dpr, 1.5)], [under, dpr], [over, dpr]].forEach(function (l) { l[0].ratio = l[1]; l[0].canvas.width = Math.round(W * l[1]); l[0].canvas.height = Math.round(H * l[1]); });
    seen.land = seen.under = seen.over = NaN; ctx = over;
    if (solid) { sharp = Math.min(sharp, dpr); solid.size(W, H, sharp); whereAmI(); }
    userZoom = false; layout(); arrange();
    cam.x = cam.tx; cam.y = cam.ty; cam.k = cam.tk; cam.free = cam.tfree;
  }

  function controls() {
    var listBox = $('.rmap-list-body');
    areas.forEach(function (a) {
      var d = el('div'); d.style.setProperty('--hue', a.color); var h = el('button', 'rmap-cluster', a.label); h.type = 'button'; h.dataset.id = a.id; d.append(h);
      a.topics.slice().sort(function (p, q) { return q.papers.length - p.papers.length; }).forEach(function (t) {
        var b = el('button', '', t.label); b.type = 'button'; b.dataset.id = t.id; d.append(b);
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
    homes = data.home; build(data); if (mini) shrink(); else controls();
    ready = true; if (status) status.textContent = '';
    papers.forEach(function (p) { p.w = p.tw = calm ? 1 : 0; });
    areas.forEach(function (a) { a.born = calm ? 1 : 0; });
    resize(); if (mini) follow(); else listen();
    loadScenes();
    if (!mini && /^#map\//.test(location.hash) && fromHash()) { root.scrollIntoView(); gatherSky(0); }
    else if (!calm) {
      // The papers fly in and form their clusters once, when most of the map is on screen.
      new IntersectionObserver(function (es, o) {
        if (es[es.length - 1].isIntersecting) { o.disconnect(); gatherSky(130); }
      }, { threshold: 0.3 }).observe(stage);
    }
    new IntersectionObserver(function (es) { inView = es[es.length - 1].isIntersecting; last = performance.now(); wake(); }).observe(stage);
  }
  var homes = null;
  function shrink() {
    var want = (homes || []).map(function (id) { return areas.filter(function (a) { return a.topics.some(function (t) { return t.id === id; }); })[0]; });
    want = want.filter(function (a, i) { return a && want.indexOf(a) === i; });
    areas = want.length ? want : areas.slice(0, 5);
    papers = papers.filter(function (p) { return areas.indexOf(p.area) >= 0; });
    areas.forEach(function (a) {
      a.topics = a.topics.slice(0, 1);
      a.float = a.papers.filter(function (p) { return p.mark && (!a.topics[0].seat || p.topics.indexOf(a.topics[0]) >= 0); }).sort(function (p, q) { return q.year - p.year; });
    });
    topics = areas.map(function (a) { return a.topics[0]; }).filter(Boolean);
    topics.forEach(function (t) { t.rank = 0; t.n = 99; }); // all names equally strong
    projects = [];
    bridges = areas.slice(1).map(function (a, i) { return { a: areas[i], b: a, n: 9 }; });
  }
  function follow() {
    // A plain link to the full map. On a floating paper it opens that paper there.
    var home = root.getAttribute('href');
    function aim(e) {
      var b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
      var p = areas.map(function (a) { return a.out; }).filter(function (p) { return p && p.c > 0.5 && Math.abs(p.sx - x) < p.hw && Math.abs(p.sy - y) < p.hh; })[0];
      root.setAttribute('href', p ? home.split('#')[0] + '#map/' + p.id : home);
      return p || areas.filter(function (a) { return !a.off && Math.hypot(a.sx - x, a.sy - y) < a.R * 1.3; })[0] || null;
    }
    canvas.addEventListener('pointermove', function (e) { if (e.pointerType !== 'touch') point(aim(e), true); });
    canvas.addEventListener('pointerdown', aim);
    canvas.addEventListener('pointerleave', function () { point(null, true); });
    root.addEventListener('focus', function () { if (root.matches(':focus-visible')) root.setAttribute('href', home); });
    document.addEventListener('visibilitychange', wake);
    var timer;
    new ResizeObserver(function () { clearTimeout(timer); timer = setTimeout(resize, 120); }).observe(stage);
  }
  function gatherSky(gap) {
    areas.forEach(function (a, i) {
      setTimeout(function () { a.papers.forEach(function (p) { p.tw = 1; }); a.arriving = true; wake(); }, i * gap);
    });
  }
  var asked = false;
  function load() {
    if (asked) return; asked = true;
    fetch(root.dataset.src).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(start).catch(function (e) {
      console.error(e);
      if (mini) { root.hidden = true; return; }
      status.textContent = 'The map could not be loaded. Reload the page, or browse the Publications page.';
    });
  }
  if (mini) {
    // Home shows its own content first; the small map follows once the page has loaded.
    var later = function () { (window.requestIdleCallback || setTimeout)(nearby); };
    if (document.readyState === 'complete') later(); else window.addEventListener('load', later);
  } else if (/^#map\//.test(location.hash)) load();
  else nearby();
  function nearby() { new IntersectionObserver(function (es, o) { if (es[es.length - 1].isIntersecting) { o.disconnect(); load(); } }, { rootMargin: mini ? '100px' : '600px' }).observe(root); }

  window.__researchMap = { get settled() { return areas.every(function (a) { return a.born >= 1; }); }, get solid() { return solid; }, nodes: function () { return areas.concat(topics, papers, projects); }, get sel() { return sel; }, get rate() { return { frame: pace, scenes: share, sharp: sharp }; }, get unit() { return unit; } };
})();
