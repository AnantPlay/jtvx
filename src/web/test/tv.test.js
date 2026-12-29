const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'static', 'tv');
const CHANNELS = [
  { channel_id: '1', channel_name: 'Aaj', channelCategoryId: 12, channelLanguageId: 1 },
  { channel_id: '2', channel_name: 'BBC', channelCategoryId: 12, channelLanguageId: 6 },
  { channel_id: '3', channel_name: 'Discovery', channelCategoryId: 10, channelLanguageId: 1 },
];
const HI = { id: 2, lang: 'hi', label: 'Hindi', supported: true, active: false };
const EN = { id: 1, lang: 'en', label: 'English', supported: true, active: true };

let calls, TV, stream;
const $ = (id) => document.getElementById(id);
const shown = (id) => !$(id).classList.contains('hidden');
const keys = (...k) => k.forEach((x) => TV.handleKey(x));
const settle = async () => {
  for (let i = 0; i < 12; i++) { for (let j = 0; j < 30; j++) await Promise.resolve(); jest.advanceTimersByTime(100); }
};

async function load(loggedIn = true) {
  jest.useFakeTimers();
  document.body.innerHTML = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/<body>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  calls = [];
  const log = (name) => (...a) => calls.push([name, ...a]);
  window.JioTVzExo = { isAvailable: () => true, play: log('play'), stop: log('stop'), setPaused: log('setPaused'),
    setAudioTrack: log('setAudioTrack'), setResizeMode: log('resize'), setVolumeStabilizer: log('boost') };
  const reply = (b) => Promise.resolve({ ok: true, json: () => Promise.resolve(b), text: () => Promise.resolve(b) });
  global.fetch = window.fetch = (u) => {
    u = String(u);
    if (u === '/api/login-status') return reply({ loggedIn });
    if (u === '/channels') return reply({ result: CHANNELS });
    if (u.startsWith('/api/stream/')) return reply(stream(u.split('/')[3].split('?')[0]));
    return reply({});
  };
  window.eval(fs.readFileSync(path.join(root, 'tv.js'), 'utf8'));
  TV = window.JioTVTV;
  await settle();
}
beforeEach(() => {
  localStorage.clear();
  stream = (id) => ({ url: '/live/' + id + '.m3u8' });
});

test('plays with the channel language, not the language of the TV', async () => {
  await load();
  expect(calls.filter((c) => c[0] === 'play')).toEqual([['play', 'http://localhost/live/1.m3u8', '', 'hi']]);
});

test('a Hindi track known only by its label is selected, once', async () => {
  await load();
  window.onExoTracks([EN, { ...HI, lang: '' }]);
  window.onExoTracks([EN, { ...HI, lang: '' }]);
  expect(calls.filter((c) => c[0] === 'setAudioTrack')).toEqual([['setAudioTrack', 2]]);
});

test('preferred audio from Settings wins over the channel language', async () => {
  localStorage.setItem('tv_audio_pref_v1', '6');
  await load();
  expect(calls.find((c) => c[0] === 'play')[3]).toBe('en,hi');
  window.onExoTracks([{ ...EN, active: false }, { ...HI, active: true }]);
  expect(calls).toContainEqual(['setAudioTrack', 1]);
});

test('OK opens the menu; the audio choice is applied and remembered for the channel', async () => {
  await load();
  window.onExoTracks([EN, { ...HI, active: true, id: 2 }].map((t) => ({ ...t, active: t.lang === 'hi' })));
  expect(TV.S.mode).toBe('bar');                        // menu bar shows on every channel visit
  expect($('b-acts').textContent).toContain('Audio: Hindi');
  keys('ArrowRight', 'ArrowRight', 'Enter');
  expect(TV.S.mode).toBe('pick');
  keys('ArrowUp', 'Enter');
  expect(calls).toContainEqual(['setAudioTrack', 1]);
  expect(TV.S.mode).toBe('watch');
  TV.tune(TV.S.map.byId['1'], { instant: true, force: true });   // same channel again: the saved choice is reused
  await settle();
  expect(calls.filter((c) => c[0] === 'play').pop()).toEqual(['play', 'http://localhost/live/1.m3u8', '', 'en,hi']);
});

test('list: categories on the left, star button adds a favourite, OK plays', async () => {
  await load();
  keys('Enter');
  expect(TV.S.mode).toBe('list');
  expect([...document.querySelectorAll('.cat')].map((c) => c.textContent)).toEqual(
    ['Language: All', '★ Favourites0', 'All channels3', 'News2', 'Infotainment1', 'Settings']);
  keys('ArrowRight', 'Enter');
  expect(TV.S.favs).toEqual({ 1: true });
  expect(document.querySelectorAll('.cat')[1].textContent).toBe('★ Favourites1');
  keys('ArrowLeft', 'ArrowLeft', 'ArrowDown', 'ArrowDown');
  expect($('l-title').textContent).toBe('Infotainment');
  keys('Enter', 'Enter');
  expect(TV.S.cur.name).toBe('Discovery');
});

test('language filter narrows every category and is remembered', async () => {
  await load();
  keys('Enter', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'Enter');
  expect(TV.S.mode).toBe('pick');
  keys('ArrowDown', 'Enter');
  expect(TV.S.mode).toBe('pick');                       // stays open to tick more
  keys('Back');
  expect(TV.S.mode).toBe('list');
  expect([...document.querySelectorAll('.cat')].map((c) => c.textContent)).toContain('All channels2');
  expect(localStorage.getItem('tv_lang_v1')).toBe('1');
});

const ch = (id, cat, lang) => ({ channel_id: id, channel_name: id, channelCategoryId: cat, channelLanguageId: lang });
const MIXED = [ch('en-kids', 7, 6), ch('ta-kids', 7, 8), ch('hi-news', 12, 1), ch('hi-kids1', 7, 1), ch('en-news', 12, 6), ch('hi-movie', 6, 1), ch('hi-kids2', 7, 1)];

test('Hindi and English only: others are gone, sorted by language, then category, numbers unchanged', async () => {
  localStorage.setItem('tv_lang_v1', '1,6');
  await load();
  const m = TV.buildMap(MIXED, {});
  expect(m.list.map((c) => c.numStr + ' ' + c.name)).toEqual(
    ['006 hi-movie', '004 hi-kids1', '007 hi-kids2', '003 hi-news', '001 en-kids', '005 en-news']);
  expect(m.byId['ta-kids']).toBeUndefined();
});

test('channel up stays in Hindi kids until they run out, then goes to the next Hindi category', async () => {
  localStorage.setItem('tv_lang_v1', '1,6');
  await load();
  TV.S.map = TV.buildMap(MIXED, {});
  TV.tune(TV.S.map.byId['hi-kids1'], { instant: true });
  const seen = [];
  for (let i = 0; i < 3; i++) { await settle(); keys('ChannelUp'); seen.push(TV.S.cur.name); }
  expect(seen).toEqual(['hi-kids2', 'hi-news', 'en-kids']);
  await settle();
  keys('ChannelDown');
  expect(TV.S.cur.name).toBe('hi-news');
});

test('a language nobody broadcasts any more does not leave an empty list', async () => {
  localStorage.setItem('tv_lang_v1', '16');
  await load();
  expect(TV.S.map.list).toHaveLength(3);
});

test('Back closes one level at a time', async () => {
  await load();
  keys('ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter');
  expect(TV.S.mode).toBe('settings');
  keys('Enter');
  expect(TV.S.mode).toBe('pick');
  keys('Back');
  expect(TV.S.mode).toBe('settings');
  expect(shown('settings')).toBe(true);
  keys('Back');
  expect(TV.S.mode).toBe('watch');
});

test('login: Backspace deletes a digit and typing goes on', async () => {
  await load(false);
  keys('9', '8', 'Backspace', '7');
  expect($('jl-num').value).toBe('97');
  expect(shown('jtvz-login')).toBe(true);
  keys('Back');
  expect(shown('jtvz-login')).toBe(false);
});

test('pause and the sleep timer reach ExoPlayer', async () => {
  await load();
  keys('MediaPlayPause', 'MediaPlayPause');
  expect(calls.filter((c) => c[0] === 'setPaused')).toEqual([['setPaused', true], ['setPaused', false]]);
  keys('ContextMenu', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter', 'ArrowDown', 'Enter', 'Back');
  expect(TV.S.sleepMin).toBe(30);
  jest.advanceTimersByTime(31 * 60000);
  expect(TV.S.asleep).toBe(true);
  expect(calls).toContainEqual(['stop']);
});

test('a protected stream is played with its license, then falls back to HLS', async () => {
  stream = () => ({ url: '/render.mpd?auth=x', license: '/drm?auth=y', hls: '/live/auto/1.m3u8' });
  await load();
  const fail = async () => { window.onExoError(6004, 'drm'); await settle(); };
  await fail();
  await fail();
  const plays = calls.filter((c) => c[0] === 'play').map((c) => [c[1].replace(/[?&]_r=.*/, ''), c[2]]);
  expect(plays).toEqual([
    ['http://localhost/render.mpd?auth=x', 'http://localhost/drm?auth=y'],
    ['http://localhost/render.mpd?auth=x', 'http://localhost/drm?auth=y'],
    ['http://localhost/live/auto/1.m3u8', ''],
  ]);
});

test('Sign out asks first, then stops playback and shows the login', async () => {
  await load();
  keys('ContextMenu', 'ArrowUp', 'Enter', 'ArrowDown', 'Enter');
  expect(TV.S.mode).toBe('settings');
  keys('Enter', 'ArrowDown', 'Enter');
  await settle();
  expect(calls).toContainEqual(['stop']);
  expect(shown('jtvz-login')).toBe(true);
});

test('a hand-picked audio track is remembered by position even when the label is wrong', async () => {
  await load();
  const ch = { id: '9', name: 'TravelXP', lang: 6, numStr: '009' };
  TV.tune(ch, { instant: true, force: true });
  await settle();
  // both tracks are wrongly labelled "English"; the one the user wants is track 2
  const tracks = [{ id: 0, lang: 'en', label: 'English', supported: true, active: true },
                  { id: 1, lang: 'en', label: 'English', supported: true, active: false }];
  window.onExoTracks(tracks);
  keys('ArrowRight', 'ArrowRight', 'Enter');        // bar -> Audio button -> picker
  expect(TV.S.mode).toBe('pick');
  expect($('pick-rows').textContent).toContain('Track 2');
  keys('ArrowDown', 'Enter');                        // pick track 2 by position
  expect(calls).toContainEqual(['setAudioTrack', 1]);
  // tune away and back: the saved position is reselected despite the wrong label
  calls.length = 0;
  TV.tune(ch, { instant: true, force: true });
  await settle();
  window.onExoTracks(tracks);
  expect(calls).toContainEqual(['setAudioTrack', 1]);
});
