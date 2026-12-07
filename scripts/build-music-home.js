#!/usr/bin/env node
// Builds public/data/music-home.json: the pool of acclaimed albums the Music home page picks 30 from.
// Run from the project folder:  node scripts/build-music-home.js
// 1. Reads the winners and nominees of album awards from Wikipedia (CC BY-SA): Grammy Album of the Year, the Grammy
//    album awards for rap, rock, alternative, R&B, pop vocal and country, and the Mercury Prize.
// 2. Finds each album on MusicBrainz (one look-up per second, as MusicBrainz asks). Answers are kept in
//    cache/music-home-build.json, so a second run (for example after the next Grammys) only looks up new albums.
//    The first run takes 20-30 minutes.
// Albums that cannot be found with confidence are left out and listed at the end.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const UA = 'KodiExplorer/0.1 ( https://github.com/bobrauck-ops/kodi-explorer )';

const SOURCES = [
  { page: 'Grammy_Award_for_Album_of_the_Year', award: 'Grammy Album of the Year', fmt: 'grammy' },
  { page: 'Grammy_Award_for_Best_Rap_Album', award: 'Grammy Best Rap Album', fmt: 'grammy' },
  { page: 'Grammy_Award_for_Best_Rock_Album', award: 'Grammy Best Rock Album', fmt: 'grammy' },
  { page: 'Grammy_Award_for_Best_Alternative_Music_Album', award: 'Grammy Best Alternative Album', fmt: 'grammy' },
  { page: 'Grammy_Award_for_Best_R&B_Album', award: 'Grammy Best R&B Album', fmt: 'grammy' },
  { page: 'Grammy_Award_for_Best_Pop_Vocal_Album', award: 'Grammy Best Pop Vocal Album', fmt: 'grammy' },
  { page: 'Grammy_Award_for_Best_Contemporary_Country_Album', award: 'Grammy Best Country Album', fmt: 'grammy' },
  { page: 'Mercury_Prize', award: 'Mercury Prize', fmt: 'mercury' },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/^the /, '').replace(/[^a-z0-9]+/g, ' ').trim();

// ---------- Wikipedia ----------
async function wiki(page, hops = 0) {
  const r = await fetch('https://en.wikipedia.org/w/index.php?action=raw&title=' + encodeURIComponent(page), { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('Wikipedia ' + page + ': HTTP ' + r.status);
  const t = await r.text();
  const m = t.match(/^#REDIRECT\s*\[\[([^\]]+)\]\]/i);
  return m && hops < 3 ? wiki(m[1].replace(/ /g, '_'), hops + 1) : t;
}
function clean(s) {
  let t = String(s);
  t = t.replace(/<ref[^>]*\/>/g, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '');
  for (let i = 0; i < 4; i++) t = t.replace(/\{\{\s*(?:nowrap|sort\|[^|{}]*)\|((?:[^{}]|\{\{[^{}]*\}\})*)\}\}/gi, '$1');
  t = t.replace(/\{\{[^{}]*\}\}/g, '');
  t = t.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replace(/\[\[([^\]]*)\]\]/g, '$1');
  t = t.replace(/'{2,}/g, '').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
  return t.replace(/\s+/g, ' ').trim();
}
const cellText = (line) => { const s = line.replace(/^\|/, ''); const i = s.search(/\|(?![^[]*\]\])(?![^{]*\}\})/); return i >= 0 && /=/.test(s.slice(0, i)) ? s.slice(i + 1) : s; };
// The first artist of "A and B", "A featuring B", "A & B", "A, B": enough to find the album.
const firstArtist = (a) => a.split(/\s+(?:and|featuring|feat\.|with|&|x)\s+|,\s*/i)[0].trim();

// Grammy tables: a header cell with the year, then rows of "| ''Album''" followed by "| Artist". Winners are highlighted.
function parseGrammy(text, award) {
  const out = [];
  const lines = text.split('\n');
  let year = 0, rowWin = false, pending = null;
  for (const L of lines) {
    if (L.startsWith('|-')) { rowWin = /FAEB86/i.test(L); pending = null; continue; }
    if (L.startsWith('!')) { const m = L.match(/\|\s*(\d{4})\s*\]\]/) || L.match(/\b(19[5-9]\d|20[0-4]\d)\b/); if (m) year = +m[1]; continue; }
    // Some pages put the year in an ordinary cell: "| rowspan=6 | [[38th Annual Grammy Awards|1996]]".
    const yc = L.startsWith('|') && L.match(/Grammy Awards\|\s*(\d{4})\s*\]\]/);
    if (yc) { year = +yc[1]; pending = null; continue; }
    if (!L.startsWith('|') || L.startsWith('|}') || L.startsWith('|+') || !year) continue;
    const c = cellText(L);
    if (!pending) {
      // The cell is just the title in italics, sometimes bold too ("''[[Faith (album)|'''Faith''']]''"): read the whole cell.
      if (/^\s*'{2}/.test(c.trim())) pending = { title: clean(c).replace(/\s*\((?:album|soundtrack)\)$/i, ''), win: rowWin || /'''/.test(c) };
    } else {
      const artist = clean(c);
      if (artist && pending.title) out.push({ title: pending.title, artist, year, award, winner: pending.win });
      pending = null;
    }
  }
  return out;
}
// Mercury Prize: per year a winner cell "Artist – ''Album''" and a bulleted list of the other nominees.
function parseMercury(text, award) {
  const out = [];
  let year = 0;
  for (const L of text.split('\n')) {
    const y = L.match(/^\|[^|]*\|\s*(19\d\d|20\d\d)\s*<br/) || L.match(/^\|\s*(?:align="center"\s*\|)?\s*(19\d\d|20\d\d)\s*<br/);
    if (y) { year = +y[1]; continue; }
    if (!year) continue;
    const bullet = L.startsWith('*');
    if (!bullet && !L.startsWith('|')) continue;
    const c = bullet ? L.slice(1) : cellText(L);
    const m = c.match(/^(.*?)\s+[–-]\s+(?:\{\{nowrap\|\s*)?''+(.+?)''+/);
    if (!m) continue;
    out.push({ title: clean(m[2]), artist: clean(m[1]), year, award, winner: !bullet });
  }
  return out;
}

// ---------- MusicBrainz ----------
const CACHE_FILE = path.join(root, 'cache', 'music-home-build.json');
let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch (e) { cache = {}; }
const saveCache = () => { fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true }); fs.writeFileSync(CACHE_FILE, JSON.stringify(cache)); };
let last = 0;
async function mbSearch(q) {
  if (cache[q]) return cache[q];
  // MusicBrainz is often busy for everyone. Keep asking, waiting longer each time (up to 30 s), for about 5 minutes.
  for (let attempt = 0; attempt < 20; attempt++) {
    const wait = last + 1100 - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    let r;
    try { r = await fetch('https://musicbrainz.org/ws/2/release-group?fmt=json&limit=5&query=' + encodeURIComponent(q), { headers: { 'User-Agent': UA } }); }
    catch (e) { await sleep(5000); continue; }   // network hiccup
    if (r.status === 503 || r.status >= 500) {
      await r.arrayBuffer().catch(() => {});
      await sleep(Math.min(30000, ((+r.headers.get('retry-after')) || 1) * 1000 * Math.pow(1.5, attempt)));
      continue;
    }
    if (!r.ok) throw new Error('MusicBrainz HTTP ' + r.status);
    const j = await r.json();
    cache[q] = (j['release-groups'] || []).map((g) => ({
      id: g.id, title: g.title, score: g.score, type: g['primary-type'] || '', sec: g['secondary-types'] || [],
      date: g['first-release-date'] || '', artist: (g['artist-credit'] || []).map((c) => c.name + (c.joinphrase || '')).join(''),
    }));
    return cache[q];
  }
  throw new Error('MusicBrainz stayed busy');
}
const esc = (s) => s.replace(/[\\+\-!(){}[\]^"~*?:/]|&&|\|\|/g, (c) => '\\' + c);
async function match(a) {
  const want = norm(a.title), who = norm(firstArtist(a.artist));
  const tries = [`releasegroup:"${esc(a.title)}" AND artist:"${esc(firstArtist(a.artist))}"`, `"${esc(a.title)}" AND artist:"${esc(firstArtist(a.artist))}"`];
  for (const q of tries) {
    const rs = await mbSearch(q);
    const ok = rs.filter((g) => !g.sec.some((s) => /spokenword|audiobook|interview|audio drama/i.test(s)))
      .filter((g) => norm(g.artist).includes(who) || who.includes(norm(g.artist)))
      .filter((g) => norm(g.title) === want || norm(g.title).startsWith(want + ' ') || want.startsWith(norm(g.title) + ' '));
    // Prefer the exact title, then a plain studio album (not live or a compilation), then an album over a single,
    // then the one released nearest the award year.
    const exact = (g) => +(norm(g.title) === want), plain = (g) => +!g.sec.length, album = (g) => +(g.type === 'Album');
    const dist = (g) => Math.abs((+g.date.slice(0, 4) || 0) - a.year);
    ok.sort((x, y) => exact(y) - exact(x) || plain(y) - plain(x) || album(y) - album(x) || dist(x) - dist(y));
    if (ok.length) return ok[0];
  }
  return null;
}

(async () => {
  const all = [];
  for (const s of SOURCES) {
    const text = await wiki(s.page);
    const got = s.fmt === 'grammy' ? parseGrammy(text, s.award) : parseMercury(text, s.award);
    console.log(`${s.award}: ${got.length} nominations, ${got.filter((x) => x.winner).length} winners`);
    all.push(...got);
    await sleep(500);
  }
  // One entry per album, with every award it was up for.
  const byKey = new Map();
  for (const a of all) {
    const k = norm(a.title) + '|' + norm(firstArtist(a.artist));
    const e = byKey.get(k) || { ...a, awards: [] };
    e.awards.push((a.winner ? 'Won ' : 'Nominated, ') + a.award + ' (' + a.year + ')');
    e.winner = e.winner || a.winner;
    byKey.set(k, e);
  }
  const albums = [...byKey.values()];
  if (process.argv.includes('--parse-only')) {   // check the Wikipedia part without touching MusicBrainz
    console.log(albums.length + ' different albums. Samples:');
    for (const i of [0, 1, 50, 200, 400, 600, 800, albums.length - 1]) if (albums[i]) console.log('  ', albums[i].artist, '-', albums[i].title, albums[i].year, albums[i].winner ? 'WIN' : '');
    return;
  }
  console.log(`${albums.length} different albums. Finding them on MusicBrainz (cached answers are reused)...`);
  const found = [], missing = [];
  let n = 0;
  const skipped = [];
  for (const a of albums) {
    let m;
    try { m = await match(a); }
    catch (e) { skipped.push(a.artist + ' - ' + a.title); if (++n % 25 === 0) saveCache(); continue; }   // try again next run
    if (m) found.push({ id: m.id, title: m.title, artist: m.artist, year: +m.date.slice(0, 4) || a.year, winner: a.winner, awards: a.awards });
    else missing.push(a.artist + ' - ' + a.title + ' (' + a.year + ')');
    if (++n % 25 === 0) { saveCache(); console.log(`  ${n}/${albums.length} (${found.length} found)`); }
  }
  saveCache();
  const uniq = [...new Map(found.map((x) => [x.id, x])).values()];
  const out = {
    built: new Date().toISOString().slice(0, 10),
    about: 'Winners and nominees of the Grammy Album of the Year, the Grammy album awards for rap, rock, alternative, R&B, pop vocal and country, and the Mercury Prize. Lists from Wikipedia (CC BY-SA); albums matched to MusicBrainz.',
    albums: uniq,
  };
  fs.writeFileSync(path.join(root, 'public', 'data', 'music-home.json'), JSON.stringify(out));
  console.log(`Done: ${uniq.length} albums in public/data/music-home.json. Not found on MusicBrainz: ${missing.length}.`);
  if (skipped.length) console.log(`MusicBrainz was too busy to look up ${skipped.length} albums; run the script again later to add them.`);
  if (missing.length) console.log(missing.map((m) => '  - ' + m).join('\n'));
})().catch((e) => { console.error(e.message); process.exit(1); });
