/* Phone screens: video on top, the deck with the channel dial, then the channel list.
 * tv.js does the tuning, login, audio and settings; this file draws and listens for fingers. */
(function () {
  'use strict';
  var C = window.JioTVCore;
  if (!C) return;                       // a TV
  var app = window.JioTVzExo, TV = window.JioTVTV, S = C.S, L = C.L, d = document;
  var ROW = 64, STEP = 72;              // px, same as in touch.css
  var T = { map: null, items: [], rows: [], q: '', land: false, ctlTimer: 0, idle: 0 };
  function $(id) { return d.getElementById(id); }
  function el(tag, cls, text) { var n = d.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
  function logo(c) {
    var box = el('span', 'r-logo t-logo'), im = el('img');
    im.alt = ''; im.loading = 'lazy';
    im.onload = function () { C.tintTile(im); };
    im.onerror = function () { im.style.visibility = 'hidden'; };
    if (c.logo) im.src = c.logo; else im.style.visibility = 'hidden';
    box.appendChild(im);
    return box;
  }

  /* ---------- called by tv.js */
  // The channel changed, or a new channel list arrived.
  function sync() {
    if (S.map && T.map !== S.map) {
      T.map = S.map; D.items = [];
      C.buildCats(); C.filterItems();
      if (!L.items.length) { L.tab = 'all'; C.filterItems(); }
      list();
    } else if (!S.map) list();
    if (S.map) dialShow();
    deck(S.cur); tint(S.cur); paused(); marks();
  }

  function list() {
    chips();
    var q = T.q.toLowerCase(), box = $('t-rows'), empty = $('t-empty');
    T.items = !S.map ? [] : !q ? L.items : S.map.list.filter(function (c) { return c.name.toLowerCase().indexOf(q) >= 0 || String(c.num).indexOf(q) === 0; });
    empty.classList.toggle('hidden', !!T.items.length);
    empty.querySelector('button').classList.toggle('hidden', !!S.map);
    empty.querySelector('p').textContent = !S.map ? 'Sign in to load your channels.' : q ? 'No channel matches “' + T.q + '”.'
      : L.tab === 'fav' ? 'No favourites yet. Tap the star next to a channel to add it.' : 'No channels here.';
    // ponytail: every row is in the DOM; draw only the visible ones if lists grow past a few thousand.
    var frag = d.createDocumentFragment();
    T.rows = T.items.map(function (c, i) {
      var r = el('div', 't-row'), open = el('button', 't-open'), main = el('span', 't-main'), star = el('button', 't-star');
      r._now = el('span', 't-prog', [C.LANG[c.lang], C.CAT[c.cat]].filter(Boolean).join(', '));
      r._bar = el('i');
      main.appendChild(el('span', 't-title', c.name)); main.appendChild(r._now); main.appendChild(r._bar);
      open.appendChild(logo(c)); open.appendChild(main);
      star.setAttribute('aria-label', 'Favourite ' + c.name);
      open.onclick = function () { play(c); };
      star.onclick = function () { fav(c); };
      r._star = star;
      r.appendChild(open); r.appendChild(star);
      frag.appendChild(r);
      return r;
    });
    box.innerHTML = '';
    box.appendChild(frag);
    marks(); programmes();
  }
  window.JioTVTouch = { sync: sync, list: list };

  /* ---------- list */
  function chips() {
    var box = $('t-chips'), left = box.scrollLeft;
    box.innerHTML = '';
    if (!S.map) return;
    L.cats.forEach(function (c, i) {
      if (c.run && i) return;           // Sign in and Settings have their own buttons here
      var b = el('button', 't-chip' + (!T.q && c.k === L.tab ? ' on' : '') + (c.run ? ' lang' : ''), c.run ? c.t.replace('Language: All', 'All languages').replace('Language: ', '') : c.t);
      b.onclick = c.run || function () { L.tab = c.k; clearSearch(); C.filterItems(); list(); toTop(); };
      box.appendChild(b);
    });
    box.scrollLeft = left;
    var on = box.querySelector('.on');    // keep the chosen category in view
    if (on) box.scrollLeft = Math.min(Math.max(left, on.offsetLeft + on.offsetWidth + 16 - box.clientWidth), on.offsetLeft - 16);
  }
  function marks() {
    T.rows.forEach(function (r, i) {
      var c = T.items[i], on = !!S.favs[c.id];
      r.classList.toggle('cur', !!S.cur && S.cur.id === c.id);
      r._star.textContent = on ? '★' : '☆'; r._star.classList.toggle('on', on); r._star.setAttribute('aria-pressed', on);
    });
    $('t-fav').classList.toggle('on', !!S.cur && !!S.favs[S.cur.id]);
    $('t-fav').setAttribute('aria-pressed', !!S.cur && !!S.favs[S.cur.id]);
  }
  // What is on now, only for the rows on screen: every channel is one request.
  function programmes() {
    clearTimeout(T.idle);
    T.idle = setTimeout(function () {
      if (T.land || d.hidden) return;
      var body = $('t-body'), a = Math.max(0, Math.floor((body.scrollTop - $('t-rows').offsetTop) / ROW)), n = Math.ceil(body.clientHeight / ROW) + 1;
      T.items.slice(a, a + n).forEach(function (c, i) {
        var r = T.rows[a + i];
        C.getEPG(c.id).then(function (e) {
          var nn = C.nowNext(e);
          if (nn.now) { r._now.textContent = nn.now.showname || ''; r._bar.style.width = part(nn) + '%'; }
        });
      });
    }, 200);
  }
  function part(nn) { return Math.max(0, Math.min(100, (Date.now() - nn.s) / (nn.e - nn.s) * 100)).toFixed(1); }
  function toTop() {
    var body = $('t-body'), top = $('t-deck').offsetHeight;
    if (body.scrollTop > top) body.scrollTop = top;      // the search bar sticks there
  }
  function clearSearch() { T.q = ''; $('t-q').value = ''; $('t-q').blur(); }
  function play(c) {
    $('t-q').blur();
    S.activeTab = L.tab;
    C.tune(c, { instant: true });
  }
  function fav(c) {
    if (!c) return;
    C.toggleFav(c); C.buildCats();
    if (L.tab === 'fav' && !T.q) { C.filterItems(); list(); } else marks();
  }

  /* ---------- deck */
  function deck(c) {
    $('t-name').textContent = c ? c.name : 'Pick a channel';
    $('t-now').textContent = $('t-next').textContent = '';
    $('t-bar').firstChild.style.width = '0';
    if (!c || c !== S.cur) return;
    C.getEPG(c.id).then(function (e) {
      if (c !== S.cur || D.user) return;
      var nn = C.nowNext(e);
      $('t-now').textContent = nn.now ? nn.now.showname || '' : 'No programme information';
      $('t-next').textContent = nn.next ? C.hm(nn.next.startEpoch) + ' ' + (nn.next.showname || '') : '';
      $('t-bar').firstChild.style.width = nn.now ? part(nn) + '%' : '0';
    });
  }
  setInterval(function () { if (!D.user && !d.hidden && S.cur) { deck(S.cur); programmes(); } }, 60000);

  // The deck wears the channel's colour: the logo's average, counting vivid pixels most.
  function tint(c) {
    var st = $('t-deck').style;
    function neutral() { st.setProperty('--h', 222); st.setProperty('--s', '38%'); }
    if (!c || !c.logo) { neutral(); return; }
    var im = new Image();
    im.onload = function () {
      if (c !== S.cur) return;
      try {
        var cv = el('canvas'), g, px, sum = [0, 0, 0], w = 0;
        cv.width = cv.height = 16;
        g = cv.getContext('2d'); g.drawImage(im, 0, 0, 16, 16);
        px = g.getImageData(0, 0, 16, 16).data;
        for (var i = 0; i < px.length; i += 4) {
          var v = (Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2])) * px[i + 3] / 65025;
          v *= v; w += v;
          for (var j = 0; j < 3; j++) sum[j] += px[i + j] * v;
        }
        if (w < 2) { neutral(); return; }          // a grey, black or white logo
        st.setProperty('--h', hue(sum)); st.setProperty('--s', '58%');
      } catch (e) { neutral(); }                   // a remote logo can't be read
    };
    im.onerror = neutral;
    im.src = c.logo;
  }
  function hue(c) {
    var hi = Math.max(c[0], c[1], c[2]), k = hi - Math.min(c[0], c[1], c[2]);
    if (!k) return 222;
    var h = hi === c[0] ? (c[1] - c[2]) / k : hi === c[1] ? 2 + (c[2] - c[0]) / k : 4 + (c[0] - c[1]) / k;
    return Math.round((h * 60 + 360) % 360);
  }

  /* ---------- dial: drag the channels under the needle, let go to watch */
  var D = { items: [], cells: [], i: -1, down: false, user: false, timer: 0 }, dial = $('t-dial');
  function dialShow() {
    // Every channel in list order, so a category runs into the next one. Picked from Favourites: only those.
    var from = S.map.list;
    if (S.activeTab === 'fav') { from = from.filter(function (c) { return S.favs[c.id]; }); if (from.indexOf(S.cur) < 0) from = S.map.list; }
    if (from.length !== D.items.length || from.some(function (c, i) { return c !== D.items[i]; })) {
      D.items = from; D.i = -1;
      dial.innerHTML = '';
      D.cells = from.map(function (c) {
        var b = el('button', 't-cell');
        b.setAttribute('aria-label', c.name);
        b.appendChild(logo(c)); b.appendChild(el('b', '', c.numStr));
        b.onclick = function () { D.user = false; C.tune(c, { instant: true }); };
        dial.appendChild(b);
        return b;
      });
    }
    var i = S.cur ? from.indexOf(S.cur) : -1;
    point(i);
    if (i >= 0 && Math.abs(dial.scrollLeft - i * STEP) > 1) dial.scrollLeft = i * STEP;
  }
  function point(i) {
    if (D.cells[D.i]) D.cells[D.i].classList.remove('on');
    D.i = i;
    if (D.cells[i]) D.cells[i].classList.add('on');
  }
  function arm() { clearTimeout(D.timer); D.timer = setTimeout(settle, 180); }
  function settle() {
    if (D.down || !D.user) return;
    D.user = false;
    var c = D.items[D.i];
    if (c && c !== S.cur) C.tune(c, { instant: true }); else deck(S.cur);
  }
  dial.addEventListener('touchstart', function () { D.down = D.user = true; }, { passive: true });
  ['touchend', 'touchcancel'].forEach(function (t) { dial.addEventListener(t, function () { D.down = false; arm(); }); });
  dial.addEventListener('scroll', function () {
    if (!D.user) return;                           // moved by us
    var i = Math.max(0, Math.min(D.items.length - 1, Math.round(dial.scrollLeft / STEP)));
    if (i !== D.i) { point(i); app.tick(); deck(D.items[i]); }
    arm(); if (T.land) controls(true);
  });
  function step(n) {
    if (!D.items.length) return;
    app.tick();
    C.tune(D.items[(Math.max(D.i, 0) + n + D.items.length) % D.items.length]);
  }

  /* ---------- video: tap for controls, swipe for the next channel */
  function controls(on) {
    clearTimeout(T.ctlTimer);
    $('touch').classList.toggle('ctl', on);
    if (on) T.ctlTimer = setTimeout(function () { if (!D.down) controls(false); }, 4000);
  }
  function paused() { $('touch').classList.toggle('paused', !!S.userPaused); $('t-pause').setAttribute('aria-label', S.userPaused ? 'Play' : 'Pause'); }
  var from = null, video = $('t-video');
  video.addEventListener('touchstart', function (e) { from = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
  video.addEventListener('touchcancel', function () { from = null; });
  video.addEventListener('touchend', function (e) {
    if (!from) return;
    var t = e.changedTouches[0], dx = t.clientX - from[0], dy = t.clientY - from[1];
    from = null;
    if (Math.abs(dy) > 50 && Math.abs(dy) > Math.abs(dx) * 1.5) step(dy < 0 ? 1 : -1);
  });
  video.onclick = function () {
    if (S.asleep) TV.handleKey('Enter');
    else if (S.loggedIn === false) window.jtvzOpenLogin();
    else if ($('status').className === 'err' && S.cur) C.tune(S.cur, { instant: true, force: true });
    else controls(!$('touch').classList.contains('ctl'));
  };
  $('t-pause').onclick = function (e) { e.stopPropagation(); TV.handleKey('MediaPlayPause'); paused(); controls(true); };

  /* ---------- buttons, search, sheets */
  $('t-fav').onclick = function () { fav(S.cur); };
  $('t-audio').onclick = C.openAudio;
  $('t-full').onclick = function () { app.setFullscreen(!T.land); };
  $('t-set').onclick = C.openSettings;
  $('t-empty').querySelector('button').onclick = function () { window.jtvzOpenLogin(); };
  var typing = 0;
  $('t-q').oninput = function () { T.q = this.value.trim(); clearTimeout(typing); typing = setTimeout(function () { list(); toTop(); }, 120); };
  $('t-q').onkeydown = function (e) { if (e.key === 'Enter') this.blur(); };
  $('t-body').addEventListener('scroll', programmes, { passive: true });
  [['pick', C.PK], ['settings', C.ST]].forEach(function (x) {
    $(x[0]).addEventListener('click', function (e) {
      if (e.target === this) { TV.handleKey('Back'); return; }
      var row = e.target.closest('.set-row');
      if (!row) return;
      x[1].fi = [].indexOf.call(row.parentNode.children, row);
      TV.handleKey('Enter');
    });
  });
  var retry = el('div', 't-retry'), again = el('button', '', 'Try again'), login = el('button', '', 'Sign in');
  again.onclick = function () { TV.handleKey('Enter'); };
  login.onclick = function () { window.jtvzOpenLogin(); };
  retry.appendChild(again); retry.appendChild(login); $('splash').appendChild(retry);

  // Android's Back button comes in here.
  var handleKey = TV.handleKey;
  TV.handleKey = function (key) {
    if (key === 'Back' && S.mode === 'watch' && !S.asleep) {
      if (T.land) { app.setFullscreen(false); return true; }
      if (T.q) { clearSearch(); list(); return true; }
    }
    return handleKey(key);
  };

  window.onOrient = function (portrait) {
    T.land = !portrait;
    d.documentElement.classList.toggle('land', T.land);
    $('t-full').setAttribute('aria-label', T.land ? 'Exit fullscreen' : 'Fullscreen');
    if (T.land) $('t-q').blur(); else programmes();
    controls(T.land);
  };
  d.documentElement.classList.add('phone');
  $('touch').classList.remove('hidden');
  window.onOrient(app.isPortrait());
  sync();
})();
