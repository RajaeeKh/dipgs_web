(function () {
  'use strict';
  var M = window.MANIFEST || { benchmarks: {}, labels: {}, ours: [] };
  var L = M.labels || {};
  var OURS = {};
  (M.ours || []).forEach(function (m) { OURS[m] = true; });
  var ORDER = (M.order || []).filter(function (b) { return M.benchmarks[b]; });
  if (M.n3dv && M.n3dv.scenes) ORDER.push('n3dv');
  var NAMES = { blender: 'Blender', llff: 'LLFF', dtu: 'DTU', mip360: 'Mip-NeRF 360', n3dv: 'N3DV' };
  var state = { bench: null, scene: null, view: 0, masks: true };
  var players = [];

  var DM = window.DIPGS_MEDIA || {};
  var COMP = DM.compressed || 'media/', ORIG = DM.original || 'media_original/';
  var DATA_KEY = 'dipgs-data';
  var original = false;
  try { original = localStorage.getItem(DATA_KEY) === 'original'; } catch (e) { }
  var origMissing = false;
  var dataHooks = [];
  function mu(p) {
    if (typeof p !== 'string' || p.indexOf('media/') !== 0) return p;
    return (original && !origMissing ? ORIG : COMP) + p.slice(6);
  }
  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.classList.remove('on'); }, 4000);
  }

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k === 'class') e.className = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function label(m) { return L[m] || m; }
  function fmt(x, d) { return (x === null || x === undefined || !isFinite(x)) ? '-' : Number(x).toFixed(d === undefined ? 2 : d); }
  function isOurs(m) { return !!OURS[m]; }
  var SVG = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
    prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2v14H6zM9.5 12L18 5v14z"/></svg>',
    next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 5h2v14h-2zM14.5 12L6 19V5z"/></svg>',
    left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.4 5.4L14 4l-8 8 8 8 1.4-1.4L8.8 12z"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.6 5.4L10 4l8 8-8 8-1.4-1.4 6.6-6.6z"/></svg>'
  };
  function spacer(w, h) { return el('div', { class: 'ar-spacer', style: 'padding-top:' + (100 * h / w).toFixed(4) + '%' }); }

  var lb = el('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', onclick: function () { lb.classList.remove('on'); } },
    [el('span', { class: 'cap' }), el('img', { alt: '', draggable: 'false' })]);
  document.body.appendChild(lb);
  function zoom(src, cap) {
    lb.querySelector('img').src = mu(src);
    lb.querySelector('.cap').textContent = cap;
    lb.classList.add('on');
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') lb.classList.remove('on'); });

  function strip(cls, items) {
    var inner = el('div', { class: 'strip-inner ' + cls, role: 'list' }, items);
    var bl = el('button', { class: 'strip-arrow left', 'aria-label': 'scroll left', html: SVG.left });
    var br = el('button', { class: 'strip-arrow right', 'aria-label': 'scroll right', html: SVG.right });
    var box = el('div', { class: 'strip' }, [bl, inner, br]);
    function upd() {
      var max = inner.scrollWidth - inner.clientWidth;
      box.classList.toggle('can-left', inner.scrollLeft > 2);
      box.classList.toggle('can-right', inner.scrollLeft < max - 2);
      box.classList.toggle('scrolls', max > 2);
    }
    function by(d) { inner.scrollBy({ left: d * Math.max(160, inner.clientWidth * 0.7), behavior: 'smooth' }); }
    bl.addEventListener('click', function () { by(-1); });
    br.addEventListener('click', function () { by(1); });
    inner.addEventListener('scroll', upd, { passive: true });
    inner.addEventListener('wheel', function (e) {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      var max = inner.scrollWidth - inner.clientWidth;
      if (max <= 0) return;
      var d = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
      if ((d < 0 && inner.scrollLeft <= 0) || (d > 0 && inner.scrollLeft >= max)) return;
      e.preventDefault();
      inner.scrollLeft += d;
    }, { passive: false });
    var queued = false;
    function updLater() { if (!queued) { queued = true; requestAnimationFrame(function () { queued = false; upd(); }); } }
    if (window.ResizeObserver) new ResizeObserver(updLater).observe(inner); else window.addEventListener('resize', updLater);
    setTimeout(upd, 0);
    box.reveal = function (node) {
      var l = node.offsetLeft - inner.offsetLeft, r = l + node.offsetWidth;
      if (l < inner.scrollLeft || r > inner.scrollLeft + inner.clientWidth) inner.scrollLeft = l - 24;
      upd();
    };
    return box;
  }

  function Player(spec, opts) {
    var self = this;
    this.spec = spec;
    this.fps = spec.fps || 30;
    this.n = spec.frames;
    this.views = [];
    this.userPaused = false;
    var v = this.video = el('video', { muted: true, loop: true, playsinline: true, 'webkit-playsinline': true,
      preload: 'auto', poster: mu(spec.poster), 'aria-hidden': 'true', tabindex: '-1', disablepictureinpicture: true });
    v.muted = true; v.defaultMuted = true; v.playsInline = true;
    v.src = mu(spec.src);
    this.poster = new Image();
    this.poster.onload = function () { self.drawAll(); };
    this.poster.src = mu(spec.poster);
    this.target = null; this.issued = null; this.seeking = false; this.seekTimer = null;
    v.addEventListener('seeked', function () {
      self.seeking = false; clearTimeout(self.seekTimer);
      self.drawAll(); self.redrawSoon();
      if (self.target !== null && self.target !== self.issued) self.issue(); else self.target = null;
      self.sync();
    });
    ['loadeddata', 'canplay', 'pause', 'play', 'ratechange'].forEach(function (ev) {
      v.addEventListener(ev, function () { self.drawAll(); self.sync(); });
    });
    v.addEventListener('timeupdate', function () { if (!v.requestVideoFrameCallback) self.sync(); });
    this.hasRVFC = !!v.requestVideoFrameCallback;
    if (this.hasRVFC) {
      var cb = function () {
        self.drawAll(); self.sync();
        if (!self.dead) v.requestVideoFrameCallback(cb);
      };
      v.requestVideoFrameCallback(cb);
    } else {
      var loop = function () {
        if (self.dead) return;
        if (!v.paused) { self.drawAll(); self.sync(); }
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }
    this.controls = this.makeControls();
    players.push(this);
  }
  Player.prototype.frame = function () {
    if (this.target !== null) return this.target;
    return Math.min(this.n - 1, Math.max(0, Math.floor(this.video.currentTime * this.fps + 1e-3)));
  };
  Player.prototype.redrawSoon = function () {
    var self = this;
    requestAnimationFrame(function () { self.drawAll(); requestAnimationFrame(function () { self.drawAll(); }); });
  };
  Player.prototype.seek = function (f) {
    this.target = Math.max(0, Math.min(this.n - 1, f));
    this.sync();
    if (!this.seeking) this.issue();
  };
  Player.prototype.issue = function () {
    var self = this, v = this.video;
    if (v.readyState < 1) {
      v.addEventListener('loadedmetadata', function () { if (self.target !== null && !self.seeking) self.issue(); }, { once: true });
      return;
    }
    this.seeking = true;
    this.issued = this.target;
    v.currentTime = (this.issued + 0.5) / this.fps;
    clearTimeout(this.seekTimer);
    this.seekTimer = setTimeout(function () {
      if (self.seeking) { self.seeking = false; if (self.target !== null) self.issue(); }
    }, 2000);
  };
  Player.prototype.play = function () {
    var p = this.video.play();
    if (p && p.catch) p.catch(function () {});
  };
  Player.prototype.toggle = function () {
    if (this.video.paused) { this.userPaused = false; this.play(); } else { this.userPaused = true; this.video.pause(); }
  };
  Player.prototype.drawAll = function () {
    for (var i = 0; i < this.views.length; i++) this.views[i].draw();
  };
  Player.prototype.source = function () {
    var v = this.video;
    if (v.readyState >= 2) return v;
    if (this.poster.complete && this.poster.naturalWidth) return this.poster;
    return null;
  };
  Player.prototype.sync = function () {
    var c = this.controls;
    if (!c) return;
    var f = this.frame();
    if (!c.dragging && String(f) !== c.range.value) c.range.value = f;
    var txt = (f + 1) + ' / ' + this.n;
    if (c.count.textContent !== txt) c.count.textContent = txt;
    var playing = !this.video.paused;
    if (c.playing !== playing) {
      c.playing = playing;
      c.play.innerHTML = playing ? SVG.pause : SVG.play;
      c.play.setAttribute('aria-label', playing ? 'pause' : 'play');
    }
  };
  Player.prototype.makeControls = function () {
    var self = this, v = this.video;
    var play = el('button', { class: 'ctl-btn', 'aria-label': 'play', html: SVG.play, onclick: function () { self.toggle(); } });
    var prev = el('button', { class: 'ctl-btn', 'aria-label': 'previous frame', html: SVG.prev, onclick: function () {
      self.userPaused = true; v.pause(); self.seek(self.frame() - 1); } });
    var next = el('button', { class: 'ctl-btn', 'aria-label': 'next frame', html: SVG.next, onclick: function () {
      self.userPaused = true; v.pause(); self.seek(self.frame() + 1); } });
    var range = el('input', { type: 'range', min: '0', max: String(this.n - 1), step: '1', value: '0', class: 'ctl-range',
      'aria-label': 'frame' });
    var c = { play: play, range: range, count: el('span', { class: 'ctl-count', text: '1 / ' + this.n }), dragging: false };
    function start() { c.dragging = true; self.userPaused = true; if (!v.paused) v.pause(); }
    function end() { c.dragging = false; self.sync(); }
    range.addEventListener('pointerdown', start);
    range.addEventListener('touchstart', start, { passive: true });
    range.addEventListener('input', function () { start(); self.seek(parseInt(range.value, 10)); });
    range.addEventListener('change', end);
    range.addEventListener('pointerup', end);
    range.addEventListener('touchend', end);
    var speeds = el('div', { class: 'ctl-speed', role: 'group', 'aria-label': 'speed' });
    [0.25, 0.5, 1].forEach(function (r) {
      speeds.appendChild(el('button', { class: 'chip', 'aria-pressed': String(r === 1), text: r + 'x', onclick: function (e) {
        v.playbackRate = r;
        Array.prototype.forEach.call(speeds.children, function (b) { b.setAttribute('aria-pressed', String(b === e.currentTarget)); });
      } }));
    });
    c.bar = el('div', { class: 'ctl' }, [play, prev, range, next, c.count, speeds]);
    c.bar.addEventListener('keydown', function (e) {
      if (e.target === range) return;
      if (e.key === 'ArrowLeft') { prev.click(); e.preventDefault(); }
      if (e.key === 'ArrowRight') { next.click(); e.preventDefault(); }
    });
    return c;
  };
  Player.prototype.autoplayWhenVisible = function (node) {
    var self = this;
    if (!window.IntersectionObserver) { this.play(); return; }
    this.io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (e.isIntersecting && e.intersectionRatio > 0.25) { if (!self.userPaused) self.play(); }
        else if (!self.video.paused) self.video.pause();
      });
    }, { threshold: [0, 0.25, 0.5] });
    this.io.observe(node);
  };
  Player.prototype.switchData = function () {
    var v = this.video, f = this.frame(), playing = !v.paused;
    this.poster.src = mu(this.spec.poster);
    v.poster = mu(this.spec.poster);
    v.src = mu(this.spec.src);
    this.seeking = false; clearTimeout(this.seekTimer);
    if (playing) this.play();
    this.seek(f);
  };
  Player.prototype.destroy = function () {
    this.dead = true;
    if (this.io) this.io.disconnect();
    try { this.video.pause(); this.video.removeAttribute('src'); this.video.load(); } catch (e) { }
  };
  function stopPlayers() { players.forEach(function (p) { p.destroy(); }); players = []; }

  function tileCanvas(player, rect) {
    var c = el('canvas', { class: 'tile-canvas', width: String(rect[2]), height: String(rect[3]) });
    var view = { canvas: c, rect: rect, draw: function () {
      var src = player.source();
      if (!src) return;
      var r = view.rect, ctx = c.getContext('2d');
      try { ctx.drawImage(src, r[0], r[1], r[2], r[3], 0, 0, c.width, c.height); } catch (e) { }
    } };
    fitCanvas(c, rect, view);
    player.views.push(view);
    return view;
  }
  function fitCanvas(c, rect, view) {
    var pending = false;
    function fit() {
      pending = false;
      var w = c.clientWidth;
      if (!w) return;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var bw = Math.min(Math.round(w * dpr), rect[2] * 2), bh = Math.round(bw * rect[3] / rect[2]);
      if (c.width !== bw || c.height !== bh) { c.width = bw; c.height = bh; view.draw(); }
    }
    function later() { if (!pending) { pending = true; requestAnimationFrame(fit); } }
    if (window.ResizeObserver) new ResizeObserver(later).observe(c); else window.addEventListener('resize', later);
    setTimeout(later, 0);
  }

  function videoGrid(spec, groups, cls) {
    var p = new Player(spec);
    var grid = el('div', { class: 'vgrid ' + (cls || '') });
    groups.forEach(function (g) {
      var ms = g[1].filter(function (m) { return spec.tiles[m]; });
      if (!ms.length) return;
      if (g[0]) grid.appendChild(el('div', { class: 'vgroup-title', text: g[0] }));
      var row = el('div', { class: 'vrow cols' + Math.min(ms.length, 4) });
      ms.forEach(function (m) {
        var t = tileCanvas(p, spec.tiles[m]);
        row.appendChild(el('figure', { class: 'vtile' }, [t.canvas,
          el('figcaption', { class: 'tag' + (isOurs(m) ? ' ours' : ''), text: label(m) })]));
      });
      grid.appendChild(row);
    });
    var stage = el('div', { class: 'vstage' }, [p.video, grid]);
    p.autoplayWhenVisible(stage);
    return { player: p, node: el('div', { class: 'vblock' }, [stage, p.controls.bar]) };
  }

  function videoCompare(spec, opts, defA, defB, cfg) {
    cfg = cfg || {};
    var p = new Player(spec);
    var first = spec.tiles[opts[0]];
    var c = el('canvas', { class: 'cmp-canvas', width: String(first[2]), height: String(first[3]) });
    var st = { a: defA, b: defB, x: 0.5 };
    var labA = el('span', { class: 'lab left' }), labB = el('span', { class: 'lab right' });
    var handle = el('div', { class: 'handle', 'aria-hidden': 'true' });
    var view = { canvas: c, rect: first, draw: function () {
      var src = p.source();
      if (!src) return;
      var ctx = c.getContext('2d'), W = c.width, H = c.height, ra = spec.tiles[st.a], rb = spec.tiles[st.b];
      var xs = Math.round(st.x * W);
      try {
        if (xs > 0) ctx.drawImage(src, ra[0], ra[1], ra[2] * xs / W, ra[3], 0, 0, xs, H);
        if (xs < W) ctx.drawImage(src, rb[0] + rb[2] * xs / W, rb[1], rb[2] * (W - xs) / W, rb[3], xs, 0, W - xs, H);
      } catch (e) { }
    } };
    fitCanvas(c, first, view);
    p.views.push(view);
    var box = el('div', { class: 'cmp video' }, [p.video, c, handle, labA, labB]);
    function setX(f) {
      st.x = Math.max(0, Math.min(1, f));
      handle.style.left = (st.x * 100) + '%';
      view.draw();
    }
    dragSplit(box, setX);
    setX(0.5);
    if (cfg.auto) {
      var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches, t0 = null;
      var stop = function () { still = true; };
      box.addEventListener('pointerdown', stop);
      box.addEventListener('keydown', stop);
      var sweep = function (ts) {
        if (still || p.dead) return;
        if (t0 === null) t0 = ts;
        setX(0.5 + 0.28 * Math.sin((ts - t0) / 1600));
        requestAnimationFrame(sweep);
      };
      requestAnimationFrame(sweep);
    }
    function setLabels() { labA.textContent = label(st.a); labB.textContent = label(st.b); labA.classList.toggle('ours', isOurs(st.a)); labB.classList.toggle('ours', isOurs(st.b)); }
    setLabels();
    var selA = methodSelect(opts, st.a, function (m) { st.a = m; setLabels(); view.draw(); });
    var selB = methodSelect(opts, st.b, function (m) { st.b = m; setLabels(); view.draw(); });
    p.autoplayWhenVisible(box);
    if (cfg.bare) return el('div', { class: 'cmpblock' }, [box, p.controls.bar]);
    return el('div', { class: 'cmpblock' }, [
      el('div', { class: 'cmp-bar' }, [el('span', { text: 'Left' }), selA, el('span', { text: 'Right' }), selB,
        el('small', { class: 'muted', text: 'Drag the divider.' })]),
      el('div', { class: 'cmp-wrap' }, [box]), p.controls.bar]);
  }

  function methodSelect(opts, cur, onchange) {
    var s = el('select', { 'aria-label': 'method' });
    opts.forEach(function (m) {
      var o = el('option', { value: m, text: label(m) });
      if (m === cur) o.selected = true;
      s.appendChild(o);
    });
    s.addEventListener('change', function () { onchange(s.value); s.blur(); });
    return s;
  }

  function dragSplit(box, setX) {
    var drag = false;
    function at(e) { var r = box.getBoundingClientRect(); setX((e.clientX - r.left) / r.width); }
    box.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button > 0) return;
      drag = true;
      try { box.setPointerCapture(e.pointerId); } catch (x) { }
      e.preventDefault();
      at(e);
    });
    box.addEventListener('pointermove', function (e) { if (drag) { e.preventDefault(); at(e); } });
    function stop() { drag = false; }
    box.addEventListener('pointerup', stop);
    box.addEventListener('pointercancel', stop);
    box.addEventListener('lostpointercapture', stop);
    box.addEventListener('dragstart', function (e) { e.preventDefault(); });
    box.addEventListener('selectstart', function (e) { e.preventDefault(); });
    box.addEventListener('contextmenu', function (e) { if (drag) e.preventDefault(); });
    box.tabIndex = 0;
    box.setAttribute('role', 'slider');
    box.setAttribute('aria-label', 'comparison divider');
    var x = 0.5;
    box.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        var r = box.getBoundingClientRect(), h = box.querySelector('.handle');
        x = (h.offsetLeft) / r.width + (e.key === 'ArrowLeft' ? -0.05 : 0.05);
        setX(x); e.preventDefault();
      }
    });
  }

  function setHash() {
    var h = '#' + state.bench + (state.scene ? '/' + state.scene : '');
    if (location.hash !== h) history.replaceState(null, '', h);
  }
  function renderTabs() {
    var t = document.getElementById('tabs');
    t.innerHTML = '';
    ORDER.forEach(function (b) {
      t.appendChild(el('button', { class: 'tab', role: 'tab', 'aria-selected': String(b === state.bench),
        onclick: function () { selectBench(b); } }, [NAMES[b], el('span', { class: 'n', text: String(scenesOf(b).length) })]));
    });
  }
  function natural(a, b) {
    var x = a.match(/^(\D*)(\d*)(.*)$/), y = b.match(/^(\D*)(\d*)(.*)$/);
    if (x[1] !== y[1] || !x[2] || !y[2]) return a < b ? -1 : (a > b ? 1 : 0);
    return (parseInt(x[2], 10) - parseInt(y[2], 10)) || (a < b ? -1 : (a > b ? 1 : 0));
  }
  function scenesOf(b) { return b === 'n3dv' ? M.n3dv.order : Object.keys(M.benchmarks[b].scenes).sort(natural); }
  function sceneOf(b, s) { return b === 'n3dv' ? M.n3dv.scenes[s] : M.benchmarks[b].scenes[s]; }
  function selectBench(b, scene) {
    state.bench = b;
    var keys = scenesOf(b);
    state.scene = (scene && keys.indexOf(scene) >= 0) ? scene : keys[0];
    state.view = 0;
    renderTabs();
    render();
    setHash();
  }

  function render() {
    stopPlayers();
    var root = document.getElementById('bench');
    root.innerHTML = '';
    var b = state.bench;
    root.appendChild(benchIntro(b));
    var items = scenesOf(b).map(function (k) {
      var S = sceneOf(b, k);
      var btn = el('button', { class: 'scene', role: 'listitem', 'aria-pressed': String(k === state.scene), title: S.name,
        onclick: function () {
          if (state.scene === k) return;
          state.scene = k; state.view = 0;
          Array.prototype.forEach.call(btn.parentNode.children, function (x) { x.setAttribute('aria-pressed', String(x === btn)); });
          renderScene(); setHash();
        } }, [el('img', { src: mu(S.thumb), alt: '', loading: 'lazy', draggable: 'false' }), el('span', { text: S.name })]);
      return btn;
    });
    if (items.length > 1) {
      var st = strip('scenes', items);
      root.appendChild(el('div', { class: 'scene-pick' }, [el('div', { class: 'pick-title', text: 'Scene' }), st]));
      var cur = items[scenesOf(b).indexOf(state.scene)];
      setTimeout(function () { st.reveal(cur); }, 0);
    }
    root.appendChild(el('div', { id: 'scene' }));
    renderScene();
  }

  function renderScene() {
    stopPlayers();
    var box = document.getElementById('scene');
    box.innerHTML = '';
    if (state.bench === 'n3dv') return renderN3dv(box);
    var B = M.benchmarks[state.bench];
    var S = B.scenes[state.scene];
    box.appendChild(inputsBlock(S));
    box.appendChild(videoBlock(B, S));
    box.appendChild(evalBlock(B, S));
  }

  function benchIntro(b) {
    var d = el('div', { class: 'bench-intro' });
    if (b === 'n3dv') {
      d.appendChild(el('p', { class: 'bench-note', text: '6 dynamic scenes, 3 input videos each (cam01, cam05, cam10), ' +
        '300 frames at 1352x1014. NeoVerse generates from cam05, as in the "1 view" row of the paper\'s table.' }));
      return d;
    }
    var B = M.benchmarks[b];
    d.appendChild(el('p', { class: 'bench-note', text: B.note.split(' StereoGS runs')[0].replace(' PSNR is computed on the object mask.', '') }));
    if (b === 'dtu') {
      d.appendChild(el('div', { class: 'callout warn' }, [
        el('b', { text: 'StereoGS on DTU: ' }),
        'our run of its released code, with the MVSAnywhere initialization, gives 12.99 dB on the 15 scans, against ' +
        '21.46 dB in its paper. Its released DTU depth filter, set for MVSFormer, keeps 0.2 to 15% of each input image ' +
        'with this initialization.']));
    }
    return d;
  }

  function inputsBlock(S) {
    var items = S.inputs.map(function (src, i) {
      return el('figure', { class: 'input' }, [el('img', { src: mu(src), alt: 'input view ' + (i + 1), loading: 'lazy', draggable: 'false',
        onclick: function () { zoom(src, 'Input view ' + (i + 1)); } }), el('figcaption', { text: String(i + 1) })]);
    });
    return el('section', { class: 'block' }, [
      el('h3', null, ['Input views', el('small', { text: S.inputs.length + ' views, the only images the methods see' })]),
      strip('inputs', items)]);
  }

  function groupsOf(ms) {
    return (M.groups || [['', ms]]).map(function (g) { return [g[0], g[1].filter(function (m) { return ms.indexOf(m) >= 0; })]; })
      .filter(function (g) { return g[1].length; });
  }

  function videoBlock(B, S) {
    var ms = S.methods_video;
    var groups = groupsOf(ms);
    if (B.grid.length === 1) groups = [['', ms]];
    var g = videoGrid(S.video, groups);
    var bestBase = bestOf(S, function (m) { return !isOurs(m); }), bestOurs = bestOf(S, isOurs);
    var cmp = videoCompare(S.video, ms, bestBase || ms[0], bestOurs || ms[ms.length - 1]);
    var note = state.bench === 'dtu' ? el('p', { class: 'muted small', text: 'The videos are not masked (there are no ' +
      'masks along the camera path).' }) : null;
    return el('section', { class: 'block' }, [
      el('h3', null, ['Multiview video', el('small', { text: 'every method at the same ' + S.video.frames + ' cameras (' + S.video.path + ')' })]),
      g.node, note,
      el('h4', { text: 'Compare two methods' }), cmp]);
  }

  function bestOf(S, pred) {
    var b = null;
    S.methods_eval.filter(pred).forEach(function (m) { if (b === null || S.mean_psnr[m] > S.mean_psnr[b]) b = m; });
    return b;
  }

  function evalBlock(B, S) {
    var dtu = state.bench === 'dtu';
    var ms = [];
    B.grid.forEach(function (row) { row.forEach(function (m) { if (m && S.methods_eval.indexOf(m) >= 0) ms.push(m); }); });
    var blk = el('section', { class: 'block' });
    blk.appendChild(el('h3', null, ['Target views', el('small', { text: S.views.length + ' views. Click an image to enlarge it.' })]));
    var W0 = S.size[0], H0 = S.size[1];
    function srcOf(v, m) {
      if (m === 'gt') return mu((dtu && state.masks) ? v.gt_masked : v.gt);
      return mu((dtu && state.masks) ? v.m[m].src_masked : v.m[m].src);
    }
    function psnrOf(v, m) { return (dtu && !state.masks) ? v.m[m].psnr_full : v.m[m].psnr; }
    if (dtu) {
      var on = el('button', { class: 'chip', 'aria-pressed': String(state.masks), text: 'With object masks (the DTU protocol)' });
      var off = el('button', { class: 'chip', 'aria-pressed': String(!state.masks), text: 'Without masks' });
      var setM = function (x) {
        state.masks = x; on.setAttribute('aria-pressed', String(x)); off.setAttribute('aria-pressed', String(!x));
        update();
      };
      on.addEventListener('click', function () { setM(true); });
      off.addEventListener('click', function () { setM(false); });
      blk.appendChild(el('div', { class: 'callout' }, [
        el('div', { class: 'seg', role: 'group', 'aria-label': 'masks' }, [on, off]),
        el('p', { text: 'As in the paper, the metrics are on the object masks, and the images are white outside the mask.' })]));
    }
    var thumbs = S.views.map(function (v, i) {
      return el('button', { class: 'vthumb', 'aria-pressed': String(i === state.view), title: v.name, 'aria-label': 'view ' + (i + 1),
        onclick: function () { state.view = i; update(); } }, [el('img', { src: mu(v.gt), alt: '', loading: 'lazy', draggable: 'false' })]);
    });
    var tstrip = strip('views', thumbs);
    blk.appendChild(tstrip);
    var grid = el('div', { class: 'grid' });
    var cells = {};
    function tile(m) {
      var img = el('img', { alt: label(m), draggable: 'false', decoding: 'async' });
      var score = m === 'gt' ? null : el('span', { class: 'score' });
      var f = el('figure', { class: 'tile' + (m === 'gt' ? ' gt' : ''), onclick: function () { zoom(img.src, (m === 'gt' ? 'Ground truth' : label(m)) +
        (score ? '  ' + score.textContent : '')); } }, [
        el('div', { class: 'ar' }, [spacer(W0, H0), img]),
        el('span', { class: 'tag' + (isOurs(m) ? ' ours' : ''), text: m === 'gt' ? 'Ground truth' : label(m) }), score]);
      cells[m] = { img: img, score: score };
      return f;
    }
    grid.appendChild(tile('gt'));
    groupsOf(ms).forEach(function (g) {
      grid.appendChild(el('div', { class: 'group-row', text: g[0] }));
      g[1].forEach(function (m) { grid.appendChild(tile(m)); });
    });
    blk.appendChild(grid);
    var opts = ['gt'].concat(ms);
    var cs = { a: bestOf(S, function (m) { return !isOurs(m); }) || 'gt', b: bestOf(S, isOurs) || 'gt' };
    var base = el('img', { alt: '', draggable: 'false' }), over = el('img', { class: 'over', alt: '', draggable: 'false' });
    var handle = el('div', { class: 'handle', 'aria-hidden': 'true' });
    var la = el('span', { class: 'lab left' }), lr = el('span', { class: 'lab right' });
    var box = el('div', { class: 'cmp' }, [el('div', { class: 'ar' }, [spacer(W0, H0), base, over]), handle, la, lr]);
    function setX(f) { f = Math.max(0, Math.min(1, f)); over.style.clipPath = over.style.webkitClipPath = 'inset(0 ' + ((1 - f) * 100) + '% 0 0)'; handle.style.left = (f * 100) + '%'; }
    dragSplit(box, setX);
    setX(0.5);
    var nameOf = function (m) { return m === 'gt' ? 'Ground truth' : label(m); };
    var selA = methodSelectLabelled(opts, cs.a, nameOf, function (m) { cs.a = m; update(); });
    var selB = methodSelectLabelled(opts, cs.b, nameOf, function (m) { cs.b = m; update(); });
    blk.appendChild(el('h4', { text: 'Compare two methods' }));
    blk.appendChild(el('div', { class: 'cmpblock' }, [
      el('div', { class: 'cmp-bar' }, [el('span', { text: 'Left' }), selA, el('span', { text: 'Right' }), selB,
        el('small', { class: 'muted', text: 'Drag the divider.' })]),
      el('div', { class: 'cmp-wrap' }, [box])]));
    var tbl = el('div', { class: 'means-wrap' });
    blk.appendChild(tbl);
    function update() {
      var V = S.views[state.view];
      thumbs.forEach(function (t, i) { t.setAttribute('aria-pressed', String(i === state.view)); });
      tstrip.reveal(thumbs[state.view]);
      var best = null;
      ms.forEach(function (m) { if (V.m[m] && (best === null || psnrOf(V, m) > psnrOf(V, best))) best = m; });
      Object.keys(cells).forEach(function (m) {
        cells[m].img.src = srcOf(V, m);
        if (cells[m].score) {
          cells[m].score.textContent = fmt(psnrOf(V, m)) + ' dB';
          cells[m].score.classList.toggle('best', m === best);
        }
      });
      base.src = srcOf(V, cs.b); over.src = srcOf(V, cs.a);
      la.textContent = nameOf(cs.a); lr.textContent = nameOf(cs.b);
      la.classList.toggle('ours', isOurs(cs.a)); lr.classList.toggle('ours', isOurs(cs.b));
      tbl.innerHTML = '';
      tbl.appendChild(meansTable(S, ms, dtu && !state.masks));
    }
    update();
    return blk;
  }
  function methodSelectLabelled(opts, cur, nameOf, onchange) {
    var s = el('select', { 'aria-label': 'method' });
    opts.forEach(function (m) {
      var o = el('option', { value: m, text: nameOf(m) });
      if (m === cur) o.selected = true;
      s.appendChild(o);
    });
    s.addEventListener('change', function () { onchange(s.value); });
    return s;
  }

  function meansTable(S, ms, full) {
    var mp = full ? S.mean_psnr_full : S.mean_psnr;
    var t = el('table', { class: 'means' });
    var head = full ? 'PSNR over the full image' : (state.bench === 'dtu' ? 'PSNR on the object masks' : 'PSNR');
    t.appendChild(el('caption', { text: 'This scene, mean over its target views (dB)' }));
    t.appendChild(el('tr', null, [el('th', { text: 'Method' }), el('th', { text: head })]));
    ms.slice().sort(function (a, b) { return mp[b] - mp[a]; }).forEach(function (m) {
      t.appendChild(el('tr', { class: isOurs(m) ? 'ours' : '' }, [el('td', { text: label(m) }), el('td', { text: fmt(mp[m]) })]));
    });
    return t;
  }

  function renderN3dv(box) {
    var N = M.n3dv, S = N.scenes[state.scene];
    var nScenes = N.n_scenes_all || N.order.length;
    var ip = videoGrid(S.inputs, [['', S.inputs.order]], 'inputs-grid');
    box.appendChild(el('section', { class: 'block' }, [el('h3', null, ['Input videos', el('small', { text: 'the 3 cameras every method sees' })]), ip.node]));
    var fv = S.freeview;
    var fg = videoGrid(fv, [['', fv.order]]);
    var fvc = videoCompare(fv, fv.order, fv.order.indexOf('sparsecam4d') >= 0 ? 'sparsecam4d' : fv.order[0], 'dipgs_plusplus');
    var pend = [];
    if (fv.order.indexOf('sparsecam4d') < 0) pend.push('SparseCam4D');
    if (fv.order.indexOf('neoverse') < 0) pend.push('NeoVerse');
    box.appendChild(el('section', { class: 'block' }, [
      el('h3', null, ['Free-view rendering', el('small', { text: 'the camera moves along a spiral while the video plays' })]),
      fg.node,
      pend.length ? el('p', { class: 'muted small', text: 'Pending: ' + pend.join(', ') + '.' }) : null,
      el('p', { class: 'muted small', text: 'SparseCam4D reconstructs the scene in its own coordinate frame, so its ' +
        'views can be slightly offset from the others.' }),
      el('h4', { text: 'Compare two methods' }), fvc]));
    var blk = el('section', { class: 'block' });
    var nAll = S.n_eval_all || S.eval.length;
    blk.appendChild(el('h3', null, ['Target cameras', el('small', { text: (nAll > S.eval.length ? S.eval.length + ' of its ' +
      nAll + ' target cameras' : S.eval.length + ' cameras') + ', all 300 frames' })]));
    if (state.view >= S.eval.length) state.view = 0;
    var camBtns = S.eval.map(function (e, i) {
      return el('button', { class: 'chip', 'aria-pressed': String(i === state.view), text: e.cam, onclick: function () {
        state.view = i; camBtns.forEach(function (b, j) { b.setAttribute('aria-pressed', String(j === i)); }); showCam(); } });
    });
    blk.appendChild(strip('cams', camBtns));
    var camBox = el('div', { class: 'cam-box' });
    blk.appendChild(camBox);
    box.appendChild(blk);
    function showCam() {
      var E = S.eval[state.view];
      players = players.filter(function (p) { if (p.camBlock) { p.destroy(); return false; } return true; });
      camBox.innerHTML = '';
      var g = videoGrid(E, [['', E.order]], 'n3-eval');
      var c = videoCompare(E, E.order, 'gt', 'dipgs_plusplus');
      g.player.camBlock = true;
      players[players.length - 1].camBlock = true;
      camBox.appendChild(g.node);
      camBox.appendChild(el('h4', { text: 'Compare two methods' }));
      camBox.appendChild(c);
      camBox.appendChild(n3Table('This camera, mean over its 300 frames', E.scores));
    }
    showCam();
    var mean = {};
    Object.keys(N.mean).forEach(function (m) { if (N.mean[m]) mean[m] = N.mean[m]; });
    var like = null;
    if (N.mean_sc4d_scenes) {
      like = {};
      Object.keys(N.mean_sc4d_scenes).forEach(function (m) { if (N.mean_sc4d_scenes[m]) like[m] = N.mean_sc4d_scenes[m]; });
    }
    blk.appendChild(el('div', { class: 'n3-tables' }, [
      n3Table('This scene, mean over its ' + nAll + ' target cameras and 300 frames', S.mean, S.sc4d_pending),
      n3Table('All ' + nScenes + ' scenes, mean over all their target cameras', mean, false, false),
      like ? n3Table('Like for like: the ' + N.mean.sparsecam4d.n + ' scenes SparseCam4D has finished (' +
        N.mean.sparsecam4d.scenes.join(', ') + ')', like, false, true) : null]));
    blk.appendChild(el('p', { class: 'muted small', text: 'As in the paper, the scores follow the evaluation code of ' +
      'SparseCam4D, and our run of SparseCam4D gives 20.56 dB against 21.91 dB in its paper.' }));
    if (N.mean.sparsecam4d && N.mean.sparsecam4d.n < nScenes) {
      var miss = N.order.filter(function (x) { return N.mean.sparsecam4d.scenes.indexOf(x) < 0; });
      blk.appendChild(el('p', { class: 'muted small', text: 'The Scenes column gives how many scenes each mean covers. ' +
        'SparseCam4D on ' + miss.join(', ') + ' is still running, so its mean covers ' + N.mean.sparsecam4d.n + ' of the ' +
        nScenes + ' scenes. The like-for-like table averages every method over the same ' + N.mean.sparsecam4d.n + ' scenes.' }));
    }
  }

  function n3Table(cap, scores, sc4dPending, showN) {
    var t = el('table', { class: 'means n3' });
    t.appendChild(el('caption', { text: cap }));
    t.appendChild(el('tr', null, ['Method', 'PSNR', 'SSIM', 'LPIPS'].concat(showN ? ['Scenes'] : []).map(function (h) { return el('th', { text: h }); })));
    ['dipgs_plusplus', 'sparsecam4d', 'neoverse'].forEach(function (m) {
      var s = scores[m];
      if (!s) {
        if (m === 'sparsecam4d' && sc4dPending) t.appendChild(el('tr', null, [el('td', { text: label(m) }), el('td', { colspan: '3', class: 'muted', text: 'pending (its run is not finished)' })]));
        return;
      }
      t.appendChild(el('tr', { class: isOurs(m) ? 'ours' : '' }, [el('td', { text: label(m) }), el('td', { text: fmt(s.PSNR) }),
        el('td', { text: fmt(s.SSIM, 3) }), el('td', { text: fmt(s.LPIPS, 3) }), showN ? el('td', { text: String(s.n) }) : null]));
    });
    return el('div', { class: 'means-wrap' }, [t]);
  }


  (function () {
    var b = document.getElementById('theme');
    if (!b) return;
    var key = 'dipgs-theme', cur = null;
    try { cur = localStorage.getItem(key); } catch (e) { }
    function apply() {
      if (cur) document.documentElement.setAttribute('data-theme', cur); else document.documentElement.removeAttribute('data-theme');
      b.textContent = cur === 'dark' ? 'Dark' : (cur === 'light' ? 'Light' : 'Auto');
    }
    b.addEventListener('click', function () {
      cur = cur === null ? 'light' : (cur === 'light' ? 'dark' : null);
      try { if (cur) localStorage.setItem(key, cur); else localStorage.removeItem(key); } catch (e) { }
      apply();
    });
    apply();
  })();

  (function () {
    var host = document.getElementById('hero');
    if (!host || !host.getAttribute('data-src')) return;
    var small = window.matchMedia && window.matchMedia('(max-width: 760px)').matches;
    var path = host.getAttribute(small ? 'data-small' : 'data-src'), poster = host.getAttribute('data-poster');
    var v = el('video', { controls: true, muted: true, playsinline: true, 'webkit-playsinline': true, preload: 'metadata',
      poster: mu(poster), 'aria-label': 'method video with narration and captions' });
    v.muted = true; v.defaultMuted = true; v.playsInline = true;
    v.src = mu(path);
    dataHooks.push(function () {
      var t = v.currentTime, wasPlaying = !v.paused;
      if (wasPlaying) v.dataset.auto = '1';
      v.poster = mu(poster);
      v.src = mu(path);
      v.addEventListener('loadedmetadata', function () {
        v.dataset.auto = '';
        if (t) { try { v.currentTime = t; } catch (e) { } }
        if (wasPlaying) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
      }, { once: true });
    });
    var btn = el('button', { class: 'sound-btn', type: 'button', 'aria-label': 'turn the sound on' });
    function label() {
      btn.innerHTML = (v.muted ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3z"/><path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2" fill="none"/></svg>Sound on'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3z"/><path d="M16 8a5 5 0 0 1 0 8M18.5 5.5a8.5 8.5 0 0 1 0 13" stroke="currentColor" stroke-width="2" fill="none"/></svg>Sound off');
      btn.setAttribute('aria-label', v.muted ? 'turn the sound on' : 'turn the sound off');
    }
    btn.addEventListener('click', function () {
      v.muted = !v.muted;
      if (!v.muted && v.paused) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
      label();
    });
    v.addEventListener('volumechange', label);
    label();
    var box = el('div', { class: 'mv-box' }, [v, btn]);
    host.appendChild(box);
    host.appendChild(el('div', { class: 'hero-cap' }, [
      el('span', { html: '<b>The method in about five minutes</b>, on real examples: Mip-NeRF 360 garden with 12 input ' +
        'views (DIP-GS++), LLFF fortress, and the dynamic N3DV scene cook_spinach. Narrated, with captions. The ' +
        'narration audio is AI generated.' })]));
    var userPaused = false;
    v.addEventListener('pause', function () { if (!v.ended && document.visibilityState === 'visible' && v.dataset.auto !== '1') userPaused = true; v.dataset.auto = ''; });
    v.addEventListener('play', function () { userPaused = false; });
    if (window.IntersectionObserver) {
      new IntersectionObserver(function (es) {
        es.forEach(function (e) {
          if (e.isIntersecting && e.intersectionRatio > 0.4) {
            if (!userPaused && v.paused && !v.ended) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
          } else if (!v.paused && v.muted) { v.dataset.auto = '1'; v.pause(); }
        });
      }, { threshold: [0, 0.4, 0.7] }).observe(box);
    }
  })();


  (function () {
    var host = document.getElementById('clips');
    if (!host || !M.clips) return;
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var vids = [];
    M.clips.forEach(function (c) {
      if (ORDER.indexOf(c.bench) < 0) return;
      var v = el('video', { muted: true, loop: true, playsinline: true, 'webkit-playsinline': true, preload: 'none',
        poster: mu(c.poster), disablepictureinpicture: true, 'aria-hidden': 'true' });
      v.muted = true; v.defaultMuted = true; v.playsInline = true;
      v.src = mu(c.src);
      vids.push(v);
      dataHooks.push(function () {
        var wasPlaying = !v.paused;
        v.poster = mu(c.poster);
        v.src = mu(c.src);
        if (wasPlaying) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
      });
      host.appendChild(el('a', { class: 'clip', href: '#' + c.bench + '/' + c.scene,
        'aria-label': NAMES[c.bench] + ' ' + c.name + ', ' + label(c.method), onclick: function (e) {
          e.preventDefault();
          selectBench(c.bench, c.scene);
          var bench = document.getElementById('bench'), bar = document.querySelector('.tabbar');
          var top = bench.getBoundingClientRect().top + window.pageYOffset - 56 - (bar ? bar.offsetHeight : 0) - 8;
          window.scrollTo({ top: Math.max(0, top), behavior: still ? 'auto' : 'smooth' });
        } }, [
        el('div', { class: 'clip-v' }, [spacer(c.w, c.h), v, el('span', { class: 'tag ours', text: label(c.method) })]),
        el('div', { class: 'clip-cap' }, [el('b', { text: NAMES[c.bench] }), ' ' + c.name, el('small', { text: c.views })])]));
    });
    if (still) return;
    function play(v) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
    if (!window.IntersectionObserver) { vids.forEach(play); return; }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) play(e.target); else if (!e.target.paused) e.target.pause(); });
    }, { threshold: 0.25 });
    vids.forEach(function (v) { io.observe(v); });
  })();

  (function () {
    var b = document.getElementById('data');
    var origPart = ORIG.indexOf('./') === 0 ? ORIG.slice(2) : ORIG;
    function show() { if (b) b.setAttribute('aria-checked', String(!(original && !origMissing))); }
    function rebase(s) {
      if (typeof s !== 'string') return s;
      if (s.indexOf(ORIG) === 0) return mu('media/' + s.slice(ORIG.length));
      if (s.indexOf(COMP) === 0) return mu('media/' + s.slice(COMP.length));
      return s;
    }
    function apply() {
      show();
      lb.classList.remove('on');
      Array.prototype.forEach.call(document.querySelectorAll('#bench img'), function (im) {
        var s = im.getAttribute('src'), n = rebase(s);
        if (n !== s) im.setAttribute('src', n);
      });
      players.forEach(function (p) { p.switchData(); });
      dataHooks.forEach(function (f) { f(); });
    }
    if (b) b.addEventListener('click', function () {
      original = !(original && !origMissing);
      origMissing = false;
      try { if (original) localStorage.setItem(DATA_KEY, 'original'); else localStorage.removeItem(DATA_KEY); } catch (e) { }
      apply();
      toast(original ? 'Loading the original data.' : 'Loading the compressed data.');
    });
    document.addEventListener('error', function (e) {
      var t = e.target;
      if (!original || origMissing || !t || (t.tagName !== 'IMG' && t.tagName !== 'VIDEO')) return;
      var s = (t.currentSrc || '') + ' ' + (t.getAttribute('src') || '');
      if (s.indexOf(origPart) < 0) return;
      origMissing = true;
      apply();
      toast('The original data could not be loaded here, so the page shows the compressed data.');
    }, true);
    show();
  })();

  (function () {
    var b = document.getElementById('copy-bib'), pre = document.getElementById('bib');
    if (!b || !pre) return;
    function done() { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1500); }
    function fallback() {
      var r = document.createRange(), s = window.getSelection();
      r.selectNodeContents(pre); s.removeAllRanges(); s.addRange(r);
      try { if (document.execCommand('copy')) done(); } catch (e) { }
    }
    b.addEventListener('click', function () {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(pre.textContent).then(done, fallback);
      else fallback();
    });
  })();

  var h = location.hash.replace('#', '').split('/');
  if (ORDER.indexOf(h[0]) >= 0) {
    selectBench(h[0], h[1]);
    var rs = document.getElementById('results');
    if (rs) setTimeout(function () { rs.scrollIntoView(); }, 0);
  }
  else if (ORDER.length) selectBench(ORDER.indexOf('llff') >= 0 ? 'llff' : ORDER[0]);
  window.addEventListener('hashchange', function () {
    var x = location.hash.replace('#', '').split('/');
    if (ORDER.indexOf(x[0]) >= 0 && (x[0] !== state.bench || (x[1] && x[1] !== state.scene))) selectBench(x[0], x[1]);
  });
})();
