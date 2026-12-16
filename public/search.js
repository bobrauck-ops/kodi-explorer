// One search for everything (#/search/<words>): movies, TV shows and people from TMDB, and artists, albums and
// songs from MusicBrainz, asked at the same time. Each kind gets its own row of cards, and the rows that best match
// what was typed come first (see rankSections).
// Relies on globals from index.html (view, esc, year, card, pushTrail, tmdb) and music.js (mb, cover, yearsOf,
// creditName, addSearchPhotos, playOnSpotify, MUSIC).

const SEARCH = { token: 0, songs: [] };

// "Purple Rain!" and "purple  rain" are the same search; so are "Beyoncé" and "Beyonce".
const normQ = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
// The words, as one exact phrase for MusicBrainz's search syntax (Lucene).
const phrase = (q) => '"' + q.replace(/[\\"]/g, ' ').trim() + '"';

// The default order, used when nothing decides otherwise.
const SECTION_ORDER = ['movie', 'tv', 'person', 'artist', 'album', 'song'];
const SECTION_LABEL = { movie: 'Movies', tv: 'TV shows', person: 'People', artist: 'Artists', album: 'Albums', song: 'Songs' };

async function showSearch(q) {
  const token = ++SEARCH.token;
  pushTrail('search' + q, 'Search: ' + q);
  $('#q').value = q;
  view.innerHTML = `<div id="sresults"></div><p class="msg" id="spending">Searching movies, TV and music…</p>`;
  const nq = normQ(q);
  const sections = {};
  const paint = () => {
    if (token !== SEARCH.token) return;      // a newer search has started
    const box = document.getElementById('sresults');
    if (!box) return;
    const ranked = rankSections(sections, nq);
    box.innerHTML = bestMatchesHtml(ranked, q) + ranked.map((s) => `<h3>${s.label} <small class="trsum">${s.items.length}</small></h3>
      <div class="grid${s.music ? ' mgrid' : ''}">${s.items.map((it) => it.html).join('')}</div>`).join('');
    addSearchPhotos();
  };
  const done = (kind, s) => { if (s && s.items.length) { sections[kind] = s; paint(); } };

  const film = searchFilm(q).then((r) => Object.entries(r).forEach(([k, s]) => done(k, s)));
  // MusicBrainz answers one request a second, so the artists (the most likely music answer) go first.
  const music = searchArtists(q).then((s) => done('artist', s))
    .then(() => searchAlbums(q)).then((s) => done('album', s))
    .then(() => searchSongs(q, nq)).then((s) => done('song', s))
    .then(() => checkArtistKnown(sections.artist, nq)).then(paint);
  // Songs from Spotify when it is connected (it knows which recording is the famous one); MusicBrainz otherwise.
  const results = await Promise.allSettled([film, music]);
  if (token !== SEARCH.token) return;
  const failed = results.map((r, i) => r.status === 'rejected' ? (i ? 'Music search' : 'Movie and TV search') + ' failed: ' + r.reason.message : '').filter(Boolean);
  const msg = document.getElementById('spending');
  if (!msg) return;
  if (failed.length) msg.textContent = failed.join(' · ');
  else if (!Object.keys(sections).length) msg.textContent = 'No results.';
  else msg.outerHTML = '<p class="dcredit">Movie and TV data from TMDB. Music data from <a class="srcl" href="https://musicbrainz.org" target="_blank" rel="noopener">MusicBrainz</a>.</p>';
}

// Rows whose first card is exactly what was typed and well known (lots of votes on TMDB, lots of releases on
// MusicBrainz) come first, then other exact matches, then the default order.
function rankSections(sections, nq) {
  return Object.entries(sections).map(([kind, s]) => {
    const top = s.items[0];
    const exact = normQ(top.name) === nq;
    return { ...s, kind, best: exact && !!top.known, rank: [exact ? (top.known ? 2 : 1) : 0, -SECTION_ORDER.indexOf(kind)] };
  }).sort((a, b) => b.rank[0] - a.rank[0] || b.rank[1] - a.rank[1]);
}

// MusicBrainz gives no popularity for artists, and there is a band called almost anything ("Rumours", "Breaking
// Bad"). So the artist named exactly what was typed counts as well known only if their albums have, between them,
// a good number of releases (editions, reissues, countries). One more request, made last.
async function checkArtistKnown(s, nq) {
  const top = s && s.items[0];
  if (!top || normQ(top.name) !== nq || !top.id) return;
  const d = await mb('release-group', { query: `arid:${top.id} AND primarytype:album`, limit: 100 });
  const releases = (d['release-groups'] || []).reduce((n, r) => n + (r.count || 0), 0);
  top.known = releases >= 20;
}

// When the words name more than one kind of thing (Purple Rain: a film, an album and a song), the exact match of each
// kind side by side at the top, labelled, so you can go from one form to another. Only when there are at least two.
const KIND_TAG = { movie: 'Movie', tv: 'TV show', person: 'Person', artist: 'Artist', album: 'Album', song: 'Song' };
function bestMatchesHtml(ranked, q) {
  const exact = ranked.filter((s) => s.best);
  if (exact.length < 2) return '';
  const cards = exact.map((s) => s.items[0].html.replace('<div class="t">', `<div class="kindtag">${KIND_TAG[s.kind]}</div><div class="t">`));
  return `<div class="bestrow"><h3>“${esc(q)}” in every form</h3><div class="grid mgrid">${cards.join('')}</div></div>`;
}

// ---------- TMDB ----------
async function searchFilm(q) {
  const d = await tmdb('/search/multi', { query: q, include_adult: 'false' });
  const by = { movie: [], tv: [], person: [] };
  for (const r of d.results || []) if (by[r.media_type]) by[r.media_type].push(r);
  // TMDB puts the best match first in the mixed list; keep that order within each kind.
  return {
    movie: by.movie.length && {
      label: SECTION_LABEL.movie,
      items: by.movie.map((r) => ({ name: r.title, known: r.vote_count >= 500,
        html: card('#/g/movie/' + r.id, r.poster_path, r.title, 'Movie · ' + year(r.release_date)) })),
    },
    tv: by.tv.length && {
      label: SECTION_LABEL.tv,
      items: by.tv.map((r) => ({ name: r.name, known: r.vote_count >= 300,
        html: card('#/g/tv/' + r.id, r.poster_path, r.name, 'TV · ' + year(r.first_air_date)) })),
    },
    person: by.person.length && {
      label: SECTION_LABEL.person,
      items: by.person.map((r) => ({ name: r.name, known: !!r.profile_path && (r.known_for || []).length > 0,
        html: card('#/g/person/' + r.id, r.profile_path, r.name, r.known_for_department) })),
    },
  };
}

// ---------- MusicBrainz ----------
async function searchArtists(q) {
  const d = await mb('artist', { query: q, limit: 12 });
  const list = (d.artists || []).filter((a) => (a.score || 0) >= 80);
  return {
    label: SECTION_LABEL.artist, music: true,
    items: list.map((a) => {
      const sub = [a.type, a.country || (a.area && a.area.name), yearsOf(a['life-span']), a.disambiguation].filter(Boolean).join(' · ');
      return { name: a.name, id: a.id, known: false,   // decided by checkArtistKnown
        html: `<div class="card" onclick="location.hash='#/g/artist/${a.id}'"><div class="noimg mart" data-mbid="${a.id}">${esc(a.name)}</div><div class="t">${esc(a.name)}</div><div class="s">${esc(sub)}</div></div>` };
    }),
  };
}

// MusicBrainz ranks by how closely the title matches, so "Purple Rain" brings a dozen albums of that name in no
// useful order. The number of releases in the group (editions, reissues, countries) says which one is famous.
async function searchAlbums(q) {
  const d = await mb('release-group', { query: `releasegroup:${phrase(q)} AND primarytype:album`, limit: 50 });
  const list = (d['release-groups'] || []).filter((r) => (r.score || 0) >= 90)
    .sort((a, b) => (b.count || 0) - (a.count || 0)).slice(0, 12);
  return {
    label: SECTION_LABEL.album, music: true,
    items: list.map((r) => ({ name: r.title, known: (r.count || 0) >= 15,
      html: musicCard({ label: r.title, img: cover(r.id, 250), href: '#/album/' + r.id,
        sub: [creditName(r['artist-credit']), (r['first-release-date'] || '').slice(0, 4), ...(r['secondary-types'] || [])].filter(Boolean).join(' · ') }) })),
  };
}

// The same song is a separate recording on every live album and remaster, and covers share its title. Grouping by
// title and artist and counting the releases each appears on puts Fleetwood Mac's "Go Your Own Way" ahead of covers.
async function searchSongs(q, nq) {
  const sp = await spotifySongs(q);
  if (sp) return sp;
  const d = await mb('recording', { query: `recording:${phrase(q)} AND status:official`, limit: 100 });
  const groups = new Map();
  for (const r of d.recordings || []) {
    if ((r.score || 0) < 90) continue;
    const artist = creditName(r['artist-credit']);
    const key = normQ(r.title) + '|' + normQ(artist);
    const g = groups.get(key) || { title: r.title, artist, releases: 0, album: null };
    g.releases += (r.releases || []).length;
    const a = bestAlbumFor(r);
    if (a && (!g.album || a.rank < g.album.rank || (a.rank === g.album.rank && (a.date || '9999') < (g.album.date || '9999')))) g.album = a;
    groups.set(key, g);
  }
  let list = [...groups.values()].filter((g) => g.album);
  // If some titles are exactly what was typed, leave out "Bad Bad Bad" and friends.
  if (list.some((g) => normQ(g.title) === nq)) list = list.filter((g) => normQ(g.title) === nq);
  list = list.sort((a, b) => b.releases - a.releases).slice(0, 12);
  SEARCH.songs = list;
  return {
    label: SECTION_LABEL.song, music: true,
    items: list.map((g, i) => ({ name: g.title, known: g.releases >= 15,
      html: songCard(g, i, cover(g.album.rg, 250), [g.artist, g.album.title, g.album.date.slice(0, 4)].filter(Boolean).join(' · ')) })),
  };
}

// "Bad - 2012 Remaster" -> "Bad", "Song (feat. X)" -> "Song": the song, not the edition.
const plainSong = (s) => s.replace(/\s*[([](feat|ft|with)\.? [^)\]]*[)\]]/gi, '')
  .replace(/\s+-\s+.*\b(remaster(ed)?|version|mix|edit|mono|stereo|live|demo|take)\b.*$/i, '').trim() || s;

// Songs from Spotify, in its order (up to 20). null when Spotify is not connected (the caller falls back to MusicBrainz).
async function spotifySongs(q) {
  const st = await spotifyStatus();
  if (!st.connected) return null;
  const r = await fetch('/spotify/tracks?q=' + encodeURIComponent(q));
  if (!r.ok) return null;
  const list = (await r.json()).tracks || [];
  SEARCH.songs = list.map((t) => ({ title: plainSong(t.name), artist: t.artist, uri: t.uri, spotifyAlbum: t.album,
    album: { title: t.album.name, date: t.album.year, n: 0 } }));
  return {
    label: SECTION_LABEL.song, music: true,
    items: SEARCH.songs.map((g, i) => ({ name: g.title, known: list[i].popularity !== undefined ? list[i].popularity >= 50 : i === 0,
      html: songCard(g, i, g.spotifyAlbum.image, [g.artist, g.album.title, g.album.date].filter(Boolean).join(' · ')) })),
  };
}

function songCard(g, i, img, sub) {
  const fallback = `<div class="noimg mart">${esc(g.title)}</div>`;
  return `<div class="card song" onclick="openSearchSong(${i})" title="Open the album">
    <div class="songpic"><img loading="lazy" class="sq" src="${esc(img)}" alt="" onerror="this.outerHTML=this.dataset.f" data-f="${esc(fallback)}">
    <button class="songplay" onclick="event.stopPropagation();playSearchSong(${i})" title="Play on Spotify">▶</button></div>
    <div class="t">${esc(g.title)}</div><div class="s">${esc(sub)}</div></div>`;
}

// The original album a recording first came out on: an official album that is not a compilation or a live album,
// the earliest. Falls back to any album, then any release; rank says which (0 best), so the same song's other
// recordings can be compared.
function bestAlbumFor(r) {
  const rels = (r.releases || []).filter((x) => x['release-group']);
  const pick = (ok) => rels.filter(ok).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'))[0];
  const isAlbum = (x) => x['release-group']['primary-type'] === 'Album';
  const plain = (x) => !(x['release-group']['secondary-types'] || []).some((t) => t === 'Compilation' || t === 'Live');
  let rank = 0, x = pick((x) => isAlbum(x) && plain(x) && x.status === 'Official');
  if (!x) { rank = 1; x = pick(isAlbum); }
  if (!x) { rank = 2; x = pick(() => true); }
  if (!x) return null;
  const m = (x.media || [])[0] || {};
  return {
    rg: x['release-group'].id, title: x.title, date: x.date || '', rank,
    // Where the song sits on the whole album, for Spotify; only certain on the first disc.
    n: m.position === 1 && Number.isInteger(m['track-offset']) ? m['track-offset'] + 1 : 0,
  };
}

// Open the album the song is on, with the song marked in the tracklist (see showMusicList in music.js).
// A Spotify song is looked up on MusicBrainz by album title and artist, the best-known match first.
async function openSearchSong(i) {
  const g = SEARCH.songs[i];
  if (!g) return;
  if (!g.album.rg) {
    toast('Finding “' + g.album.title + '” on MusicBrainz…', 15000);
    try { g.album.rg = await findAlbumOnMb(g.album.title, g.artist.split(', ')[0]); }
    catch (e) { return toast('MusicBrainz: ' + e.message, 6000); }
    if (!g.album.rg) return toast('Could not find the album “' + g.album.title + '” on MusicBrainz. The ▶ button still plays the song.', 7000);
    toast('', 1);
  }
  MUSIC.highlight = g.title;
  location.hash = '#/album/' + g.album.rg;
}

// "Purple Rain (Deluxe Expanded Edition)" -> "Purple Rain"; then the album of that title by that artist with the most
// releases, so the original rather than a tribute of the same name.
async function findAlbumOnMb(title, artist) {
  const plain = title.replace(/\s*[([][^)\]]*[)\]]\s*$/, '').replace(/\s+-\s+.*$/, '').trim() || title;
  const d = await mb('release-group', { query: `releasegroup:${phrase(plain)} AND artist:${phrase(artist)}`, limit: 25 });
  const list = (d['release-groups'] || []).filter((r) => (r.score || 0) >= 80)
    .sort((a, b) => (b['primary-type'] === 'Album') - (a['primary-type'] === 'Album') || (b.count || 0) - (a.count || 0));
  return list[0] ? list[0].id : '';
}

// Play it straight from the search results, the same way a click in an album's tracklist does.
function playSearchSong(i) {
  const g = SEARCH.songs[i];
  if (!g) return;
  MUSIC.current = { music: true, type: 'album', title: g.album.title, artistName: g.artist, year: parseInt(g.album.date, 10) || 0,
    tracks: [{ title: g.title, n: g.album.n }], spotifyId: g.spotifyAlbum ? g.spotifyAlbum.id : '', trackUri: g.uri || '' };
  playOnSpotify(0);
}
