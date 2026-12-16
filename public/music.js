// Music (prototype): artists and albums from MusicBrainz, drawn in the same radial graph as films,
// with "Play on Spotify". The server (music.js in the project folder) talks to MusicBrainz and Spotify.
// Relies on globals from index.html (view, esc, toast, pushTrail, card) and graph.js (GRAPH, dedupe, short),
// and homeTabsHtml() from home.js.

const MUSIC = { spotify: null, current: null };
const MB_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Album covers come through our own server, which keeps a copy of each (see music.js in the project folder).
const cover = (id, size) => '/cover/' + id + '/' + size;

async function mb(p, params = {}) {
  const u = new URL('/mb/' + p, location.origin);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'MusicBrainz error ' + r.status);
  return j;
}
async function spotifyStatus(fresh) {
  if (!MUSIC.spotify || fresh) {
    try { MUSIC.spotify = await (await fetch('/spotify/status')).json(); } catch (e) { MUSIC.spotify = { configured: false, connected: false }; }
  }
  return MUSIC.spotify;
}
const spotifyLogin = () => { location.href = '/spotify/login?return=' + encodeURIComponent(location.hash || '#/music'); };
const spotifyIdFrom = (rels, kind) => {
  for (const r of rels || []) {
    const m = r.url && r.url.resource && r.url.resource.match(new RegExp('open\\.spotify\\.com/' + kind + '/([A-Za-z0-9]{22})'));
    if (m) return m[1];
  }
  return '';
};
const yearsOf = (ls) => (!ls || !ls.begin ? '' : ls.begin.slice(0, 4) + (ls.ended ? '–' + (ls.end ? ls.end.slice(0, 4) : '') : '–'));
const creditName = (ac) => (ac || []).map((c) => c.name + (c.joinphrase || '')).join('');

// ---------- nodes ----------
const artistNode = (a, sub) => ({ kind: 'artist', label: a.name, sub: sub || '', href: '#/g/artist/' + a.id });
const albumNode = (rg, sub) => ({
  kind: 'album', label: rg.title, img: cover(rg.id, 250), href: '#/g/album/' + rg.id,
  sub: sub !== undefined ? sub : (rg['first-release-date'] || '').slice(0, 4),
});

// An artist's albums: studio albums and soundtracks (Purple Rain) first-to-last; if they have none, everything.
// We ask only for official albums: busy artists have hundreds of singles and bootlegs, which used to crowd
// real albums out of the first page of 100.
const ALBUM_KINDS = new Set(['Soundtrack']);
async function artistAlbums(id) {
  let d = await mb('release-group', { artist: id, type: 'album', 'release-group-status': 'website-default', limit: 100 });
  if (!(d['release-groups'] || []).length) d = await mb('release-group', { artist: id, limit: 100 });   // a DJ with only singles and EPs
  const all = (d['release-groups'] || []).filter((g) => g['first-release-date']);
  const studio = all.filter((g) => g['primary-type'] === 'Album' && (g['secondary-types'] || []).every((t) => ALBUM_KINDS.has(t)));
  return (studio.length ? studio : all).sort((a, b) => a['first-release-date'].localeCompare(b['first-release-date']));
}

// Which artist-to-artist relationships we show, and under which heading. Others (tributes, romances...) are left out.
const REL_GROUP = {
  'collaboration': 'related', 'subgroup': 'related', 'artist rename': 'related', 'is person': 'related', 'founder': 'related',
  'supporting musician': 'played', 'instrumental supporting musician': 'played', 'vocal supporting musician': 'played', 'conductor position': 'played',
  'teacher': 'family', 'married': 'family', 'sibling': 'family', 'parent': 'family',
};

// Wikidata fills in band members MusicBrainz is missing (the Beastie Boys' DJ Hurricane, for one).
// Never fails: without Wikidata the page shows MusicBrainz alone.
async function wikidataMembers(id) {
  try { const r = await fetch('/wikidata/members/' + id); if (r.ok) return await r.json(); } catch (e) { /* offline */ }
  return { members: [], memberOf: [] };
}
const normName = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
const spellText = ([from, to]) => (from && from === to ? from : (from || '') + '–' + (to || ''));
// Add people from Wikidata who are not already listed, matched by any of their MusicBrainz IDs or by name.
function addWikidata(list, extra) {
  const ids = new Set(list.map((n) => n.href.split('/').pop())), names = new Set(list.map((n) => normName(n.label)));
  for (const e of extra || []) {
    if (e.mbids.some((m) => ids.has(m)) || names.has(normName(e.name))) continue;
    const when = e.spells.length ? ' ' + e.spells.map(spellText).join(', ') : '';
    list.push({ ...artistNode({ id: e.mbids[0], name: e.name }, 'member' + when), source: 'Wikidata' });
    ids.add(e.mbids[0]); names.add(normName(e.name));
  }
}

async function loadArtistFocus(id) {
  const [a, albums, wd] = await Promise.all([mb('artist/' + id, { inc: 'artist-rels+url-rels+genres' }), artistAlbums(id), wikidataMembers(id)]);
  const isGroup = a.type === 'Group' || a.type === 'Orchestra' || a.type === 'Choir';
  const g = { members: [], memberOf: [], related: [], played: [], family: [] };
  for (const r of a.relations || []) {
    if (r['target-type'] !== 'artist' || !r.artist) continue;
    const when = r.begin ? ' ' + r.begin.slice(0, 4) + (r.ended ? '–' + (r.end ? r.end.slice(0, 4) : '') : '–') : '';
    const attrs = (r.attributes || []).filter((x) => x !== 'original').slice(0, 2).join(', ');
    if (r.type === 'member of band') {
      // Members often have a long list of instruments; the years say more.
      const role = (r.attributes || []).includes('original') ? 'founding member' : 'member';
      (r.direction === 'backward' ? g.members : g.memberOf).push(artistNode(r.artist, role + when));
    } else if (REL_GROUP[r.type]) {
      const what = r.type.replace(/ position$/, '').replace(/^(instrumental|vocal) /, '');
      g[REL_GROUP[r.type]].push(artistNode(r.artist, attrs || what));
    }
  }
  addWikidata(g.members, wd.members);
  addWikidata(g.memberOf, wd.memberOf);
  // In the order they joined (anyone without dates last), so Wikidata's additions sit among the others.
  const joined = (n) => (n.sub.match(/\b(\d{4})/) || [, '9999'])[1];
  g.members.sort((x, y) => joined(x).localeCompare(joined(y)));
  const uniq = (list) => dedupe(list.map((n) => ({ ...n, id: n.href })));
  const genres = (a.genres || []).sort((x, y) => (y.count || 0) - (x.count || 0)).slice(0, 2).map((x) => x.name);
  const spotifyId = spotifyIdFrom(a.relations, 'artist');
  const f = {
    type: 'artist', id, title: a.name, music: true, spotifyId, artistName: a.name,
    sub: [a.type, a.area && a.area.name, yearsOf(a['life-span']), ...genres].filter(Boolean).join(' · '),
    overview: [a.disambiguation, albums.length ? albums.length + ' albums' : ''].filter(Boolean).join(' · '),
    groups: [
      { key: 'members', label: 'Members', initial: 6, items: uniq(g.members) },
      { key: 'memberof', label: isGroup ? 'Part of' : 'Member of', initial: 5, items: uniq(g.memberOf) },
      { key: 'albums', label: 'Albums', initial: 8, items: albums.map((rg) => albumNode(rg)) },
      { key: 'related', label: 'Related acts', initial: 4, items: uniq(g.related) },
      { key: 'played', label: 'Played with', initial: 5, items: uniq(g.played) },
      { key: 'family', label: 'Family & teachers', initial: 3, items: uniq(g.family) },
    ],
  };
  // The photo comes from Spotify (MusicBrainz has none). Drawn without it if Spotify is not connected.
  if (spotifyId && (await spotifyStatus()).connected) {
    try { const j = await (await fetch('/spotify/artist?id=' + spotifyId)).json(); if (j.image) f.img = j.image; } catch (e) { /* no photo */ }
  }
  return f;
}

// An album = a MusicBrainz "release group". Its credits live on one particular release (pressing) of it:
// we use the earliest official one.
async function loadAlbumFocus(id) {
  const [rg, rl] = await Promise.all([
    mb('release-group/' + id, { inc: 'artist-credits+genres+url-rels' }),
    mb('release', { 'release-group': id, status: 'official', limit: 100 }),
  ]);
  const releases = (rl.releases || []).slice().sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  const pick = releases[0];
  const r = pick ? await mb('release/' + pick.id, { inc: 'recordings+artist-credits+url-rels+artist-rels+recording-level-rels+work-rels+work-level-rels' }) : null;
  const mainIds = new Set((rg['artist-credit'] || []).map((c) => c.artist.id));
  const tracks = r ? (r.media || []).flatMap((m) => m.tracks || []) : [];
  const featured = new Map(), producers = new Map(), musicians = new Map(), writers = new Map();
  const add = (map, artist, what) => { const e = map.get(artist.id) || { artist, what: new Set(), n: 0 }; if (what) e.what.add(what); e.n++; map.set(artist.id, e); };
  for (const t of tracks) {
    for (const c of t['artist-credit'] || []) if (!mainIds.has(c.artist.id)) add(featured, c.artist, '');
    const rec = t.recording || {};
    for (const rel of rec.relations || []) {
      if (rel.artist && rel.type === 'producer') add(producers, rel.artist, 'producer');
      else if (rel.artist && (rel.type === 'instrument' || rel.type === 'vocal' || rel.type === 'performer') && !mainIds.has(rel.artist.id)) add(musicians, rel.artist, (rel.attributes || [])[0] || rel.type);
      else if (rel.work) for (const wr of rel.work.relations || []) if (wr.artist && ['composer', 'lyricist', 'writer'].includes(wr.type)) add(writers, wr.artist, wr.type);
    }
  }
  for (const rel of (r && r.relations) || []) {
    if (rel.artist && rel.type === 'producer') add(producers, rel.artist, 'producer');
    else if (rel.artist && (rel.type === 'instrument' || rel.type === 'vocal' || rel.type === 'performer') && !mainIds.has(rel.artist.id)) add(musicians, rel.artist, (rel.attributes || [])[0] || rel.type);
  }
  const nodes = (map, sub) => [...map.values()].sort((a, b) => b.n - a.n).map((e) => artistNode(e.artist, sub(e)));
  const tracksSub = (e) => e.n + (e.n === 1 ? ' track' : ' tracks');
  const main = (rg['artist-credit'] || [])[0];
  const more = main ? (await artistAlbums(main.artist.id)).filter((x) => x.id !== id) : [];
  const yr = (rg['first-release-date'] || '').slice(0, 4);
  const albumCredit = creditName(rg['artist-credit']);
  const media = r ? (r.media || []) : [];
  const trackList = media.flatMap((m, mi) => (m.tracks || []).map((t) => ({
    disc: media.length > 1 ? mi + 1 : 0, number: t.position, title: t.title, length: t.length || 0,
    by: creditName(t['artist-credit']) !== albumCredit ? creditName(t['artist-credit']) : '',
  })));
  trackList.forEach((t, i) => { t.n = i + 1; });   // position on the whole album, for Spotify
  const genres = (rg.genres || []).sort((x, y) => (y.count || 0) - (x.count || 0)).slice(0, 2).map((x) => x.name);
  return {
    type: 'album', id, title: rg.title, music: true, img: cover(id, 500), year: +yr || 0, tracks: trackList,
    artistName: creditName(rg['artist-credit']),
    // Each credited artist as [name on this album, their own name]: "Bach; Glenn Gould" -> Bach and Glenn Gould, separately.
    credits: (rg['artist-credit'] || []).map((c) => [c.name, c.artist && c.artist.name]),
    spotifyId: spotifyIdFrom(r && r.relations, 'album') || spotifyIdFrom(rg.relations, 'album'),
    sub: [creditName(rg['artist-credit']), yr, tracks.length ? tracks.length + ' tracks' : '', ...genres].filter(Boolean).join(' · '),
    overview: [rg.disambiguation, 'Credits from the ' + (pick && pick.date ? pick.date.slice(0, 4) + ' ' : '') + 'release' + (pick && pick.country ? ' (' + pick.country + ')' : '') + ' on MusicBrainz.'].filter(Boolean).join(' · '),
    groups: [
      { key: 'artist', label: 'Artist', items: (rg['artist-credit'] || []).map((c) => artistNode(c.artist, 'Artist')) },
      { key: 'featured', label: 'Featuring', initial: 5, items: nodes(featured, tracksSub) },
      { key: 'producers', label: 'Produced by', initial: 4, items: nodes(producers, () => 'Producer') },
      { key: 'writers', label: 'Written by', initial: 4, items: nodes(writers, (e) => [...e.what].join(', ')) },
      { key: 'musicians', label: 'Musicians', initial: 5, items: nodes(musicians, (e) => [...e.what].slice(0, 2).join(', ')) },
      { key: 'more', label: main ? 'More by ' + main.name : 'More', initial: 6, items: more.map((x) => albumNode(x)) },
    ],
  };
}

async function loadMusicFocus(type, id) {
  if (!MB_UUID.test(id)) throw new Error('Not a valid MusicBrainz id');
  return type === 'artist' ? loadArtistFocus(id) : loadAlbumFocus(id);
}

// ---------- playing ----------
// The artist or album on screen (graph or list view). Set whenever one is drawn.
// trackIndex (0-based) plays that song and lets the rest of the album carry on after it.
async function playOnSpotify(trackIndex) {
  const f = MUSIC.current;
  if (!f || !f.music) return;
  const t = Number.isInteger(trackIndex) && f.tracks ? f.tracks[trackIndex] : null;
  const st = await spotifyStatus(true);
  if (!st.configured) return toast('Add spotifyClientId to config.json first (see the README).', 6000);
  if (!st.connected) return spotifyLogin();
  toast('Starting ' + (t ? '“' + t.title + '”' : f.type === 'album' ? '“' + f.title + '”' : f.title) + ' on Spotify…', 20000);
  try {
    const r = await fetch('/spotify/play', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: t ? 'track' : f.type, spotifyId: f.spotifyId, title: f.title, artist: f.artistName, year: f.year, credits: f.credits,
        ...(t ? { track: t.title, trackNumber: t.n, trackUri: f.trackUri || '' } : {}) }),
    });
    const j = await r.json();
    if (j.login) { MUSIC.spotify = null; return spotifyLogin(); }
    if (r.status === 404 && j.notFound && f.type === 'album') {
      // The album is not on Spotify (or not under its name): offer its artist instead of guessing at another album.
      // A classical album credits the composer first and the performer second; the performer is the one to play.
      const c = f.credits || [], who = c.length > 1 ? (c[1][1] || c[1][0]) : f.artistName;
      return toast(j.error, 12000, who && { label: '▶ Play ' + who, run: () => playArtistOnSpotify(who) });
    }
    if (!r.ok) return toast(j.error || 'Spotify did not start playing.', 7000);
    const m = j.match, tr = j.track;
    const warn = [];
    if (!m.sure) warn.push(`album is “${m.name}”${m.artist ? ' by ' + m.artist : ''}${m.year ? ' (' + m.year + ')' : ''}`);
    if (tr && !tr.sure) warn.push(`song is “${tr.name}”`);
    toast(warn.length ? `⚠ Not an exact match: ${warn.join(', ')}. Playing on ${j.device}.` : `Playing ${tr ? '“' + tr.name + '” ' : ''}on ${j.device}.`, warn.length ? 9000 : 4000);
    markPlaying(t ? trackIndex : -1);
    setTimeout(npRefresh, 800);   // show it in the now-playing bar
  } catch (e) { toast('Failed: ' + e.message, 6000); }
}
// An artist by name, for when their album is not on Spotify.
async function playArtistOnSpotify(name) {
  toast('Starting ' + name + ' on Spotify…', 20000);
  try {
    const r = await fetch('/spotify/play', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'artist', artist: name, title: name }) });
    const j = await r.json();
    if (j.login) { MUSIC.spotify = null; return spotifyLogin(); }
    if (!r.ok) return toast(j.error || 'Spotify did not start playing.', 7000);
    toast((j.match.sure ? '' : '⚠ Not an exact match: ') + 'Playing ' + j.match.name + ' on ' + j.device + '.', j.match.sure ? 4000 : 9000);
    setTimeout(npRefresh, 800);
  } catch (e) { toast('Failed: ' + e.message, 6000); }
}
function markPlaying(i) {
  document.querySelectorAll('.trk.on').forEach((el) => el.classList.remove('on'));
  const el = document.getElementById('trk-' + i);
  if (el) el.classList.add('on');
}

// ---------- tracklist (album pages, both views) ----------
const mmss = (ms) => { if (!ms) return ''; const sec = Math.round(ms / 1000); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); };
function tracksHtml(f) {
  if (!f.tracks || !f.tracks.length) return '';
  let disc = -1, rows = '';
  f.tracks.forEach((t, i) => {
    if (t.disc && t.disc !== disc) { disc = t.disc; rows += `<div class="trdisc">Disc ${t.disc}</div>`; }
    rows += `<div class="trk" id="trk-${i}" onclick="playOnSpotify(${i})" title="Play from this song">
      <button class="trp" aria-label="Play ${esc(t.title)}">▶</button><span class="trn">${esc(t.number)}</span>
      <span class="trt">${esc(t.title)}${t.by ? `<small>${esc(t.by)}</small>` : ''}</span><span class="trl">${mmss(t.length)}</span></div>`;
  });
  const total = f.tracks.reduce((s, t) => s + (t.length || 0), 0);
  return `<h3 id="tracks">Tracks <small class="trsum">${f.tracks.length} songs${total ? ' · ' + Math.round(total / 60000) + ' min' : ''} · click a song to play the album from there</small></h3><div class="tracks">${rows}</div>`;
}

function musicGraphButtons(f) {
  MUSIC.current = f;
  const mbUrl = 'https://musicbrainz.org/' + (f.type === 'album' ? 'release-group' : 'artist') + '/' + f.id;
  const toTracks = f.tracks && f.tracks.length ? `<button class="alt" onclick="document.getElementById('tracks').scrollIntoView({behavior:'smooth'})">♫ Tracks</button>` : '';
  return `<button class="play spotify" onclick="playOnSpotify()">▶ Play on Spotify</button>${toTracks}<a class="srcl" href="${mbUrl}" target="_blank" rel="noopener">MusicBrainz ↗</a>`;
}

// ---------- list view of an artist or album (#/artist/<id>, #/album/<id>) ----------
// The same connections as the graph, as rows of cards. Album covers that are missing fall back to the title.
function musicCard(n) {
  const fallback = `<div class="noimg mart">${esc(n.label)}</div>`;
  const pic = n.img ? `<img loading="lazy" class="sq" src="${esc(n.img)}" alt="" onerror="this.outerHTML=this.dataset.f" data-f="${esc(fallback)}">` : fallback;
  return `<div class="card" onclick="location.hash='${n.href.replace('#/g/', '#/')}'">${pic}<div class="t">${esc(n.label)}</div><div class="s">${esc(n.sub || '')}</div></div>`;
}

async function showMusicList(type, id) {
  const f = await loadFocus(type, id);        // shared with the graph view, and cached
  MUSIC.current = f;
  pushTrail(type + id, f.title);
  const round = type === 'artist';
  const img = f.img ? `<img class="${round ? 'round' : 'sq'}" src="${esc(f.img)}" alt="" onerror="this.remove()">` : '';
  const mbUrl = 'https://musicbrainz.org/' + (type === 'album' ? 'release-group' : 'artist') + '/' + id;
  const sections = f.groups.filter((g) => g.items.length).map((g) =>
    `<h3>${esc(g.label)} <small class="trsum">${g.items.length}</small></h3><div class="grid mgrid">${g.items.map(musicCard).join('')}</div>`).join('');
  view.innerHTML = `<div class="hero mhero">${img}<div><h2>${esc(f.title)}</h2><div class="meta">${esc(f.sub)}</div>
      ${f.overview ? `<div class="overview">${esc(f.overview)}</div>` : ''}
      <button class="play spotify" onclick="playOnSpotify()">▶ Play on Spotify</button><a class="srcl" href="${mbUrl}" target="_blank" rel="noopener">MusicBrainz ↗</a></div></div>
    ${tracksHtml(f)}${sections}${musicCredit}`;
  // Arrived from a song in the search results: mark that song and bring it into view.
  const want = MUSIC.highlight && normQ(MUSIC.highlight);
  MUSIC.highlight = null;
  const i = want && f.tracks ? f.tracks.findIndex((t) => normQ(t.title) === want) : -1;
  const row = i >= 0 && document.getElementById('trk-' + i);
  if (row) { row.classList.add('pick'); setTimeout(() => row.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50); }
}

// ---------- the Music tab ----------
const musicHead = (sub) => `<div class="homehead"><div><h2>Music</h2>${homeTabsHtml('music')}<p class="homesub">${sub}</p></div><div id="spst"></div></div>`;
const musicCredit = '<p class="dcredit">Music data from <a class="srcl" href="https://musicbrainz.org" target="_blank" rel="noopener">MusicBrainz</a> (CC0), cover art from the Cover Art Archive. Playback through Spotify.</p>';

async function paintSpotifyStatus() {
  const el = document.getElementById('spst');
  if (!el) return;
  const st = await spotifyStatus(true);
  el.innerHTML = !st.configured ? '<span class="tvnone">Spotify not set up (add spotifyClientId to config.json)</span>'
    : st.connected ? '<span class="tvnone">● Spotify connected</span>'
    : '<button class="shuffle" onclick="spotifyLogin()">Connect Spotify</button>';
}

// ---------- home: 30 random acclaimed albums ----------
// The pool (public/data/music-home.json) is every winner and nominee of the big album awards, built by
// scripts/build-music-home.js. A new pick avoids albums already shown this session until the pool runs out.
const MUSIC_HOME = { pool: null, picks: null, seen: new Set(), count: 30 };

async function loadMusicPool() {
  if (!MUSIC_HOME.pool) {
    const r = await fetch('data/music-home.json');
    if (!r.ok) throw new Error('The album list has not been built yet (run node scripts/build-music-home.js).');
    MUSIC_HOME.pool = (await r.json()).albums || [];
  }
  return MUSIC_HOME.pool;
}
function pickAlbums() {
  const pool = MUSIC_HOME.pool;
  let left = pool.filter((a) => !MUSIC_HOME.seen.has(a.id));
  if (left.length < MUSIC_HOME.count) { MUSIC_HOME.seen.clear(); left = pool.slice(); }
  for (let i = left.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [left[i], left[j]] = [left[j], left[i]]; }
  MUSIC_HOME.picks = left.slice(0, MUSIC_HOME.count);
  MUSIC_HOME.picks.forEach((a) => MUSIC_HOME.seen.add(a.id));
}
function musicHomeCards() {
  return MUSIC_HOME.picks.map((a, i) => {
    const n = { label: a.title, img: cover(a.id, 250), href: '#/g/album/' + a.id, sub: a.artist + (a.year ? ' · ' + a.year : '') };
    return musicCard(n).replace('class="card"', `class="card" title="${esc(a.awards.join('\n'))}" style="animation-delay:${Math.min(i * 18, 360)}ms"`)
      .replace('<div class="s">', `<div class="s">${a.winner ? '🏆 ' : ''}`);
  }).join('');
}
function newMusicSelection() {
  if (!MUSIC_HOME.pool) return;
  pickAlbums();
  const g = document.getElementById('homegrid');
  if (g) g.innerHTML = musicHomeCards();
}

async function showMusic(sub, arg) {
  // Old music-only search links (the now-playing bar uses one) go to the one search for everything.
  if (sub === 'search' && arg) return location.replace('#/search/' + encodeURIComponent(arg));
  pushTrail('music', 'Music');
  view.innerHTML = musicHead('A random selection of acclaimed albums: winners (🏆) and nominees of the Grammy Album of the Year, the Grammy album awards for rap, rock, alternative, R&B, pop and country, and the Mercury Prize. Click one to see who made it and play it, or use the search bar above to find any artist, album or song.')
    .replace('<div id="spst"></div>', '<div class="mhbtns"><div id="spst"></div><button class="shuffle" onclick="newMusicSelection()">↻ New selection</button></div>') +
    `<div id="homegrid" class="grid homegrid mgrid"><p class="msg">Picking albums…</p></div>` + musicCredit;
  paintSpotifyStatus();
  try { await loadMusicPool(); }
  catch (e) { const g = document.getElementById('homegrid'); if (g) g.innerHTML = `<p class="msg">${esc(e.message)}</p>`; return; }
  if (!MUSIC_HOME.picks) pickAlbums();            // keep the same selection when you come back
  const g = document.getElementById('homegrid');
  if (g) g.innerHTML = musicHomeCards();
}

// Photos arrive one by one after the results are shown; an artist without one keeps the name card.
function addSearchPhotos() {
  for (const el of view.querySelectorAll('.mart[data-mbid]')) {
    fetch('/artist-photo/' + el.dataset.mbid).then((r) => r.json()).then((j) => {
      if (!j.image || !el.isConnected) return;
      const img = new Image();
      img.className = 'mart'; img.alt = ''; img.src = j.image;
      img.onload = () => el.replaceWith(img);
    }).catch(() => { /* keep the name card */ });
  }
}
