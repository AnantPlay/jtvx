/* JioTVx TV interface. One full-screen page over the video; every remote key is handled here.
 * The app around it plays the video (ExoPlayer) and is reached through window.JioTVzExo.
 */
(function () {
  'use strict';

  window.onExoPlaying = function () { S.playing = true; S.retries = 0; setStatus(null); };
  window.onExoBuffering = function () { if (S.playing) setStatus('wait'); };
  window.onExoError = function (code, msg) { failSoft('EXO ' + code + ': ' + (msg || 'err')); };
  window.onExoTracks = function (tracks) {
    S.exoTracks = tracks || [];
    // ExoPlayer matches by language code. Some streams only carry a label ("Hindi"), so match that here, once per tune.
    var want = wantedAudio(S.cur), hit = bestTrack(S.exoTracks, want);
    if (!S.audioFixed && hit && !hit.active) { S.audioFixed = true; window.JioTVzExo.setAudioTrack(hit.id); }
    if (S.mode === 'bar') paintBar();
  };
  function absUrl(u) { return !u || /^https?:/i.test(u) ? u || '' : location.origin + u; }

  // On a phone, touch.js draws the screen and this file only does the work behind it.
  var PHONE = !!(window.JioTVzExo && window.JioTVzExo.isPhone && window.JioTVzExo.isPhone());

  /* ------------------------------------------------------------------ utils */
  var d = document;
  function $(id) { return d.getElementById(id); }
  function el(tag, cls, text) {
    var n = d.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function pad(n, w) { var s = String(n); while (s.length < (w || 3)) s = '0' + s; return s; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lsGet(k, def) { try { var v = localStorage.getItem(k); return v === null ? def : v; } catch (e) { return def; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  function lsJSON(k, def) { try { var v = JSON.parse(lsGet(k, 'null')); return v === null ? def : v; } catch (e) { return def; } }

  var K = {
    last: 'tv_last_v1', prev: 'tv_prev_v1', fav: 'tv_fav_v1', cache: 'tv_channels_v1',
    audio: 'tv_audio_v1', audioPref: 'tv_audio_pref_v1', lang: 'tv_lang_v1', ar: 'tv_aspect_v1', q: 'tv_quality_v1'
  };
  var CAT = { 5: 'Entertainment', 6: 'Movies', 7: 'Kids', 8: 'Sports', 9: 'Lifestyle', 10: 'Infotainment', 12: 'News',
    13: 'Music', 15: 'Devotional', 16: 'Business', 17: 'Educational', 18: 'Shopping', 19: 'JioDarshan' };
  var LANG = { 1: 'Hindi', 2: 'Marathi', 3: 'Punjabi', 4: 'Urdu', 5: 'Bengali', 6: 'English', 7: 'Malayalam', 8: 'Tamil',
    9: 'Gujarati', 10: 'Odia', 11: 'Telugu', 12: 'Bhojpuri', 13: 'Kannada', 14: 'Assamese', 15: 'Nepali', 16: 'French', 18: 'Other' };
  // Order of the categories, in the list and for channel up and down.
  var CAT_ORDER = [5, 6, 7, 8, 13, 12, 16, 10, 9, 17, 15, 19, 18];
  var CODE = { 1: 'hi', 2: 'mr', 3: 'pa', 4: 'ur', 5: 'bn', 6: 'en', 7: 'ml', 8: 'ta', 9: 'gu', 10: 'or', 11: 'te', 12: 'bho', 13: 'kn', 14: 'as', 15: 'ne', 16: 'fr' };

  /* ------------------------------------------------------------- scaling */
  function fit() {
    if (PHONE) { d.documentElement.style.fontSize = '10px'; return; }
    // Design canvas is 80rem x 45rem (16:9). Works for any WebView density.
    var px = Math.min(window.innerWidth / 80, window.innerHeight / 45);
    d.documentElement.style.fontSize = Math.max(6, px) + 'px';
  }
  fit();
  window.addEventListener('resize', fit);

  /* --------------------------------------------------------------- state */
  var S = {
    map: null,            // { list, byNum, byId, idx, numStrs }
    cur: null, prev: null,
    favs: {},             // id -> true
    quality: lsGet(K.q, 'auto'),
    aspect: lsGet(K.ar, 'fit'),
    tuneSeq: 0, tuneTimer: null,
    playing: false, loadAt: 0, retries: 0,
    asleep: false, sleepTimer: null, sleepMin: 0,
    bannerTimer: null, bannerOn: false, bannerExpanded: false,
    toastTimer: null, statusTimer: null,
    lastZap: 0, lastBackAt: 0,
    histPushed: false, ignorePop: 0,
    mode: 'watch',        // watch | bar | list | pad | settings | pick | login
    activeTab: 'all', langs: lsGet(K.lang, '').split(',').filter(Boolean),   // languages to show, first one first; none means all
    raw: [], overrides: {}, exoTracks: [], audioFixed: false
  };

  /* ---------------------------------------------------------- channel map */
  function logoUrl(c) {
    var l = c && c.logoUrl ? String(c.logoUrl).trim() : '';
    if (!l) return '';
    if (/^(https?:)?\/\//.test(l) || l.charAt(0) === '/') return l;
    return '/jtvimage/' + l;
  }

  // Give each logo a tile that opposes it: dark tile behind a light/white logo, light behind a dark one.
  // Broadcaster logos vary, so one tile colour can't contrast with all; measure brightness and choose.
  function tintTile(img) {
    var tile = img.parentNode;
    if (!tile) return;
    try {
      var cv = tintTile._cv || (tintTile._cv = d.createElement('canvas'));
      cv.width = cv.height = 16;
      var g = cv.getContext('2d');
      g.clearRect(0, 0, 16, 16);
      g.drawImage(img, 0, 0, 16, 16);
      var px = g.getImageData(0, 0, 16, 16).data, sumLum = 0, sumA = 0;
      for (var i = 0; i < px.length; i += 4) {
        var a = px[i + 3];
        if (a < 24) continue;                // ignore near-transparent pixels
        sumLum += (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) * a;
        sumA += a;
      }
      tile.classList.toggle('logo-dark', sumA > 0 && sumLum / sumA > 140);
    } catch (e) {
      tile.classList.remove('logo-dark');    // a remote logo taints the canvas: keep the light tile
    }
  }


  // Only the chosen languages, one language after the other, and inside a language one category after the other.
  // Channel up and down follow this order, so they stay in a category until it runs out. Numbers never change.
  function arrange(chans) {
    var langs = S.langs.filter(function (k) { return chans.some(function (c) { return String(c.lang) === k; }); });
    var order = langs, count = {};
    if (langs.length) chans = chans.filter(function (c) { return langs.indexOf(String(c.lang)) >= 0; });
    else {                                   // all languages: the biggest first
      chans.forEach(function (c) { count[c.lang] = (count[c.lang] || 0) + 1; });
      order = Object.keys(count).sort(function (a, b) { return (LANG[b] ? count[b] : 0) - (LANG[a] ? count[a] : 0); });
    }
    function cat(c) { var i = CAT_ORDER.indexOf(Number(c.cat)); return i < 0 ? 99 : i; }
    function lang(c) { return order.indexOf(String(c.lang)); }
    return chans.sort(function (a, b) { return lang(a) - lang(b) || cat(a) - cat(b) || a.num - b.num; });
  }
  function setMap(raw, overrides) {
    S.raw = raw; S.overrides = overrides;
    S.map = buildMap(raw, overrides);
    if (S.cur) S.cur = S.map.byId[S.cur.id] || S.cur;      // the same channel in the new list
    if (S.prev) S.prev = S.map.byId[S.prev.id] || S.prev;
  }

  function buildMap(raw, overrides) {
    overrides = overrides || {};
    var seen = {}, uniq = [], used = {}, assigned = [], i;
    for (i = 0; i < raw.length; i++) {
      var c = raw[i];
      if (!c || c.channel_id === undefined || c.channel_id === null) continue;
      var id = String(c.channel_id);
      if (seen[id]) continue;
      seen[id] = true;
      uniq.push(c);
    }
    function wanted(c) {
      var id = String(c.channel_id);
      var nm = String(c.channel_name || '').toLowerCase();
      var cands = [overrides[id], overrides[nm], c.lcn, c.channel_number, c.channelNumber, c.chno];
      for (var j = 0; j < cands.length; j++) {
        var n = parseInt(String(cands[j] === undefined || cands[j] === null ? '' : cands[j]), 10);
        if (isFinite(n) && n > 0 && n < 10000) return n;
      }
      return 0;
    }
    for (i = 0; i < uniq.length; i++) {
      var n = wanted(uniq[i]);
      if (n && !used[n]) { used[n] = true; assigned[i] = n; } else assigned[i] = 0;
    }
    var seq = 1, list = [];
    for (i = 0; i < uniq.length; i++) {
      var num = assigned[i];
      if (!num) { while (used[seq]) seq++; num = seq; used[num] = true; }
      var u = uniq[i];
      list.push({
        id: String(u.channel_id), name: String(u.channel_name || u.channel_id), num: num, numStr: pad(num),
        logo: logoUrl(u), hd: !!u.isHD, premium: !!u.requiresSubscription,
        cat: u.channelCategoryId, lang: u.channelLanguageId
      });
    }
    list = arrange(list);
    var byNum = {}, byId = {}, idx = {}, numStrs = [];
    for (i = 0; i < list.length; i++) {
      byNum[list[i].num] = list[i]; byId[list[i].id] = list[i]; idx[list[i].id] = i; numStrs.push(String(list[i].num));
    }
    return { list: list, byNum: byNum, byId: byId, idx: idx, numStrs: numStrs };
  }

  function hasLonger(s) {
    var a = S.map.numStrs;
    for (var i = 0; i < a.length; i++) if (a[i].length > s.length && a[i].indexOf(s) === 0) return true;
    return false;
  }

  /* ------------------------------------------------------------- favourites */
  S.favs = lsJSON(K.fav, {}) || {};
  function toggleFav(ch) {
    if (!ch) return false;
    if (S.favs[ch.id]) delete S.favs[ch.id]; else S.favs[ch.id] = true;
    lsSet(K.fav, JSON.stringify(S.favs));
    toast(S.favs[ch.id] ? '★  Added to Favourites' : '☆  Removed from Favourites');
    if (S.cur && S.cur.id === ch.id) $('b-fav').classList.toggle('hidden', !S.favs[ch.id]);
    return !!S.favs[ch.id];
  }

  /* ------------------------------------------------------------------ EPG */
  var epgCache = {};
  function ms(x) { x = Number(x); return x > 0 && x < 1e12 ? x * 1000 : x; }
  function getEPG(id) {
    var c = epgCache[id];
    if (c && c.v && Date.now() - c.t < 300000) return Promise.resolve(c.v);
    if (c && c.p) return c.p;
    var p = fetch('/epg/' + encodeURIComponent(id) + '/0')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return { list: (j && Array.isArray(j.epg)) ? j.epg : [] }; })
      .catch(function () { return { list: [] }; })
      .then(function (v) { epgCache[id] = { t: Date.now(), v: v }; return v; });
    epgCache[id] = { t: Date.now(), p: p };
    return p;
  }
  function nowNext(epg) {
    var now = Date.now(), list = (epg && epg.list) || [];
    for (var i = 0; i < list.length; i++) {
      var s = ms(list[i].startEpoch), e = ms(list[i].endEpoch);
      if (s <= now && now < e) return { now: list[i], next: list[i + 1] || null, s: s, e: e };
    }
    return { now: null, next: null };
  }
  function hm(t) {
    t = ms(t);
    if (!t) return '';
    try { return new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }); } catch (e) { return ''; }
  }

  /* ---------------------------------------------------------------- toast */
  function toast(msg, dur) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(function () { t.classList.add('hidden'); }, dur || 2200);
  }

  /* --------------------------------------------------------------- status */
  function setStatus(kind, title, sub) {
    var s = $('status');
    clearTimeout(S.statusTimer);
    if (!kind) { s.classList.add('hidden'); return; }
    s.className = kind === 'err' ? 'err' : '';
    $('status-title').textContent = title || '';
    $('status-sub').textContent = sub || '';
    // Don't flash the spinner for quick buffering blips.
    if (kind === 'wait') {
      s.classList.add('hidden');
      S.statusTimer = setTimeout(function () { s.classList.remove('hidden'); }, 700);
    }
  }

  /* --------------------------------------------------------------- banner */
  function setClock() {
    var n = new Date(), t = '';
    try { t = n.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }); } catch (e) { /* */ }
    $('b-clock').textContent = t;
  }
  setInterval(function () { if (S.bannerOn) setClock(); }, 15000);

  function fillBannerEPG(ch, epg) {
    if (!S.cur || S.cur.id !== ch.id) return;
    var nn = nowNext(epg);
    var cats = [];
    if (LANG[ch.lang]) cats.push(LANG[ch.lang]);
    if (CAT[ch.cat]) cats.push(CAT[ch.cat]);
    $('b-meta').textContent = cats.join(' · ');
    if (nn.now) {
      $('b-now-title').textContent = nn.now.showname || '';
      $('b-now-time').textContent = hm(nn.s) + ' – ' + hm(nn.e);
      var pct = clamp(((Date.now() - nn.s) / (nn.e - nn.s)) * 100, 0, 100);
      $('b-bar-fill').style.width = pct.toFixed(1) + '%';
      $('b-desc').textContent = nn.now.description || '';
    } else {
      $('b-now-title').textContent = 'Programme information not available';
      $('b-now-time').textContent = '';
      $('b-bar-fill').style.width = '0';
      $('b-desc').textContent = '';
    }
    if (nn.next) {
      $('b-next-title').textContent = nn.next.showname || '';
      $('b-next-time').textContent = hm(nn.next.startEpoch);
    } else {
      $('b-next-title').textContent = '';
      $('b-next-time').textContent = '';
    }
  }

  function showBanner(ch, expanded, sticky) {
    ch = ch || S.cur;
    if (!ch || PHONE) return;
    $('b-num').textContent = ch.numStr;
    var img = $('b-logo');
    if (ch.logo) {
      if (img.getAttribute('data-s') !== ch.logo) {
        if (img.parentNode) img.parentNode.classList.remove('logo-dark');
        img.onload = function () { tintTile(this); };
        img.src = ch.logo; img.setAttribute('data-s', ch.logo);
      }
      img.style.visibility = 'visible';
    } else img.style.visibility = 'hidden';
    $('b-name').textContent = ch.name;
    $('b-hd').classList.toggle('hidden', !ch.hd);
    $('b-prem').classList.toggle('hidden', !ch.premium);
    $('b-fav').classList.toggle('hidden', !S.favs[ch.id]);
    $('b-meta').textContent = '';
    $('b-now-title').textContent = 'Loading programme…';
    $('b-now-time').textContent = '';
    $('b-next-title').textContent = '';
    $('b-next-time').textContent = '';
    $('b-bar-fill').style.width = '0';
    $('b-desc').textContent = '';
    setClock();
    var b = $('banner');
    b.classList.remove('hidden');
    b.classList.toggle('expanded', !!expanded);
    S.bannerOn = true; S.bannerExpanded = !!expanded;
    clearTimeout(S.bannerTimer);
    if (!sticky) S.bannerTimer = setTimeout(hideBanner, expanded ? 10000 : 5000);
    if (S.mode === 'bar') armBar();
    getEPG(ch.id).then(function (e) { fillBannerEPG(ch, e); });
  }
  function hideBanner() {
    clearTimeout(S.bannerTimer);
    $('banner').classList.add('hidden');
    S.bannerOn = false; S.bannerExpanded = false;
  }

  /* ------------------------------------------------------ number entry */
  var E = { buf: '', timer: null, active: false };

  function entryRender(label, ch, bad, msg) {
    var box = $('entry'), digits = $('e-digits'), prev = $('e-preview');
    box.classList.remove('hidden');
    box.classList.toggle('bad', !!bad);
    $('e-label').textContent = label || 'CHANNEL';
    var html = '';
    var b = E.buf, i;
    for (i = 0; i < Math.max(3, b.length); i++) {
      html += i < b.length ? '<span>' + b.charAt(i) + '</span>' : '<span class="ph">–</span>';
    }
    digits.innerHTML = html;
    prev.innerHTML = '';
    if (ch) {
      if (ch.logo) { var im = d.createElement('img'); im.src = ch.logo; im.onerror = function () { im.style.display = 'none'; }; prev.appendChild(im); }
      prev.appendChild(d.createTextNode(ch.name));
    } else if (msg) prev.textContent = msg;
  }
  function entryHide() {
    clearTimeout(E.timer);
    E.buf = ''; E.active = false;
    $('entry').classList.add('hidden');
  }
  function entryDigit(dg) {
    if (!S.map) return;
    clearTimeout(E.timer);
    E.buf = E.buf.length >= 4 ? dg : E.buf + dg;
    E.active = true;
    var n = parseInt(E.buf, 10);
    var ch = n > 0 ? S.map.byNum[n] : null;
    var allZero = /^0+$/.test(E.buf);
    entryRender('CHANNEL', ch, n > 0 && !ch && E.buf.length >= 3, allZero && S.prev ? 'Last channel: ' + S.prev.numStr + ' ' + S.prev.name : (n > 0 && !ch && E.buf.length >= 3 ? 'No such channel' : ''));
    var wait = 1700;
    if (ch && (E.buf.charAt(0) === '0' ? E.buf.length >= 3 : !hasLonger(String(n)))) wait = 550;
    if (E.buf.length >= 4) wait = 300;
    E.timer = setTimeout(entryCommit, wait);
  }
  function entryCommit() {
    clearTimeout(E.timer);
    if (!E.buf) { entryHide(); return; }
    var buf = E.buf, n = parseInt(buf, 10);
    if (/^0+$/.test(buf)) { entryHide(); recall(); return; }
    var ch = S.map ? S.map.byNum[n] : null;
    if (ch) { entryHide(); tune(ch, { instant: true }); return; }
    E.buf = pad(n, 3);
    entryRender('NOT FOUND', null, true, 'Channel ' + pad(n, 3) + ' is not available');
    E.active = false;
    E.timer = setTimeout(entryHide, 1800);
  }

  /* ---------------------------------------------------------------- tune */
  function tune(ch, opts) {
    if (!ch) return;
    opts = opts || {};
    if (S.asleep) wake(true);
    if (!opts.force && S.cur && S.cur.id === ch.id && S.playing) {
      // Already watching this channel: just confirm it, don't reload the stream.
      closeAll(); entryHide(); openBar(false);
      return;
    }
    if (S.cur && S.cur.id !== ch.id) { S.prev = S.cur; lsSet(K.prev, S.prev.id); }
    S.cur = ch; lsSet(K.last, ch.id);
    closeAll();
    entryHide();
    openBar(false);
    S.playing = false; S.retries = 0; S.userPaused = false;
    setStatus('wait', '', '');
    clearTimeout(S.tuneTimer);
    var seq = ++S.tuneSeq;
    S.tuneTimer = setTimeout(function () { loadPlayer(ch, seq, false); }, opts.instant ? 40 : 380);
  }
  function zap(delta) {
    if (!S.map || !S.map.list.length) return;
    var now = Date.now();
    if (now - S.lastZap < 110) return;
    S.lastZap = now;
    var list = S.map.list;
    var _useFav = (S.activeTab === 'fav') || (lsGet('tv_boot_fav_v1', 'off') === 'on' && (!S.cur || !!S.favs[S.cur.id]));
    if (_useFav) {
      var _fl = S.map.list.filter(function (c) { return !!S.favs[c.id]; });
      if (_fl.length > 0) list = _fl;
    }
    var i = -1;
    if (S.cur) {
      for (var _zi = 0; _zi < list.length; _zi++) {
        if (list[_zi].id === S.cur.id) { i = _zi; break; }
      }
    }
    if (i < 0) i = delta > 0 ? -1 : 0;
    i = (i + delta + list.length) % list.length;
    tune(list[i]);
  }
  function recall() {
    if (S.prev) tune(S.prev, { instant: true });
    else toast('No previous channel yet');
  }

  function loadPlayer(ch, seq, isRetry) {
    if (S.loggedIn === false) {
      S.playing = false;
      window.JioTVzExo.stop();
      setStatus('err', 'Sign in to watch', PHONE ? 'Tap here to sign in' : 'Press OK, then Sign in');
      return;
    }
    fetch('/api/stream/' + encodeURIComponent(ch.id) + '?q=' + encodeURIComponent(S.quality || 'auto'))
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (st) {
        if (seq !== S.tuneSeq) return;            // user already zapped on
        // Last try of a protected stream: the plain HLS version, if the channel has one.
        var hls = S.retries >= 2 && st.hls, url = hls || st.url;
        if (isRetry && url.charAt(0) === '/') url += (url.indexOf('?') >= 0 ? '&' : '?') + '_r=' + Date.now();
        S.playing = false; S.loadAt = Date.now();
        S.exoTracks = []; S.audioFixed = false;
        window.JioTVzExo.play(absUrl(url), hls ? '' : absUrl(st.license), wantedAudio(ch).map(function (w) { return w.lang; }).filter(Boolean).join(','));
      })
      .catch(function (e) { if (seq === S.tuneSeq) failSoft(e.message); });
  }
  function applyAspect() { window.JioTVzExo.setResizeMode(S.aspect); }

  function failSoft(why) {
    if (!S.cur || S.asleep) return;
    if (S.retries < 2) {
      S.retries++;
      setStatus('wait', 'Reconnecting…', '');
      var seq = S.tuneSeq;
      setTimeout(function () { if (seq === S.tuneSeq) loadPlayer(S.cur, seq, true); }, 600);
    } else {
      var msg = S.cur.premium ? 'This channel may need an extra subscription' : 'Check your internet connection';
      setStatus('err', PHONE ? 'Channel unavailable. Tap to try again' : 'Channel unavailable', msg + '  ·  ' + why);
      showBanner(S.cur, false, true);
    }
  }
  // Watchdog: never started.
  setInterval(function () {
    if (S.asleep || !S.cur || S.mode === 'boot' || S.loggedIn === false) return;
    if (!S.playing && !S.userPaused && S.loadAt && Date.now() - S.loadAt > 30000) { S.loadAt = Date.now(); failSoft('No signal'); }
  }, 4000);

  /* ------------------------------------------------------------ list panel */
  var L = { zone: 'rows', ci: 0, ri: 0, tab: 'all', items: [], cats: [], pool: [], vis: 8, rowH: 0 };
  function favList() { return S.map.list.filter(function (c) { return !!S.favs[c.id]; }); }
  function buildCats() {
    var n = {}, all = 0;
    S.map.list.forEach(function (c) { all++; if (CAT[c.cat]) n[c.cat] = (n[c.cat] || 0) + 1; });
    L.cats = [{ t: langLabel(), run: pickLang }, { k: 'fav', t: '★ Favourites', n: favList().length }, { k: 'all', t: 'All channels', n: all }];
    CAT_ORDER.filter(function (k) { return n[k]; }).forEach(function (k) { L.cats.push({ k: 'c' + k, t: CAT[k], n: n[k] }); });
    if (S.loggedIn === false) L.cats.push({ t: 'Sign in', run: signIn });
    L.cats.push({ t: 'Settings', run: openSettings });
    var box = $('cats');
    box.innerHTML = '';
    L.cats.forEach(function (c) {
      c.el = el('div', 'cat' + (c.run ? ' act' : ''));
      c.el.appendChild(el('span', '', c.t));
      if (!c.run) c.el.appendChild(el('em', '', String(c.n)));
      box.appendChild(c.el);
    });
  }
  function catIndex(k) { for (var i = 0; i < L.cats.length; i++) if (L.cats[i].k === k) return i; return 2; }
  function filterItems() {
    var k = L.tab;
    L.items = k === 'fav' ? favList() : S.map.list.filter(function (c) { return k === 'all' || 'c' + c.cat === k; });
  }
  function scrollTo(box, item) {
    if (item.offsetTop < box.scrollTop) box.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = item.offsetTop + item.offsetHeight - box.clientHeight;
  }
  var HINTS = {
    cats: [['OK', 'Open'], ['▲▼', 'Categories']],
    rows: [['OK', 'Watch'], ['▶', 'Favourite button'], ['◀', 'Categories']],
    star: [['OK', 'Add or remove favourite'], ['◀', 'Back to channel']]
  };
  function paintCats() {
    L.cats.forEach(function (c, i) {
      c.el.classList.toggle('on', c.k === L.tab);
      c.el.classList.toggle('focus', L.zone === 'cats' && i === L.ci);
    });
    if (L.zone === 'cats') scrollTo($('cats'), L.cats[L.ci].el);
    $('l-title').textContent = L.cats[catIndex(L.tab)].t;
    var h = $('l-hint');
    h.innerHTML = '';
    HINTS[L.zone].forEach(function (x) { var sp = el('span'); sp.appendChild(el('b', '', x[0])); sp.appendChild(d.createTextNode(' ' + x[1])); h.appendChild(sp); });
  }
  function measureRows() {
    var box = $('rows');
    var rem = parseFloat(getComputedStyle(d.documentElement).fontSize) || 15;
    var h = box.clientHeight || rem * 20;
    L.vis = Math.max(4, Math.round(h / (rem * 4.7)));
    L.rowH = Math.floor(h / L.vis);          // rows share the panel height evenly
    box.innerHTML = '';
    L.pool = [];
    for (var i = 0; i < L.vis; i++) {
      var r = el('div', 'row');
      r.style.height = (L.rowH - 4) + 'px';
      r.style.top = (i * L.rowH) + 'px';
      var n = el('div', 'r-num'), lg = el('div', 'r-logo'), im = d.createElement('img'), mn = el('div', 'r-main'), nm = el('div', 'r-name'), sb = el('div', 'r-sub'), bd = el('div', 'r-badges'), st = el('div', 'r-star');
      im.onerror = function () { this.style.visibility = 'hidden'; if (this.parentNode) this.parentNode.classList.remove('logo-dark'); };
      im.onload = function () { tintTile(this); };
      lg.appendChild(im);
      mn.appendChild(nm); mn.appendChild(sb);
      r.appendChild(n); r.appendChild(lg); r.appendChild(mn); r.appendChild(bd); r.appendChild(st);
      r._n = n; r._i = im; r._lg = lg; r._nm = nm; r._sb = sb; r._bd = bd; r._st = st;
      box.appendChild(r);
      L.pool.push(r);
    }
  }
  function paintRows() {
    var n = L.items.length;
    $('l-count').textContent = '(' + n + ')';
    var empty = $('l-empty');
    if (!n) {
      empty.classList.remove('hidden'); $('rows').style.display = 'none';
      empty.textContent = L.tab === 'fav' ? 'No favourites yet.\nGo to any channel, press ▶ for its star, then OK.' : 'No channels here.';
      empty.style.whiteSpace = 'pre-line';
      $('l-detail').style.visibility = 'hidden';
      return;
    }
    empty.classList.add('hidden'); $('rows').style.display = '';
    $('l-detail').style.visibility = 'visible';
    L.ri = clamp(L.ri, 0, n - 1);
    var start = clamp(L.ri - Math.floor(L.vis / 2), 0, Math.max(0, n - L.vis));
    for (var i = 0; i < L.pool.length; i++) {
      var r = L.pool[i], idx = start + i, c = L.items[idx];
      if (!c) { r.style.display = 'none'; continue; }
      r.style.display = '';
      r._n.textContent = c.numStr;
      r._nm.textContent = c.name;
      if (r._i.getAttribute('data-s') !== c.logo) { r._lg.classList.remove('logo-dark'); r._i.style.visibility = c.logo ? 'visible' : 'hidden'; r._i.src = c.logo || ''; r._i.setAttribute('data-s', c.logo); }
      r._bd.innerHTML = '';
      if (c.hd) r._bd.appendChild(el('em', '', 'HD'));
      r._sb.textContent = [LANG[c.lang], CAT[c.cat]].filter(Boolean).join(' · ');
      var here = idx === L.ri;
      r._st.textContent = S.favs[c.id] ? '★' : '☆';
      r._st.className = 'r-star' + (S.favs[c.id] ? ' fav' : '') + (here && L.zone === 'star' ? ' focus' : '');
      r.className = 'row' + (here && L.zone === 'rows' ? ' sel' : '') + (here && L.zone === 'star' ? ' hot' : '') + (S.cur && S.cur.id === c.id ? ' cur' : '');
    }
    updateDetail();
  }
  var detailTimer = null;
  function updateDetail() {
    var c = L.items[L.ri];
    if (!c) return;
    $('d-name').textContent = c.numStr + '  ' + c.name;
    $('d-now').textContent = '…'; $('d-next').textContent = ''; $('d-bar').style.width = '0';
    clearTimeout(detailTimer);
    detailTimer = setTimeout(function () {
      getEPG(c.id).then(function (e) {
        var cc = L.items[L.ri];
        if (!cc || cc.id !== c.id || S.mode !== 'list') return;
        var nn = nowNext(e);
        $('d-now').textContent = nn.now ? (nn.now.showname || '') + '  ' + hm(nn.s) + '–' + hm(nn.e) : 'No programme info';
        $('d-next').textContent = nn.next ? (nn.next.showname || '') + '  ' + hm(nn.next.startEpoch) : '';
        $('d-bar').style.width = nn.now ? clamp(((Date.now() - nn.s) / (nn.e - nn.s)) * 100, 0, 100) + '%' : '0';
      });
    }, 250);
  }
  function paintList() { if (PHONE) { window.JioTVTouch.list(); return; } paintCats(); paintRows(); }

  function openList() {
    if (PHONE) { closeAll(); window.JioTVTouch.sync(); return; }
    if (!S.map) return;
    openPanel('list');
    buildCats();
    L.tab = S.activeTab;
    if (lsGet('tv_boot_fav_v1', 'off') === 'on' && (!S.cur || S.favs[S.cur.id])) L.tab = 'fav';
    if ((L.tab === 'fav' && !favList().length) || L.cats[catIndex(L.tab)].k !== L.tab) L.tab = 'all';
    L.ci = catIndex(L.tab);
    filterItems();
    L.zone = L.items.length ? 'rows' : 'cats';
    L.ri = Math.max(0, S.cur ? L.items.indexOf(S.cur) : 0);
    measureRows();
    paintList();
  }
  function langLabel() {
    var n = S.langs.length;
    return n > 2 ? n + ' languages' : n === 2 ? LANG[S.langs[0]] + ', ' + LANG[S.langs[1]] : 'Language: ' + (n ? LANG[S.langs[0]] : 'All');
  }
  function pickLang() {
    var have = {}, picked = S.langs.slice();
    S.raw.forEach(function (c) { var k = c.channelLanguageId; if (LANG[k]) have[k] = (have[k] || 0) + 1; });
    var opts = Object.keys(have).sort(function (a, b) { return have[b] - have[a]; }).map(function (k) { return { t: LANG[k] + ' (' + have[k] + ')', v: k }; });
    opts.unshift({ t: 'Done', done: true }, { t: 'All languages', v: '' });
    function tick() { opts.forEach(function (o) { o.on = !o.done && (o.v ? picked.indexOf(o.v) >= 0 : !picked.length); }); }
    tick();
    openPick('Languages, in the order you tick them', opts, function () {
      if (picked.join() !== S.langs.join()) useLangs(picked);
    }, function (o) {
      var i = picked.indexOf(o.v);
      if (!o.v) picked = []; else if (i >= 0) picked.splice(i, 1); else picked.push(o.v);
      tick();
    });
  }
  function useLangs(langs) {
    S.langs = langs; lsSet(K.lang, langs.join());
    setMap(S.raw, S.overrides);
    if (S.mode === 'settings') { ST.items = settingsItems(); settingsRender(); }
    if (PHONE) { window.JioTVTouch.sync(); return; }
    if (S.mode !== 'list') return;
    if (L.tab === 'fav') L.tab = 'all';
    buildCats();
    if (L.cats[catIndex(L.tab)].k !== L.tab) L.tab = 'all';
    L.ci = L.zone === 'cats' ? 0 : catIndex(L.tab); L.ri = 0;
    filterItems(); paintList();
  }
  function listKey(key) {
    var n = L.items.length, dir = key === 'ArrowUp' ? -1 : 1, cat = L.cats[L.ci];
    switch (key) {
      case 'ArrowUp': case 'ArrowDown':
        if (L.zone === 'cats') {
          L.ci = (L.ci + dir + L.cats.length) % L.cats.length;
          if (L.cats[L.ci].k && L.cats[L.ci].k !== L.tab) { L.tab = L.cats[L.ci].k; L.ri = 0; filterItems(); }
        } else if (n) L.ri = (L.ri + dir + n) % n;
        break;
      case 'ArrowLeft':
        if (L.zone === 'star') L.zone = 'rows';
        else if (L.zone === 'rows') { L.zone = 'cats'; L.ci = catIndex(L.tab); }
        break;
      case 'ArrowRight':
        if (L.zone === 'rows') L.zone = 'star';
        else if (L.zone === 'cats' && n) L.zone = 'rows';
        break;
      case 'ChannelUp': case 'PageUp': case 'ChannelDown': case 'PageDown':
        if (n) { L.ri = clamp(L.ri + (/Up$/.test(key) ? -L.vis : L.vis), 0, n - 1); L.zone = 'rows'; }
        break;
      case 'Enter':
        if (L.zone === 'cats') { if (cat.run) { cat.run(); return true; } if (n) L.zone = 'rows'; }
        else if (L.zone === 'star') {
          toggleFav(L.items[L.ri]); filterItems(); buildCats();
          if (!L.items.length) { L.zone = 'cats'; L.ci = catIndex(L.tab); }
        } else { S.activeTab = L.tab; tune(L.items[L.ri], { instant: true }); return true; }
        break;
      default: return false;
    }
    paintList(); return true;
  }

  /* ---------------------------------------------- action bar (OK while watching) */
  var B = { fi: 0, items: [] };
  function barItems() {
    return [
      { t: '☰  Channels', run: openList },
      { t: S.favs[S.cur.id] ? '★  Remove favourite' : '☆  Add to favourites', run: function () { toggleFav(S.cur); paintBar(); armBar(); } },
      { t: 'Audio: ' + activeAudio(), run: openAudio },
      { t: '123  Go to number', run: openPad },
      { t: '⚙  Settings', run: openSettings }
    ];
  }
  function paintBar() {
    var box = $('b-acts');
    B.items = barItems();
    box.innerHTML = '';
    B.items.forEach(function (it, i) { box.appendChild(el('div', 'b-act' + (i === B.fi ? ' focus' : ''), it.t)); });
  }
  function armBar() { clearTimeout(S.bannerTimer); S.bannerTimer = setTimeout(function () { if (S.mode === 'bar') { closeAll(); hideBanner(); } }, 12000); }
  // Shown on every channel visit so the menu buttons (and the up/down guide) are always one glance away.
  function openBar(expanded) {
    if (PHONE) { window.JioTVTouch.sync(); return; }
    if (!S.cur) { openList(); return; }
    entryHide();
    S.mode = 'bar'; B.fi = 0;
    showBanner(S.cur, !!expanded, true);
    $('banner').classList.add('acts');
    paintBar(); armBar(); syncHistory();
  }
  function barKey(key) {
    if (key === 'ArrowLeft' || key === 'ArrowRight') { B.fi = clamp(B.fi + (key === 'ArrowLeft' ? -1 : 1), 0, B.items.length - 1); paintBar(); armBar(); return true; }
    if (key === 'Enter') { B.items[B.fi].run(); return true; }
    if (key === 'Info') { closeAll(); hideBanner(); return true; }
    return false;   // everything else (channel up/down, media keys…) works as while watching
  }

  /* ------------------------------------------------------- option picker */
  var PK = { items: [], fi: 0, back: 'watch', run: null };
  // With multi, OK ticks and unticks, and run comes once, when the picker closes.
  function openPick(title, items, run, multi) {
    PK.multi = multi;
    PK.back = S.mode === 'bar' ? 'watch' : S.mode; PK.items = items; PK.run = run; PK.fi = 0;
    items.forEach(function (o, i) { if (o.on) PK.fi = i; });
    if (PK.back === 'watch') { hidePanels(); hideBanner(); }
    S.mode = 'pick';
    $('pick-title').textContent = title;
    $('pick').classList.remove('hidden');
    paintPick(); syncHistory();
  }
  function paintPick() {
    var box = $('pick-rows');
    box.innerHTML = '';
    PK.items.forEach(function (o, i) {
      var r = el('div', 'set-row' + (i === PK.fi ? ' focus' : '') + (o.off ? ' off' : ''));
      r.appendChild(el('span', '', o.t));
      r.appendChild(el('span', 's-val', o.on ? '✓' : (o.off || '')));
      box.appendChild(r);
    });
    if (box.children[PK.fi]) scrollTo(box, box.children[PK.fi]);
  }
  function closePick() {
    $('pick').classList.add('hidden');
    if (PK.back === 'watch') closeAll(); else S.mode = PK.back;
    if (PK.multi) PK.run();
  }
  function pickKey(key) {
    var n = PK.items.length, o = PK.items[PK.fi];
    if (key === 'ArrowUp' || key === 'ArrowDown') { PK.fi = (PK.fi + (key === 'ArrowUp' ? n - 1 : 1)) % n; paintPick(); return true; }
    if (key === 'Enter') { if (o.off) return true; if (PK.multi && !o.done) { PK.multi(o); paintPick(); return true; } closePick(); if (!PK.multi) PK.run(o); return true; }
    return true;
  }

  /* --------------------------------------------------------------- num pad */
  var P = { buf: '', fi: 0, keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'GO'], built: false, autoTimer: null };
  function padRender() {
    var b = P.buf, h = '', i;
    for (i = 0; i < Math.max(3, b.length); i++) h += i < b.length ? '<span>' + b.charAt(i) + '</span>' : '<span class="ph">–</span>';
    $('pad-display').innerHTML = h;
    var n = parseInt(b, 10), ch = n > 0 && S.map ? S.map.byNum[n] : null;
    $('pad-preview').textContent = ch ? ch.name : (b && n > 0 ? 'No such channel' : '');
    var g = $('pad-grid').children;
    for (i = 0; i < g.length; i++) g[i].classList.toggle('focus', i === P.fi);
  }
  function openPad() {
    openPanel('pad');
    var g = $('pad-grid');
    if (!P.built) {
      P.keys.forEach(function (k) { g.appendChild(el('div', 'pad-key' + (k === 'GO' ? ' go' : ''), k === 'GO' ? 'GO ▶' : k)); });
      P.built = true;
    }
    P.buf = ''; P.fi = 0;
    padRender();
  }
  function padClearAuto() { if (P.autoTimer) { clearTimeout(P.autoTimer); P.autoTimer = null; } }
  function padCommitAuto() {
    padClearAuto();
    if (S.mode !== 'pad' || !P.buf) return;
    var n = parseInt(P.buf, 10), ch = n > 0 && S.map ? S.map.byNum[n] : null;
    if (ch) { S.activeTab = 'all'; tune(ch, { instant: true }); }
    else toast('Channel ' + pad(n, 3) + ' not available');
  }
  function padPress(k) {
    padClearAuto();
    if (k === '⌫') {
      P.buf = P.buf.slice(0, -1);
      if (P.buf) P.autoTimer = setTimeout(padCommitAuto, 1500);
    } else if (k === 'GO') {
      var n = parseInt(P.buf, 10), ch = n > 0 ? S.map.byNum[n] : null;
      if (ch) { S.activeTab = 'all'; tune(ch, { instant: true }); return; }
      toast(P.buf ? 'Channel ' + pad(n, 3) + ' not available' : 'Enter a channel number');
    } else if (P.buf.length < 4) {
      P.buf += k;
      P.autoTimer = setTimeout(padCommitAuto, 1500);
    }
    padRender();
  }
  function padKey(key) {
    var r = Math.floor(P.fi / 3), c = P.fi % 3;
    switch (key) {
      case 'ArrowUp': r = (r + 3) % 4; break;
      case 'ArrowDown': r = (r + 1) % 4; break;
      case 'ArrowLeft': c = (c + 2) % 3; break;
      case 'ArrowRight': c = (c + 1) % 3; break;
      case 'Enter': padPress(P.keys[P.fi]); return true;
      default:
        if (/^[0-9]$/.test(key)) { padPress(key); return true; }
        return false;
    }
    P.fi = r * 3 + c; padRender(); return true;
  }

  /* ------------------------------------------------------------- settings */
  var ST = { fi: 0, items: [] };
  function settingsItems() {
    return [
      { label: 'Picture size', vals: ['fit', 'zoom', 'stretch'], names: { fit: 'Original (fit)', zoom: 'Zoom to fill', stretch: 'Stretch' }, get: function () { return S.aspect; },
        set: function (v) { S.aspect = v; lsSet(K.ar, v); applyAspect(); } },
      { label: 'Video quality', vals: ['auto', 'high', 'medium', 'low'], names: { auto: 'Auto', high: 'High', medium: 'Medium', low: 'Low' }, get: function () { return S.quality; },
        set: function (v) { S.quality = v; lsSet(K.q, v); if (S.cur) tune(S.cur, { instant: true, force: true }); } },
      { label: 'Preferred audio', vals: [''].concat(Object.keys(CODE)), names: Object.assign({ '': 'Same as channel' }, LANG), get: function () { return lsGet(K.audioPref, ''); },
        set: function (v) { lsSet(K.audioPref, v); if (S.cur) tune(S.cur, { instant: true, force: true }); } },
      { label: 'Start with favourites', vals: ['off', 'on'], names: { off: 'Off', on: 'On' }, get: function () { return lsGet('tv_boot_fav_v1', 'off'); }, set: function (v) { lsSet('tv_boot_fav_v1', v); } },
      { label: 'Volume boost', vals: ['off', 'on'], names: { off: 'Off', on: 'On' }, get: function () { return lsGet('tv_vol_stab_v1', 'off'); }, set: function (v) { lsSet('tv_vol_stab_v1', v); window.JioTVzExo.setVolumeStabilizer(v === 'on'); } },
      { label: 'Sleep timer', vals: [0, 30, 60, 90, 120], names: { 0: 'Off', 30: '30 min', 60: '60 min', 90: '90 min', 120: '2 hours' }, get: function () { return S.sleepMin; },
        set: function (v) { setSleep(v); } },
      { label: 'Channel languages', action: true, val: langLabel().replace('Language: ', ''), show: true, run: pickLang },
      { label: 'Refresh channel list', action: true, val: 'OK', run: function () { lsDel(K.cache); location.reload(); } },
      S.loggedIn === false ? { label: 'Sign in', action: true, val: 'OK', run: signIn }
        : { label: 'Sign out', action: true, val: 'OK', run: function () { openPick('Sign out of Jio?', [{ t: 'Cancel' }, { t: 'Sign out', out: true }], function (o) { if (o.out) signOut(); }); } }
    ];
  }
  function signIn() { closeAll(); window.jtvzOpenLogin(); }
  function signOut() {
    fetch('/logout').then(function (r) {
      if (!r.ok) throw new Error(r.status);
      S.loggedIn = false; S.tuneSeq++; S.playing = false;
      window.JioTVzExo.stop();
      signIn();
    }).catch(function () { toast('Could not sign out'); });
  }
  function settingsRender() {
    var box = $('set-rows');
    box.innerHTML = '';
    ST.items.forEach(function (it, i) {
      var r = el('div', 'set-row' + (it.action ? ' action' : '') + (i === ST.fi ? ' focus' : ''));
      r.appendChild(el('span', '', it.label));
      r.appendChild(el('span', 's-val', it.action ? (PHONE && !it.show ? '' : it.val) : (it.names[it.get()] || String(it.get()))));
      box.appendChild(r);
    });
  }
  function openSettings() {
    openPanel('settings');
    ST.items = settingsItems(); ST.fi = 0;
    settingsRender();
  }
  function settingsKey(key) {
    var it = ST.items[ST.fi];
    switch (key) {
      case 'ArrowUp': ST.fi = (ST.fi + ST.items.length - 1) % ST.items.length; break;
      case 'ArrowDown': ST.fi = (ST.fi + 1) % ST.items.length; break;
      case 'Enter':
        if (it.action) { it.run(); return true; }
        openPick(it.label, it.vals.map(function (v) { return { t: it.names[v], v: v, on: v === it.get() }; }), function (o) { it.set(o.v); if (S.mode === 'settings') settingsRender(); });
        return true;
      default: return false;
    }
    settingsRender(); return true;
  }
  function setSleep(min) {
    S.sleepMin = min;
    clearTimeout(S.sleepTimer);
    if (min > 0) {
      S.sleepTimer = setTimeout(goToSleep, min * 60000);
      toast('Sleep timer: ' + min + ' minutes');
    } else toast('Sleep timer off');
  }
  function goToSleep() {
    S.asleep = true; S.sleepMin = 0;
    closeAll(); hideBanner(); entryHide();
    S.tuneSeq++; S.playing = false;
    window.JioTVzExo.stop();
    setStatus('err', 'Sleep timer', PHONE ? 'Tap to resume watching' : 'Press any key to resume watching');
    $('status').classList.remove('hidden');
  }
  function wake(silent) {
    S.asleep = false;
    setStatus(null);
    if (!silent && S.cur) tune(S.cur, { instant: true });
  }

  /* ------------------------------------------------------ overlays & history */
  function overlayOpen() { return S.mode !== 'watch' && S.mode !== 'boot'; }
  function hidePanels() {
    ['list', 'pad', 'settings', 'pick'].forEach(function (id) { $(id).classList.add('hidden'); });
    $('banner').classList.remove('acts');
    padClearAuto(); clearTimeout(detailTimer);
  }
  function openPanel(id) { hidePanels(); hideBanner(); entryHide(); S.mode = id; $(id).classList.remove('hidden'); syncHistory(); }
  function closeAll() {
    hidePanels();
    if (S.mode !== 'boot') S.mode = 'watch';
    syncHistory();
  }
  // Remote "Back" may reach the page either as a key event or as history.back() from the
  // native wrapper. While an overlay is open we keep one history entry so both paths close it.
  function syncHistory() {
    try {
      if (overlayOpen() && !S.histPushed) { history.pushState({ tv: 1 }, ''); S.histPushed = true; }
      else if (!overlayOpen() && S.histPushed) { S.histPushed = false; S.ignorePop++; history.back(); }
    } catch (e) { /* ignore */ }
  }
  window.addEventListener('popstate', function () {
    if (S.ignorePop > 0) { S.ignorePop--; return; }
    if (S.histPushed) {
      S.histPushed = false;
      hidePanels();
      if (S.mode !== 'boot') S.mode = 'watch';
    }
  });

  /* ------------------------------------------------------------------ keys */
  var KEYCODES = {
    4: 'Back', 8: 'Backspace', 13: 'Enter', 23: 'Enter', 66: 'Enter', 27: 'Escape', 82: 'ContextMenu', 93: 'ContextMenu',
    19: 'ArrowUp', 20: 'ArrowDown', 21: 'ArrowLeft', 22: 'ArrowRight', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown',
    33: 'ChannelUp', 34: 'ChannelDown', 166: 'ChannelUp', 167: 'ChannelDown', 427: 'ChannelUp', 428: 'ChannelDown',
    85: 'MediaPlayPause', 179: 'MediaPlayPause', 126: 'MediaPlay', 127: 'MediaPause', 130: 'MediaPause',
    165: 'Info', 172: 'Guide', 183: 'Red', 184: 'Green', 185: 'Yellow', 186: 'Blue', 229: ''
  };
  function normKey(e) {
    var k = e.key;
    if (k && k !== 'Unidentified' && k !== 'Process') {
      if (k === ' ' || k === 'Spacebar') return 'MediaPlayPause';
      if (k === 'Select' || k === 'OK') return 'Enter';
      if (k === 'GoBack' || k === 'BrowserBack') return 'Back';
      if (k === 'ColorF0Red') return 'Red';
      if (k === 'ColorF1Green') return 'Green';
      if (k === 'ColorF2Yellow') return 'Yellow';
      if (k === 'ColorF3Blue') return 'Blue';
      if (k === 'ChannelList') return 'Guide';
      if (k === 'MediaTrackNext') return 'ChannelUp';
      if (k === 'MediaTrackPrevious') return 'ChannelDown';
      if (k === 'CH+') return 'ChannelUp';
      if (k === 'CH-') return 'ChannelDown';
      if (k === 'TVGuide') return 'Guide';
      return k;
    }
    var c = e.keyCode;
    if (c >= 48 && c <= 57) return String(c - 48);
    if (c >= 96 && c <= 105) return String(c - 96);
    return KEYCODES[c] || k || '';
  }

  function cycleAspect() {
    var order = ['fit', 'zoom', 'stretch'], i = (order.indexOf(S.aspect) + 1) % order.length;
    S.aspect = order[i]; lsSet(K.ar, S.aspect); applyAspect();
    toast('Picture: ' + { fit: 'Original', zoom: 'Zoom', stretch: 'Stretch' }[S.aspect]);
  }

  // Returns true when the key was consumed.
  function handleKey(key, e) {
    if (!key) return false;
    if (e && (e.ctrlKey || e.altKey || e.metaKey)) return false;
    if (S.mode === 'boot') { if (key === 'Enter') { bootRetry(); return true; } if (key === 'ArrowRight') { window.jtvzOpenLogin(); return true; } return false; }
    if (S.asleep) { wake(false); return true; }

    var back = key === 'Back' || key === 'Escape' || key === 'Backspace';
    // Login first: Back and Backspace mean something else there.
    if (S.mode === 'login') return window.jtvzLoginKey(key);
    if (back) {
      if (E.active || E.buf) { entryHide(); return true; }
      if (S.mode === 'pick') { closePick(); return true; }
      if (S.mode !== 'watch') { closeAll(); hideBanner(); return true; }
      if (S.bannerOn) { hideBanner(); return true; }
      var now = Date.now();
      if (now - S.lastBackAt < 2200) return false;      // second press → let the app exit
      S.lastBackAt = now;
      toast('Press Back again to exit');
      return true;
    }

    // Colour keys work everywhere
    if (key === 'Red' && S.cur) { toggleFav(S.cur); if (S.mode === 'bar') paintBar(); return true; }

    if (S.mode === 'settings') return settingsKey(key);
    if (S.mode === 'pick') return pickKey(key);
    if (S.mode === 'pad') return padKey(key);

    // Digits: direct channel entry (watch + list)
    if (/^[0-9]$/.test(key)) { if (S.mode !== 'watch') { closeAll(); hideBanner(); } entryDigit(key); return true; }

    if (S.mode === 'list') {
      if (key === 'Guide' || key === 'ContextMenu') { closeAll(); return true; }
      return listKey(key) || true;
    }

    // ---- watching ----
    if (S.mode === 'bar' && barKey(key)) return true;
    if (E.active && key === 'Enter') { entryCommit(); return true; }
    switch (key) {
      case 'ArrowUp': case 'ChannelUp': zap(1); return true;
      case 'ArrowDown': case 'ChannelDown': zap(-1); return true;
      case 'Enter': case 'ArrowLeft': case 'ArrowRight': case 'Info': openBar(true); return true;
      case 'Guide': openList(); return true;
      case 'ContextMenu': case 'Blue': openSettings(); return true;
      case 'Green': recall(); return true;
      case 'Yellow': cycleAspect(); return true;
      case 'MediaPlayPause': case 'MediaPlay': case 'MediaPause':
        S.userPaused = key === 'MediaPause' || (key === 'MediaPlayPause' && !S.userPaused);
        window.JioTVzExo.setPaused(S.userPaused);
        toast(S.userPaused ? '❚❚  Paused' : '▶  Play');
        return true;
    }
    return false;
  }

  function onKey(e) {
    var key = normKey(e);
    if (PHONE && S.mode === 'watch' && e.target.tagName === 'INPUT') return;   // typing in the search box
    if (e.repeat && key === 'Enter') { e.preventDefault(); e.stopPropagation(); return; }   // holding OK must not click through menus
    if (handleKey(key, e)) { e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }
  }
  window.addEventListener('keydown', onKey, true);
  // Touch / mouse fallback (phones, emulators): tap = channel list
  d.addEventListener('click', function (e) { if (!PHONE && S.mode === 'watch' && !S.asleep && S.map) { openBar(); } });

  /* ------------------------------------------------------------------ boot */
  function splashText(t, err) {
    $('sp-text').textContent = t;
    $('splash').classList.toggle('err', !!err);
  }
  function loadOverrides() {
    return fetch('/static/tv/channel-numbers.json').then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; })
      .then(function (o) { var out = {}; Object.keys(o || {}).forEach(function (k) { if (k.charAt(0) !== '_' && typeof o[k] !== 'object') out[String(k).toLowerCase()] = o[k]; }); return out; });
  }
  function readCache() {
    var c = lsJSON(K.cache, null);
    return c && Array.isArray(c.result) && c.result.length ? c.result : null;
  }
  function fetchChannels() {
    return fetch('/channels').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        var res = j && Array.isArray(j.result) ? j.result : [];
        if (!res.length) throw new Error('empty');
        lsSet(K.cache, JSON.stringify({ t: Date.now(), result: res }));
        return res;
      });
  }

  function startWith(raw, overrides) {
    setMap(raw, overrides);
    var lastId = lsGet(K.last, null), prevId = lsGet(K.prev, null);
    S.prev = prevId ? S.map.byId[prevId] || null : null;
    var first = (lastId && S.map.byId[lastId]) || S.map.list[0];
    S.mode = 'watch';
    $('splash').classList.add('out');
    setTimeout(function () { $('splash').classList.add('hidden'); }, 400);
    var q = (location.search.match(/[?&]ch=([^&]+)/) || [])[1];
    if (q && S.map.byId[decodeURIComponent(q)]) first = S.map.byId[decodeURIComponent(q)];
    window.JioTVzExo.setVolumeStabilizer(lsGet('tv_vol_stab_v1', 'off') === 'on'); applyAspect();
    if (!q && lsGet('tv_boot_fav_v1', 'off') === 'on') {
      var _favs = S.map.list.filter(function (c) { return !!S.favs[c.id]; });
      if (_favs.length) { first = _favs[0]; try { L.tab = 'fav'; S.activeTab = 'fav'; } catch (e) {} }
    }
    tune(first, { instant: true });
  }

  function bootRetry() { S.mode = 'boot'; $('splash').className = ''; $('splash').classList.remove('hidden'); splashText('Loading channels…'); boot(); }

  function boot() {
    S.mode = 'boot';
    Promise.all([loadOverrides(), fetchChannels().catch(function (err) { return err; })]).then(function (r) {
      var overrides = r[0], res = r[1];
      if (Array.isArray(res)) { startWith(res, overrides); return; }
      var cached = readCache();
      if (cached) { startWith(cached, overrides); toast('Offline list in use — some channels may not play', 4000); return; }
            S.mode = 'boot';
      splashText('Couldn’t load channels.\nCheck internet and that you are logged in.' + (PHONE ? '' : '\n\nOK — Try again      ▶ — Sign in'), true);
      $('sp-text').style.whiteSpace = 'pre-line';
    });
  }

  /* JTVZ_LOGIN_PATCHED */
  (function () {
    var JL = { step: 'num', fi: 0, busy: false, num: '' };
    function jlEl(id) { return document.getElementById(id); }
    function jlMsg(text, ok) {
      var m = jlEl('jl-msg');
      if (!m) return;
      m.textContent = text || '';
      m.classList.toggle('ok', !!ok);
    }
    function jlItems() {
      if (JL.step === 'num') {
        return [
          { type: 'input', el: jlEl('jl-num'), wrap: jlEl('jl-num').parentElement },
          { type: 'btn', el: jlEl('jl-send'), act: sendOTP },
          { type: 'btn', el: jlEl('jl-cancel'), act: cancelLogin }
        ];
      }
      return [
        { type: 'input', el: jlEl('jl-otp'), wrap: jlEl('jl-otp').parentElement },
        { type: 'btn', el: jlEl('jl-verify'), act: verifyOTP },
        { type: 'btn', el: jlEl('jl-change'), act: toNumStep },
        { type: 'btn', el: jlEl('jl-cancel'), act: cancelLogin }
      ];
    }
    function jlPaint() {
      var list = jlItems();
      if (JL.fi >= list.length) JL.fi = list.length - 1;
      if (JL.fi < 0) JL.fi = 0;
      document.querySelectorAll('.jl-focus').forEach(function (x) { x.classList.remove('jl-focus'); });
      var cur = list[JL.fi];
      if (!cur) return;
      if (cur.type === 'input') {
        cur.wrap.classList.add('jl-focus');
        try { cur.el.focus(); } catch (e) {}
      } else {
        cur.el.classList.add('jl-focus');
        try { cur.el.focus(); } catch (e) {}
      }
    }
    function toNumStep() {
      JL.step = 'num'; JL.fi = 0;
      jlEl('jl-step-num').classList.remove('hidden');
      jlEl('jl-step-otp').classList.add('hidden');
      jlEl('jl-sub').textContent = 'Sign in with your Jio Mobile Number';
      jlMsg('');
      jlPaint();
    }
    function toOtpStep() {
      JL.step = 'otp'; JL.fi = 0;
      jlEl('jl-step-num').classList.add('hidden');
      jlEl('jl-step-otp').classList.remove('hidden');
      jlEl('jl-sub').textContent = 'Enter 6-digit OTP sent to +91 ' + JL.num;
      jlEl('jl-otp').value = '';
      jlPaint();
    }
    function sendOTP() {
      if (JL.busy) return;
      var num = (jlEl('jl-num').value || '').replace(/\D/g, '').slice(0, 10);
      if (num.length !== 10) { jlMsg('Enter a valid 10-digit Jio number'); return; }
      JL.num = num; JL.busy = true; jlMsg('Sending OTP…', true);
      fetch('/login/sendOTP', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ number: '+91' + num })
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; });
      }).then(function (res) {
        JL.busy = false;
        if (!res.ok) { jlMsg((res.j && (res.j.message || res.j.error)) || 'Failed to send OTP'); return; }
        jlMsg('OTP sent! Check your phone.', true);
        toOtpStep();
      }).catch(function () {
        JL.busy = false;
        jlMsg('Network error sending OTP');
      });
    }
    function verifyOTP() {
      if (JL.busy) return;
      var otp = (jlEl('jl-otp').value || '').replace(/\D/g, '').slice(0, 6);
      if (otp.length !== 6) { jlMsg('Enter the 6-digit OTP'); return; }
      JL.busy = true; jlMsg('Verifying OTP…', true);
      fetch('/login/verifyOTP', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ number: '+91' + JL.num, otp: otp })
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; });
      }).then(function (res) {
        JL.busy = false;
        if (!res.ok) { jlMsg((res.j && (res.j.message || res.j.error)) || 'Invalid OTP'); return; }
        S.loggedIn = true;
        jlEl('jtvz-login').classList.add('hidden');
        jlMsg('');
        toast('Login successful! Loading channels…', 2500);
        boot();
      }).catch(function () {
        JL.busy = false;
        jlMsg('Network error verifying OTP');
      });
    }
    function enterBrowseOnly() {
      S.loggedIn = false;
      jlEl('jtvz-login').classList.add('hidden');
      var cached = readCache();
      loadOverrides().then(function (overrides) {
        fetchChannels().catch(function () { return cached; }).then(function (raw) {
          if (Array.isArray(raw) && raw.length) {
            setMap(raw, overrides);
            S.mode = 'watch';
            openList();
            setStatus('err', 'Login to play', PHONE ? 'Tap here to sign in' : 'Press OK, then Sign in'); toast('Browse mode — Login to play', 2800);
          } else {
            S.mode = 'watch';
            toast('Login to load & play channels', 3200);
            if (PHONE) window.JioTVTouch.sync();
          }
        });
      });
    }
    function cancelLogin() { enterBrowseOnly(); }
    window.jtvzOpenLogin = function () {
      S.mode = 'login';
      jlEl('jtvz-login').classList.remove('hidden');
      toNumStep();
    };
    window.jtvzLoginKey = function (key) {
      var list = jlItems();
      var cur = list[JL.fi];
      if (key === 'ArrowDown') { JL.fi = (JL.fi + 1) % list.length; jlPaint(); return true; }
      if (key === 'ArrowUp') { JL.fi = (JL.fi + list.length - 1) % list.length; jlPaint(); return true; }
      if (key === 'Enter') {
        if (cur.type === 'btn') { cur.act(); return true; }
        if (cur.type === 'input') { if (PHONE) { list[1].act(); return true; } JL.fi = 1; jlPaint(); return true; }
      }
      if (key === 'Back' || key === 'Escape') { if (JL.step === 'otp') toNumStep(); else cancelLogin(); return true; }
      if (key === 'Backspace' && cur && cur.type === 'input') {
        cur.el.value = (cur.el.value || '').slice(0, -1);
        return true;
      }
      if (/^[0-9]$/.test(key) && cur && cur.type === 'input') {
        var max = cur.el.maxLength || 10;
        if (cur.el.value.length < max) cur.el.value += key;
        return true;
      }
      return true;
    };

    jlEl('jl-send').addEventListener('click', sendOTP);
    jlEl('jl-verify').addEventListener('click', verifyOTP);
    jlEl('jl-change').addEventListener('click', toNumStep);
    jlEl('jl-cancel').addEventListener('click', cancelLogin);

    // Check login status FIRST without showing any inner "Starting up..." splash
    fetch('/api/login-status')
      .then(function (r) { return r.json(); })
      .then(function (st) {
        S.loggedIn = !!(st && st.loggedIn);
        if (S.loggedIn) {
          boot();
        } else {
          window.jtvzOpenLogin();
        }
      })
      .catch(function () {
        S.loggedIn = false;
        window.jtvzOpenLogin();
      });
  })();


  /* --------------------------------------------------------------- audio */
  // Languages to play, best first: chosen on this channel, chosen in Settings, the channel's own.
  function wantedAudio(ch) {
    if (!ch) return [];
    return [lsJSON(K.audio, {})[ch.id], byLang(lsGet(K.audioPref, '')), byLang(ch.lang)].filter(Boolean);
  }
  function byLang(k) { return CODE[k] ? { lang: CODE[k], label: LANG[k] } : null; }
  function bestTrack(tracks, wants) {
    for (var i = 0; i < wants.length; i++) { var t = matchTrack(tracks, wants[i]); if (t) return t; }
    return null;
  }
  function matchTrack(tracks, want) {
    // A position the user picked by hand beats the label: some channels tag audio wrongly.
    if (want.idx != null && tracks[want.idx] && tracks[want.idx].supported) return tracks[want.idx];
    var ok = tracks.filter(function (t) { return t.supported; });
    function has(t) { return !!want.label && t.label.toLowerCase().indexOf(want.label.toLowerCase()) >= 0; }
    function lang(t) { return !!want.lang && t.lang === want.lang; }
    function first(f) { var m = ok.filter(f); return m.filter(function (t) { return t.active; })[0] || m[0]; }
    return first(function (t) { return lang(t) && has(t); }) || first(lang) || first(has) || null;
  }
  function trackName(t, i, all) {
    var name = '';
    Object.keys(CODE).forEach(function (k) { if (CODE[k] === t.lang) name = LANG[k]; });
    if (!name) return t.label || (t.lang ? t.lang.toUpperCase() : 'Track ' + (i + 1));
    var twins = all.filter(function (o) { return o.lang === t.lang; }).length > 1;
    return twins ? name + ' (' + (t.label || i + 1) + ')' : name;
  }
  function activeAudio() {
    var a = detectAudioTracks().filter(function (t) { return t.active; })[0];
    return a ? a.label : 'Default';
  }
  function detectAudioTracks() {
    return S.exoTracks.map(function (t, i, all) {
      return { label: trackName(t, i, all), active: t.active, off: t.supported ? '' : 'Not supported by this device', select: function () {
        var m = lsJSON(K.audio, {}); m[S.cur.id] = { lang: t.lang, label: t.label, idx: i }; lsSet(K.audio, JSON.stringify(m));
        S.audioFixed = true; window.JioTVzExo.setAudioTrack(t.id);
      } };
    });
  }
  function openAudio() {
    if (!S.cur) return;
    var tracks = detectAudioTracks();
    if (!tracks.length) { toast('No other audio on this channel'); return; }
    openPick('Audio language', tracks.map(function (t, i) { return { t: t.label + '  \u00b7  Track ' + (i + 1), on: t.active, off: t.off, sel: t.select }; }),
      function (o) { try { o.sel(); toast('Audio: ' + o.t); } catch (e) { /* ignore */ } });
  }

  // Debug / test hooks
  window.JioTVTV = { S: S, buildMap: buildMap, handleKey: handleKey, tune: tune };
  if (PHONE) window.JioTVCore = { S: S, L: L, PK: PK, ST: ST, LANG: LANG, CAT: CAT, tune: tune, toggleFav: toggleFav, getEPG: getEPG, nowNext: nowNext, hm: hm,
    tintTile: tintTile, buildCats: buildCats, filterItems: filterItems, openAudio: openAudio, openSettings: openSettings };
})();
