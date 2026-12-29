const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'static', 'tv');
const CHANNELS = [
  { channel_id: '1', channel_name: 'Aaj', channelCategoryId: 12, channelLanguageId: 1 },
  { channel_id: '2', channel_name: 'BBC', channelCategoryId: 12, channelLanguageId: 6 },
  { channel_id: '3', channel_name: 'Discovery', channelCategoryId: 10, channelLanguageId: 1 },
];
let calls, listeners = [];
const $ = (id) => document.getElementById(id);
const all = (s) => [...document.querySelectorAll(s)];
const names = () => all('.t-title').map((n) => n.textContent);
const chip = (t) => all('.t-chip').find((c) => c.textContent.includes(t));
const S = () => window.JioTVTV.S;
const back = () => window.JioTVTV.handleKey('Back');
const plays = () => calls.filter((c) => c[0] === 'play').map((c) => c[1].match(/live\/(\d+)/)[1]);
const settle = async () => {
  for (let i = 0; i < 12; i++) { for (let j = 0; j < 30; j++) await Promise.resolve(); jest.advanceTimersByTime(100); }
};
const drag = async (i) => {
  const dial = $('t-dial');
  dial.dispatchEvent(new Event('touchstart'));
  dial.scrollLeft = i * 72;
  dial.dispatchEvent(new Event('scroll'));
  await settle();
};
const drop = async () => { $('t-dial').dispatchEvent(new Event('touchend')); await settle(); };
const search = async (q) => { $('t-q').value = q; $('t-q').dispatchEvent(new Event('input')); await settle(); };

async function load({ loggedIn = true, phone = true } = {}) {
  jest.useFakeTimers();
  // every load shares one window: drop the key handlers of the page before
  listeners.forEach((l) => window.removeEventListener(...l));
  listeners = [];
  window.addEventListener = (...l) => { listeners.push(l); EventTarget.prototype.addEventListener.apply(window, l); };
  document.documentElement.className = '';
  document.body.innerHTML = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/<body>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  calls = [];
  delete window.JioTVCore;
  const app = { isAvailable: () => true, isPhone: () => phone, isPortrait: () => true };
  ['play', 'stop', 'setPaused', 'setAudioTrack', 'setResizeMode', 'setVolumeStabilizer', 'setFullscreen', 'tick'].forEach((n) => { app[n] = (...a) => calls.push([n, ...a]); });
  window.JioTVzExo = app;
  const reply = (b) => Promise.resolve({ ok: true, json: () => Promise.resolve(b) });
  global.fetch = window.fetch = (u) => {
    if (u === '/api/login-status') return reply({ loggedIn });
    if (u === '/channels') return reply({ result: CHANNELS });
    if (u.startsWith('/api/stream/')) return reply({ url: '/live/' + u.split('/')[3].split('?')[0] + '.m3u8' });
    if (u.startsWith('/epg/')) return reply({ epg: [{ showname: 'Show ' + u.split('/')[2], startEpoch: Date.now() - 1000, endEpoch: Date.now() + 9e6 }] });
    return reply({});
  };
  ['tv.js', 'touch.js'].forEach((f) => window.eval(fs.readFileSync(path.join(root, f), 'utf8')));
  await settle();
}
beforeEach(() => localStorage.clear());

test('a TV never gets the phone screens', async () => {
  await load({ phone: false });
  expect($('touch').classList.contains('hidden')).toBe(true);
  expect(document.documentElement.className).toBe('');
  expect(S().mode).toBe('bar');
});

test('plays at start and lists every channel; tapping a row plays it', async () => {
  await load();
  expect(plays()).toEqual(['1']);
  expect(names()).toEqual(['Aaj', 'BBC', 'Discovery']);
  expect($('t-now').textContent).toBe('Show 1');
  all('.t-open')[2].click();
  await settle();
  expect(plays()).toEqual(['1', '3']);
  expect($('t-name').textContent).toBe('Discovery');
});

test('the dial previews while held and tunes only once, after letting go', async () => {
  await load();
  await drag(1);
  await drag(2);
  expect($('t-name').textContent).toBe('Discovery');
  expect(plays()).toEqual(['1']);
  await drop();
  expect(plays()).toEqual(['1', '3']);
});

test('the dial keeps to the category a channel was picked from', async () => {
  await load();
  chip('News').click();
  expect(all('.t-cell')).toHaveLength(3);          // looking around changes nothing yet
  all('.t-open')[1].click();
  await settle();
  expect(all('.t-cell').map((c) => c.getAttribute('aria-label'))).toEqual(['Aaj', 'BBC']);
});

test('search by name or number; Back clears it before leaving', async () => {
  await load();
  await search('disc');
  expect(names()).toEqual(['Discovery']);
  await search('2');
  expect(names()).toEqual(['BBC']);
  await search('zzz');
  expect($('t-empty').textContent).toContain('No channel matches “zzz”');
  expect(back()).toBe(true);
  expect(names()).toHaveLength(3);
});

test('typing in the search box is not taken as remote keys', async () => {
  await load();
  for (const key of ['2', 'Backspace', 'Enter']) {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    $('t-q').dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  }
  await settle();
  expect(plays()).toEqual(['1']);
});

test('favourites: star a row, list them, unstar from the deck', async () => {
  await load();
  all('.t-star')[0].click();
  chip('Favourites').click();
  expect(names()).toEqual(['Aaj']);
  $('t-fav').click();
  expect(names()).toEqual([]);
  expect($('t-empty').textContent).toContain('No favourites yet');
});

test('settings sheet works by tapping, and closes on the backdrop', async () => {
  await load();
  $('t-set').click();
  all('#set-rows .set-row')[0].click();
  all('#pick-rows .set-row')[1].click();
  expect(calls).toContainEqual(['setResizeMode', 'zoom']);
  expect(S().mode).toBe('settings');
  $('settings').click();
  expect(S().mode).toBe('watch');
});

test('Back leaves fullscreen first', async () => {
  await load();
  window.onOrient(false);
  expect(back()).toBe(true);
  expect(calls).toContainEqual(['setFullscreen', false]);
});

test('signing out and browsing keeps the dial on the channel', async () => {
  await load();
  window.jtvzOpenLogin();
  $('jl-cancel').click();
  await settle();
  expect(all('.t-cell.on').map((c) => c.getAttribute('aria-label'))).toEqual(['Aaj']);
});

test('signed out: browse the list, and a tap on the video opens the login', async () => {
  await load({ loggedIn: false });
  $('jl-cancel').click();
  await settle();
  expect(names()).toHaveLength(3);
  expect(plays()).toEqual([]);
  $('t-video').click();
  expect($('jtvz-login').classList.contains('hidden')).toBe(false);
});
