// Music for Kodi Explorer (prototype), server side. No dependencies.
// - GET /mb/<entity>[/<mbid>]?...  MusicBrainz web service, one request at a time at most once every 1.1 s
//   (their rule is one per second), retried on 503, and cached on disk in cache/musicbrainz/.
// - Spotify, signed in with "Authorization Code with PKCE" (no client secret needed). The tokens are kept on this
//   computer in spotify-token.json and never sent to the browser.
// - GET /cover/<album id>/<250|500>  album cover, downloaded once from the Cover Art Archive and kept in cache/covers/.
//   When the server starts it fetches, in the background, the covers of every album the Music home page can show.
//     GET  /spotify/status            -> { configured, connected }
//     GET  /spotify/login?return=...  -> sends you to Spotify to approve the app
//     GET  /spotify/callback          -> Spotify sends you back here (must match the Redirect URI in the Spotify app)
//     GET  /spotify/artist?id=...     -> { image } artist photo for the centre of the graph
//     POST /spotify/play {kind:'album'|'artist', spotifyId?, title, artist, year?, credits?} -> plays it in the Spotify app
//          (credits: the album's credited artists as [[credited name, full name], ...], for classical albums)
//          kind:'track' also needs {track, trackNumber}: plays the album starting from that song
//     GET  /spotify/tracks?q=...      -> { tracks } up to 20 songs matching the words, in Spotify's order (for the search page)
//          (POST /spotify/play kind:'track' with spotifyId = the album and trackUri plays exactly that song)
//     GET  /spotify/now               -> what is playing now (for the now-playing bar), or { connected:false }
//     POST /spotify/control {action:'play'|'pause'|'next'|'previous'|'seek'|'volume', value?}
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

module.exports = function music(cfg, root, port) {
  // ---------------- MusicBrainz ----------------
  // MusicBrainz asks every application to say who it is, with a way to contact the maintainer.
  const MB_UA = cfg.musicbrainzUserAgent || 'KodiExplorer/0.1 ( https://github.com/bobrauck-ops/kodi-explorer )';
  const MB_GAP_MS = 1100;
  const CACHE = path.join(root, 'cache', 'musicbrainz');
  const DAY = 24 * 3600 * 1000;
  let mbQueue = Promise.resolve(), mbLast = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function mbFetch(url) {
    // Chain every request so that, however many arrive together, they leave one at a time.
    const run = mbQueue.then(async () => {
      for (let attempt = 0; ; attempt++) {
        const wait = mbLast + MB_GAP_MS - Date.now();
        if (wait > 0) await sleep(wait);
        mbLast = Date.now();
        const r = await fetch(url, { headers: { 'User-Agent': MB_UA, Accept: 'application/json' } });
        // 503 = "try again shortly". It is usually MusicBrainz shedding load for everyone (X-RateLimit-Zone: global or
        // search), not a complaint about us, so wait as long as it asks (Retry-After), a little longer each time.
        if (r.status === 503 && attempt < 6) {
          const after = (parseInt(r.headers.get('retry-after'), 10) || 1) * 1000;
          console.log(`[musicbrainz] busy (${r.headers.get('x-ratelimit-zone') || '503'}), retrying in ${(after + attempt * 700) / 1000}s`);
          await r.arrayBuffer().catch(() => {});
          await sleep(after + attempt * 700);
          continue;
        }
        return { status: r.status, body: await r.text() };
      }
    });
    mbQueue = run.catch(() => {});
    return run;
  }

  const MB_ENTITIES = /^\/mb\/(artist|release-group|release|recording)(\/[0-9a-f-]{36})?$/;
  async function proxyMb(req, res, url) {
    const m = url.pathname.match(MB_ENTITIES);
    if (!m) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"error":"not a MusicBrainz path this app uses"}'); }
    const target = new URL('https://musicbrainz.org/ws/2/' + m[1] + (m[2] || ''));
    url.searchParams.forEach((v, k) => target.searchParams.set(k, v));
    target.searchParams.set('fmt', 'json');
    const key = crypto.createHash('sha1').update(target.href).digest('hex');
    const file = path.join(CACHE, key + '.json');
    // Searches change as people edit; look-ups of one artist or album hardly ever do.
    const maxAge = target.searchParams.has('query') ? DAY : 30 * DAY;
    try {
      const st = fs.statSync(file);
      if (Date.now() - st.mtimeMs < maxAge) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'X-Cache': 'hit' });
        return fs.createReadStream(file).pipe(res);
      }
    } catch (e) { /* not cached yet */ }
    try {
      const { status, body } = await mbFetch(target.href);
      if (status === 200) { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(file, body); }
      res.writeHead(status === 200 ? 200 : status, { 'Content-Type': 'application/json', 'X-Cache': 'miss' });
      res.end(status === 200 ? body : JSON.stringify({ error: status === 503 ? 'MusicBrainz is busy right now. Please try again in a minute.' : 'MusicBrainz answered HTTP ' + status }));
    } catch (e) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'MusicBrainz request failed: ' + e.message }));
    }
  }

  // ---------------- Wikidata: band members MusicBrainz is missing ----------------
  // Wikidata (CC0, no key needed) records band membership ("has part" / "member of") and links each person to their
  // MusicBrainz ID, so its people can be added to an artist's page as ordinary MusicBrainz artists.
  // A few quick look-ups per artist, kept 30 days. If Wikidata is unreachable the answer is simply empty.
  const WD_CACHE = path.join(root, 'cache', 'wikidata');
  const WD_API = 'https://www.wikidata.org/w/api.php?format=json&';
  async function wdGet(params) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(WD_API + new URLSearchParams(params), { headers: { 'User-Agent': MB_UA }, signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  // Items whose statement `prop` equals `value`, e.g. everyone "member of" (P463) a band.
  const wdHaving = async (prop, value) =>
    ((await wdGet({ action: 'query', list: 'search', srsearch: `haswbstatement:${prop}=${value}`, srlimit: 100 })).query.search || []).map((x) => x.title);
  async function wdEntities(ids) {
    const out = {};
    for (let i = 0; i < ids.length; i += 50) {
      const j = await wdGet({ action: 'wbgetentities', ids: ids.slice(i, i + 50).join('|'), props: 'claims|labels', languages: 'en|mul' });
      Object.assign(out, j.entities || {});
    }
    return out;
  }
  const wdName = (e) => ((e.labels || {}).en || (e.labels || {}).mul || {}).value || '';
  const wdTarget = (st) => (((st.mainsnak || {}).datavalue || {}).value || {}).id;
  const wdYear = (st, prop) => {
    const v = (((((st.qualifiers || {})[prop] || [])[0] || {}).datavalue) || {}).value;
    const m = v && v.time && v.time.match(/^\+(\d{4})/);
    return m ? m[1] : '';
  };
  // P527 "has part" (band → member) and P463 "member of" (member → band). Either side may be the only one filled in.
  async function wikidataMembers(mbid) {
    const file = path.join(WD_CACHE, mbid + '.json');
    try { if (Date.now() - fs.statSync(file).mtimeMs < 30 * DAY) return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* not cached */ }
    try {
      const [q] = await wdHaving('P434', mbid);
      const out = { members: [], memberOf: [] };
      if (q) {
        const self = (await wdEntities([q]))[q] || {};
        const claims = self.claims || {};
        const [partOfMe, iContain] = await Promise.all([wdHaving('P463', q), wdHaving('P527', q)]);
        const ids = new Set([...partOfMe, ...iContain]);
        for (const p of ['P527', 'P463']) for (const st of claims[p] || []) if (wdTarget(st)) ids.add(wdTarget(st));
        ids.delete(q);
        const ents = await wdEntities([...ids]);
        const by = new Map();
        const note = (dir, id, st) => {
          const e = ents[id];
          if (!e || !e.claims) return;
          const mbids = (e.claims.P434 || []).map((x) => (x.mainsnak.datavalue || {}).value).filter(Boolean);
          const name = wdName(e);
          if (!mbids.length || !name) return;                       // not a musician MusicBrainz knows, or no name
          const k = dir + id, rec = by.get(k) || { name, mbids, wikidata: id, spells: [] };
          const spell = [wdYear(st, 'P580'), wdYear(st, 'P582')];
          if ((spell[0] || spell[1]) && !rec.spells.some((x) => x[0] === spell[0] && x[1] === spell[1])) rec.spells.push(spell);
          by.set(k, rec);
          rec.dir = dir;
        };
        for (const st of claims.P527 || []) note('members', wdTarget(st), st);
        for (const st of claims.P463 || []) note('memberOf', wdTarget(st), st);
        for (const id of ids) {
          const c = (ents[id] && ents[id].claims) || {};
          for (const st of c.P463 || []) if (wdTarget(st) === q) note('members', id, st);
          for (const st of c.P527 || []) if (wdTarget(st) === q) note('memberOf', id, st);
        }
        for (const r of by.values()) {
          r.spells.sort((a, b) => (a[0] || a[1]).localeCompare(b[0] || b[1]));
          out[r.dir].push({ name: r.name, mbids: r.mbids, wikidata: r.wikidata, spells: r.spells });
        }
      }
      fs.mkdirSync(WD_CACHE, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(out));
      return out;
    } catch (e) {
      console.log('[wikidata] ' + mbid + ': ' + e.message);
      return { members: [], memberOf: [], unavailable: true };
    }
  }

  // ---------------- album covers ----------------
  // The Cover Art Archive answers by redirecting to the Internet Archive, which can take several seconds per image.
  // Each cover is fetched once and then served from disk. A missing cover is remembered for a week (a ".none" file).
  const COVERS = path.join(root, 'cache', 'covers');
  const coverFile = (id, size) => path.join(COVERS, id + '-' + size + '.jpg');
  const inflight = new Map();
  function getCover(id, size) {
    const f = coverFile(id, size), none = f + '.none';
    if (fs.existsSync(f)) return Promise.resolve(f);
    try { if (Date.now() - fs.statSync(none).mtimeMs < 7 * DAY) return Promise.resolve(null); } catch (e) { /* not marked missing */ }
    const key = id + size;
    if (inflight.has(key)) return inflight.get(key);
    const job = (async () => {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 30000);
      try {
        const r = await fetch(`https://coverartarchive.org/release-group/${id}/front-${size}`, { headers: { 'User-Agent': MB_UA }, signal: ctl.signal });
        fs.mkdirSync(COVERS, { recursive: true });
        if (r.status === 404) { fs.writeFileSync(none, ''); return null; }
        if (!r.ok) return null;                          // a temporary problem: try again next time
        const buf = Buffer.from(await r.arrayBuffer());
        fs.writeFileSync(f + '.tmp', buf); fs.renameSync(f + '.tmp', f);   // never leave half a file behind
        return f;
      } catch (e) { return null; }
      finally { clearTimeout(t); inflight.delete(key); }
    })();
    inflight.set(key, job);
    return job;
  }
  async function cover(req, res, m) {
    const f = await getCover(m[1], m[2]);
    if (!f) { res.writeHead(404, { 'Cache-Control': 'max-age=3600' }); return res.end(); }
    // A cover never changes, so the browser may keep it for a year.
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable' });
    fs.createReadStream(f).pipe(res);
  }
  // Fetch every home-page cover ahead of time, four at a time, starting a few seconds after the server starts.
  setTimeout(async () => {
    let ids = [];
    try { ids = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'music-home.json'), 'utf8')).albums.map((a) => a.id); } catch (e) { return; }
    const todo = ids.filter((id) => !fs.existsSync(coverFile(id, 250)) && !fs.existsSync(coverFile(id, 250) + '.none'));
    if (!todo.length) return;
    console.log(`[covers] downloading ${todo.length} album covers in the background`);
    let done = 0;
    const worker = async () => { while (todo.length) { await getCover(todo.shift(), '250'); if (++done % 100 === 0) console.log(`[covers] ${done} done`); } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    console.log('[covers] all home-page covers are on disk');
  }, 5000);

  // ---------------- Spotify ----------------
  const CLIENT_ID = cfg.spotifyClientId && !/PASTE/.test(cfg.spotifyClientId) ? cfg.spotifyClientId : '';
  // Must be exactly the Redirect URI saved in the Spotify app (Spotify does not accept "localhost").
  const REDIRECT = `http://127.0.0.1:${port}/spotify/callback`;
  const SCOPES = 'user-read-playback-state user-modify-playback-state';
  const TOKEN_FILE = path.join(root, 'spotify-token.json');
  const pending = new Map();   // state -> { verifier, back, at }
  let token = null;
  try { token = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')); } catch (e) { token = null; }
  const saveToken = () => fs.writeFileSync(TOKEN_FILE, JSON.stringify(token), { mode: 0o600 });

  const json = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  // Only ever send the browser back to this app, whichever of its two addresses it was opened on.
  const okOrigin = (h) => h === `localhost:${port}` || h === `127.0.0.1:${port}`;

  function login(req, res, url) {
    if (!CLIENT_ID) { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('Add spotifyClientId to config.json first.'); }
    const verifier = b64url(crypto.randomBytes(48));
    const state = b64url(crypto.randomBytes(16));
    const host = okOrigin(req.headers.host) ? req.headers.host : `127.0.0.1:${port}`;
    const ret = (url.searchParams.get('return') || '').startsWith('#/') ? url.searchParams.get('return') : '#/music';
    pending.set(state, { verifier, back: `http://${host}/${ret}`, at: Date.now() });
    for (const [k, v] of pending) if (Date.now() - v.at > 15 * 60 * 1000) pending.delete(k);
    const a = new URL('https://accounts.spotify.com/authorize');
    Object.entries({
      client_id: CLIENT_ID, response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES, state,
      code_challenge_method: 'S256', code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()),
    }).forEach(([k, v]) => a.searchParams.set(k, v));
    res.writeHead(302, { Location: a.href }); res.end();
  }

  async function tokenRequest(params) {
    const r = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, ...params }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('Spotify sign-in failed: ' + (j.error_description || j.error || 'HTTP ' + r.status));
    token = {
      access_token: j.access_token,
      refresh_token: j.refresh_token || (token && token.refresh_token),
      expires_at: Date.now() + (j.expires_in || 3600) * 1000,
    };
    saveToken();
  }

  async function callback(req, res, url) {
    const p = pending.get(url.searchParams.get('state') || '');
    const page = (msg) => { res.writeHead(400, { 'Content-Type': 'text/html' }); res.end(`<p style="font:16px system-ui">${msg} <a href="/#/music">Back to Kodi Explorer</a></p>`); };
    if (!p) return page('This Spotify sign-in link has expired. Please try again.');
    pending.delete(url.searchParams.get('state'));
    if (url.searchParams.get('error')) return page('Spotify sign-in was cancelled (' + String(url.searchParams.get('error')).replace(/[^\w ]/g, '') + ').');
    try { await tokenRequest({ grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: REDIRECT, code_verifier: p.verifier }); }
    catch (e) { return page(e.message.replace(/[<>&]/g, '')); }
    console.log('[spotify] connected');
    res.writeHead(302, { Location: p.back }); res.end();
  }

  async function accessToken() {
    if (!token || !token.refresh_token) return null;
    if (Date.now() > token.expires_at - 60 * 1000) {
      try { await tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refresh_token }); }
      catch (e) { console.log('[spotify] refresh failed:', e.message); token = null; try { fs.unlinkSync(TOKEN_FILE); } catch (x) { /* gone */ } return null; }
    }
    return token.access_token;
  }

  async function api(method, p, body) {
    const t = await accessToken();
    if (!t) { const e = new Error('Not connected to Spotify'); e.code = 'NOAUTH'; throw e; }
    const r = await fetch('https://api.spotify.com/v1' + p, {
      method, headers: { Authorization: 'Bearer ' + t, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 204) return null;
    const j = await r.json().catch(() => null);
    if (!r.ok) {
      const e = new Error((j && j.error && j.error.message) || 'Spotify answered HTTP ' + r.status);
      e.status = r.status; e.reason = j && j.error && j.error.reason; throw e;
    }
    return j;
  }

  // ---- finding the album or artist on Spotify ----
  // "OK Computer (Remastered)" / "OK Computer - Deluxe Edition" -> "ok computer"
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\s*[([].*?(remaster|deluxe|edition|version|anniversary|expanded|mono|stereo|bonus).*?[)\]]/g, '')
    .replace(/\s+-\s+.*(remaster|deluxe|edition|version|anniversary|expanded).*$/, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

  const albumMatches = new Map();   // "title|artist|year" -> match, for this run of the server
  async function findAlbum(title, artist, year, credits) {
    const key = [title, artist, year, JSON.stringify(credits)].join('|');
    if (!albumMatches.has(key)) albumMatches.set(key, await searchAlbum(title, artist, year, credits));
    return albumMatches.get(key);
  }
  // credits: the album's credited artists, each as [credited name, full name] (Bach -> Johann Sebastian Bach), when
  // known. A classical album credits the composer and the performer ("Bach; Glenn Gould"), and Spotify lists them
  // separately, so the whole credit never matches; every credited artist being on Spotify's album does. Every one,
  // not any one: the composer is on every recording, and Bach alone would accept any pianist's Goldberg Variations.
  async function searchAlbum(title, artist, year, credits = []) {
    const names = [artist].concat(credits.flat());   // who we know is credited, for a classical "Composer:" prefix
    const tries = [`album:${title} artist:${artist}`, `${title} ${artist}`];
    let best = null;   // the best over both searches; stop early once sure
    for (const q of tries) {
      const d = await api('GET', '/search?type=album&limit=10&q=' + encodeURIComponent(q));
      for (const a of (d && d.albums && d.albums.items) || []) {
        if (!a) continue;
        const sameTitle = norm(a.name) === norm(title) || classicalCore(a.name, names) === classicalCore(title, names)
          || sameWords(a.name, title);
        // "Parade - Music from the Motion Picture Under the Cherry Moon" is the album MusicBrainz calls "Parade".
        const subTitle = !sameTitle && titleWithSubtitle(a.name, title);
        // "Peter Gabriel 1: Car" for MusicBrainz's "Peter Gabriel": probably it, but played with a warning.
        const nearTitle = !sameTitle && !subTitle && wordsAdded(a.name, title);
        // Never another album, even by the same artist: "Lick My Decals Off, Baby" is not "Trout Mask Replica".
        if (!sameTitle && !subTitle && !nearTitle) continue;
        const exactArtist = (a.artists || []).some((x) => norm(x.name) === norm(artist));
        const sameArtist = exactArtist || (a.artists || []).some((x) => artistOverlap(x.name, artist)) || allCredited(a.artists || [], credits);
        // Never an album by somebody else: Spandau Ballet's "Parade" is not Prince's. Compilations credited to
        // "Various Artists" (soundtracks) are the exception, matched by title alone.
        if (!sameArtist && !(variousArtists(artist) && sameTitle)) continue;
        const y = parseInt(a.release_date, 10), dy = year && y ? Math.abs(y - year) : 0;
        const score = (sameTitle ? 100 : subTitle ? 80 : 40) + (exactArtist ? 50 : sameArtist ? 40 : 0) + (a.album_type === 'album' ? 10 : 0) - Math.min(dy, 30);
        if (!best || score > best.score) best = { score, a, sure: (sameTitle || subTitle) && sameArtist };
      }
      if (best && best.sure) break;
    }
    return best && { uri: best.a.uri, name: best.a.name, artist: (best.a.artists || []).map((x) => x.name).join(', '), year: (best.a.release_date || '').slice(0, 4), sure: best.sure };
  }

  // "Prince" and "Prince and The Revolution", "Prince & The Revolution": the same act, credited differently.
  // The longer name must be the shorter one plus "and ..." or "with ...", ignoring a leading "The". Merely containing
  // the name is not enough: "The Glenn Gould School" is not Glenn Gould, and "Prince Buster" is not Prince.
  function artistOverlap(a, b) {
    const strip = (s) => norm(s).replace(/^the /, '');
    let x = strip(a), y = strip(b);
    if (!x || !y) return false;
    if (x === y) return true;
    if (x.length > y.length) [x, y] = [y, x];
    return y.startsWith(x + ' ') && /^(and|with|feat|featuring|ft) /.test(y.slice(x.length + 1));
  }
  const variousArtists = (a) => norm(a) === 'various artists';
  // Word for word the same, allowing common abbreviations: "Exile on Main St." and "Exile On Main Street".
  const ALIASES = [['st', 'street', 'saint'], ['vol', 'volume'], ['pt', 'part'], ['no', 'number'], ['mt', 'mount'], ['dr', 'doctor'], ['mr', 'mister']];
  function sameWords(a, b) {
    const x = norm(a).split(' '), y = norm(b).split(' ');
    return x.length === y.length && x.every((w, i) => w === y[i] || ALIASES.some((g) => g.includes(w) && g.includes(y[i])));
  }
  // Spotify's title is ours with words added ("peter gabriel" in "peter gabriel 1 car"), but not a live one. Never the
  // other way round: Spotify's "Greatest Hits" is not "Simon & Garfunkel's Greatest Hits".
  function wordsAdded(spotifyTitle, ours) {
    const sp = norm(spotifyTitle), o = norm(ours);
    return !!o && sp !== o && (' ' + sp + ' ').includes(' ' + o + ' ') && !/\blive\b/.test(sp.replace(o, ''));
  }
  // Two or more credited artists, each of them (under either of its names) among Spotify's artists for the album.
  // A composer is often credited by surname alone, and the full names differ by language (MusicBrainz "Fryderyk
  // Chopin", Spotify "Frédéric Chopin"), so a one-word credit may match a Spotify artist's last name.
  const sameSurname = (full, one) => { const o = norm(one); return !o.includes(' ') && norm(full).split(' ').pop() === o; };
  const allCredited = (spotifyArtists, credits) => credits.length > 1 && credits.every((alts) =>
    spotifyArtists.some((x) => alts.some((n) => norm(n) === norm(x.name) || artistOverlap(x.name, n) || sameSurname(x.name, n))));
  // A classical title without what Spotify adds: "Bach: The Goldberg Variations, BWV 988" -> "goldberg variations".
  // The "Composer:" in front goes only when MusicBrainz credits that composer on the album (names), so a
  // title like "Ambient 1: Music for Airports" is left alone. A catalogue number goes only after a comma, the key anywhere.
  function classicalCore(title, names) {
    let s = String(title || '');
    const m = s.match(/^([^:]{1,40}):\s+(.+)$/);
    if (m) {
      const pre = norm(m[1]), last = pre.split(' ').pop();
      if (names.some((n) => { const x = norm(n); return x && (x === pre || x.split(' ').pop() === last); })) s = m[2];
    }
    s = s.replace(/,\s*(bwv|hwv|kv?|op|opus|d|hob|rv|wwv|sz|woo)\.?\s*[0-9]+[a-z]?(?![0-9a-z])/gi, '');
    // The key goes too: "Symphony No. 9 in D Minor" is MusicBrainz's "Symphony no. 9".
    return norm(s).replace(/^the /, '').replace(/ in [a-g]( flat| sharp)? (major|minor)\b/, '').replace(/\s+/g, ' ').trim();
  }
  // Spotify's title is ours plus a subtitle after " - ", ": " or in brackets. Not a live one, though:
  // "Music for Airports: Live" is another recording (by Bang On A Can), not Brian Eno's album.
  function titleWithSubtitle(spotifyTitle, ours) {
    const sp = String(spotifyTitle || '').toLowerCase(), o = String(ours || '').toLowerCase().trim();
    const rest = sp.slice(o.length);
    return !!o && sp.startsWith(o) && /^\s*(-|:|\(|\[)/.test(rest) && !/\blive\b/.test(rest);
  }

  // A song's title on Spotify often has extras: "Dreams - 2004 Remaster", "Song (feat. X)". Compare without them.
  const normTrack = (s) => norm(String(s || '')
    .replace(/\s*[([](feat|ft|with)\.? .*?[)\]]/gi, '')
    .replace(/\s+-\s+.*(remaster|version|mix|edit|mono|stereo|live|demo|take).*$/i, ''));

  // Which song on Spotify's edition of the album is this one? By title first; by position only if the title is not found.
  async function findTrack(albumUri, title, number, albumSure) {
    const id = albumUri.split(':').pop();
    let items = [], next = '/albums/' + id + '/tracks?limit=50';
    while (next && items.length < 300) {
      const d = await api('GET', next);
      items = items.concat((d && d.items) || []);
      next = d && d.next ? d.next.replace('https://api.spotify.com/v1', '') : '';
    }
    const want = normTrack(title);
    let t = items.find((x) => normTrack(x.name) === want), sure = true;
    if (!t) { t = items.find((x) => normTrack(x.name).startsWith(want) || want.startsWith(normTrack(x.name))); sure = false; }
    // By position only on an album we are sure of; on a doubtful one it plays some other band's song 5.
    if (!t && number && albumSure) { t = items[number - 1]; sure = false; }
    return t ? { uri: t.uri, name: t.name, sure } : null;
  }

  async function findArtist(name) {
    const d = await api('GET', '/search?type=artist&limit=10&q=' + encodeURIComponent(name));
    const items = ((d && d.artists && d.artists.items) || []).filter(Boolean);
    const exact = items.filter((a) => norm(a.name) === norm(name));
    const a = exact[0] || items[0];
    return a ? { uri: a.uri, name: a.name, sure: exact.length === 1 } : null;
  }

  // ---- choosing where to play ----
  async function pickDevice() {
    const list = async () => ((await api('GET', '/me/player/devices')) || {}).devices || [];
    let ds = await list();
    if (!ds.length && process.platform === 'darwin') {
      // Nothing to play on: open the Spotify app on this Mac and wait for it to show up.
      await new Promise((res) => execFile('open', ['-g', '-b', 'com.spotify.client'], () => res()));
      for (let i = 0; i < 15 && !ds.length; i++) { await sleep(1000); ds = await list(); }
    }
    if (!ds.length) return null;
    return ds.find((d) => d.is_active) || ds.find((d) => d.type === 'Computer') || ds[0];
  }

  // [[credited name, full name], ...] from the page: at most 8, plain strings only.
  const cleanCredits = (c) => (Array.isArray(c) ? c : []).slice(0, 8)
    .map((alts) => (Array.isArray(alts) ? alts : []).filter((n) => typeof n === 'string' && n.trim()).slice(0, 2).map((n) => n.slice(0, 200)))
    .filter((alts) => alts.length);

  async function play(req, res) {
    let body = '';
    for await (const c of req) body += c;
    let p;
    try { p = JSON.parse(body || '{}'); } catch (e) { return json(res, 400, { error: 'Bad request' }); }
    if (!['album', 'artist', 'track'].includes(p.kind)) return json(res, 400, { error: 'kind must be album, artist or track' });
    const sid = /^[A-Za-z0-9]{22}$/.test(p.spotifyId || '') ? p.spotifyId : '';
    const kind = p.kind === 'artist' ? 'artist' : 'album';   // a song is played from within its album
    try {
      let match;
      if (sid) match = { uri: `spotify:${kind}:${sid}`, name: p.title || p.artist, sure: true, linked: true };
      else if (kind === 'album') match = await findAlbum(String(p.title || ''), String(p.artist || ''), parseInt(p.year, 10) || 0, cleanCredits(p.credits));
      else match = await findArtist(String(p.artist || p.title || ''));
      if (!match) return json(res, 404, { notFound: true, error: kind === 'album'
        ? `“${p.title}” is not on Spotify under that name, so nothing was played.` : `Could not find “${p.artist || p.title}” on Spotify.` });
      let track = null;
      // A song found by the search already knows its exact Spotify track.
      if (p.kind === 'track' && sid && /^spotify:track:[A-Za-z0-9]{22}$/.test(p.trackUri || '')) track = { uri: p.trackUri, name: String(p.track || ''), sure: true };
      else if (p.kind === 'track') {
        track = await findTrack(match.uri, String(p.track || ''), parseInt(p.trackNumber, 10) || 0, match.sure);
        if (!track) return json(res, 404, { error: `Could not find “${p.track}” on Spotify's copy of “${match.name}”.` });
      }
      const dev = await pickDevice();
      if (!dev) return json(res, 409, { error: 'No Spotify player found. Open the Spotify app (on this Mac or your phone) and try again.' });
      console.log('[spotify] play', match.uri, track ? 'from ' + track.uri : '', 'on', dev.name);
      // Starting a song inside its album means the rest of the album plays on after it.
      await api('PUT', '/me/player/play?device_id=' + encodeURIComponent(dev.id), { context_uri: match.uri, ...(track ? { offset: { uri: track.uri } } : {}) });
      json(res, 200, { ok: true, match, track, device: dev.name });
    } catch (e) {
      if (e.code === 'NOAUTH') return json(res, 401, { error: 'Not connected to Spotify', login: true });
      if (e.reason === 'PREMIUM_REQUIRED') return json(res, 403, { error: 'Spotify says this needs a Premium account.' });
      console.log('[spotify] ERROR:', e.message);
      json(res, 502, { error: 'Spotify: ' + e.message });
    }
  }

  // ---- songs for the search page ----
  // MusicBrainz has no idea which "Purple Rain" people mean; Spotify's search puts the famous recording first.
  // Remasters and the like of the same song come back several times; keep the first (best ranked) of each.
  const trackSearches = new Map();   // query -> { at, list }, for this run of the server
  async function searchTracks(req, res, url) {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 200);
    if (!q) return json(res, 400, { error: 'q is required' });
    const hit = trackSearches.get(q.toLowerCase());
    if (hit && Date.now() - hit.at < DAY) return json(res, 200, { tracks: hit.list });
    try {
      // Spotify gives at most 10 per request, so ask for the first two pages together. Later pages drift off topic.
      const pages = await Promise.all([0, 10].map((off) =>
        api('GET', '/search?type=track&limit=10&offset=' + off + '&q=' + encodeURIComponent(q))
          .catch((e) => { if (off === 0) throw e; return null; })));   // a failed second page just means fewer songs
      const seen = new Set(), list = [];
      for (const t of pages.flatMap((d) => (d && d.tracks && d.tracks.items) || [])) {
        if (!t || !t.album) continue;
        const key = normTrack(t.name) + '|' + norm((t.artists[0] || {}).name);
        if (seen.has(key)) continue;
        seen.add(key);
        const imgs = t.album.images || [];
        list.push({
          name: t.name, uri: t.uri, artist: (t.artists || []).map((a) => a.name).join(', '), popularity: t.popularity,
          album: { id: t.album.id, name: t.album.name, type: t.album.album_type, year: (t.album.release_date || '').slice(0, 4),
            image: ((imgs.find((i) => (i.width || 0) <= 320) || imgs[imgs.length - 1] || {}).url) || '' },
        });
        if (list.length >= 20) break;
      }
      trackSearches.set(q.toLowerCase(), { at: Date.now(), list });
      json(res, 200, { tracks: list });
    } catch (e) { json(res, e.code === 'NOAUTH' ? 401 : 502, { error: e.message }); }
  }

  // ---- the now-playing bar ----
  async function nowPlaying(req, res) {
    if (!(token && token.refresh_token)) return json(res, 200, { connected: false });
    try {
      const p = await api('GET', '/me/player');
      const it = p && p.item;
      if (!it) return json(res, 200, { connected: true, active: !!p, device: p && p.device ? p.device.name : '' });
      const imgs = (it.album && it.album.images) || [];
      json(res, 200, {
        connected: true, active: true, playing: !!p.is_playing,
        track: it.name, artist: (it.artists || it.show && [it.show] || []).map((a) => a.name).join(', '),
        album: it.album ? it.album.name : '', image: (imgs[imgs.length - 1] || imgs[0] || {}).url || '',
        progress: p.progress_ms || 0, duration: it.duration_ms || 0,
        device: p.device ? p.device.name : '', volume: p.device ? p.device.volume_percent : null,
        canVolume: p.device ? p.device.supports_volume !== false : false,
      });
    } catch (e) {
      if (e.code === 'NOAUTH') return json(res, 200, { connected: false });
      json(res, 502, { error: e.message });
    }
  }

  async function control(req, res) {
    let body = '';
    for await (const c of req) body += c;
    let p;
    try { p = JSON.parse(body || '{}'); } catch (e) { return json(res, 400, { error: 'Bad request' }); }
    const v = Math.round(Number(p.value));
    try {
      if (p.action === 'pause') await api('PUT', '/me/player/pause');
      else if (p.action === 'play') await api('PUT', '/me/player/play');        // carry on where it was paused
      else if (p.action === 'next') await api('POST', '/me/player/next');
      else if (p.action === 'previous') await api('POST', '/me/player/previous');
      else if (p.action === 'seek' && Number.isFinite(v) && v >= 0) await api('PUT', '/me/player/seek?position_ms=' + v);
      else if (p.action === 'volume' && Number.isFinite(v) && v >= 0 && v <= 100) await api('PUT', '/me/player/volume?volume_percent=' + v);
      else return json(res, 400, { error: 'Unknown action' });
      json(res, 200, { ok: true });
    } catch (e) {
      if (e.code === 'NOAUTH') return json(res, 401, { error: 'Not connected to Spotify', login: true });
      if (e.reason === 'NO_ACTIVE_DEVICE' || e.status === 404) return json(res, 409, { error: 'Nothing is playing on Spotify right now.' });
      json(res, 502, { error: 'Spotify: ' + e.message });
    }
  }

  const artistImages = new Map();
  async function spotifyArtistImage(id) {
    if (artistImages.has(id)) return artistImages.get(id);
    const a = await api('GET', '/artists/' + id);
    const imgs = (a && a.images) || [];
    // The images come largest first; take the smallest one that is still at least 300 px.
    const img = (imgs.filter((i) => (i.width || 0) >= 300).pop() || imgs[0] || {}).url || '';
    artistImages.set(id, img);
    return img;
  }
  async function artistImage(req, res, url) {
    const id = url.searchParams.get('id') || '';
    if (!/^[A-Za-z0-9]{22}$/.test(id)) return json(res, 400, { error: 'bad id' });
    try { json(res, 200, { image: await spotifyArtistImage(id) }); }
    catch (e) { json(res, e.code === 'NOAUTH' ? 401 : 502, { error: e.message }); }
  }

  // A photo for a MusicBrainz artist, for the search results. MusicBrainz search results carry no Spotify link, and
  // looking each artist up on MusicBrainz would take a second apiece, so the Spotify ID comes from Wikidata (P1902),
  // found by the artist's MusicBrainz ID. Matching by ID, never by name, so a result never shows someone else's photo.
  // Answers are kept 30 days in cache/artist-photos/ (7 days when there is no photo).
  const PHOTOS = path.join(root, 'cache', 'artist-photos');
  async function artistPhoto(res, mbid) {
    const file = path.join(PHOTOS, mbid + '.json');
    try {
      const st = fs.statSync(file), j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Date.now() - st.mtimeMs < (j.image ? 30 : 7) * DAY) return json(res, 200, j);
    } catch (e) { /* not cached */ }
    if (!(token && token.refresh_token)) return json(res, 200, { image: '' });   // Spotify not connected: don't remember
    try {
      const [q] = await wdHaving('P434', mbid);
      let spotify = '';
      if (q) {
        const e = (await wdGet({ action: 'wbgetentities', ids: q, props: 'claims' })).entities[q] || {};
        spotify = ((((e.claims || {}).P1902 || [])[0] || {}).mainsnak || {}).datavalue;
        spotify = spotify && /^[A-Za-z0-9]{22}$/.test(spotify.value) ? spotify.value : '';
      }
      const out = { image: spotify ? await spotifyArtistImage(spotify) : '', spotify };
      fs.mkdirSync(PHOTOS, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(out));
      json(res, 200, out);
    } catch (e) {
      console.log('[artist-photo] ' + mbid + ': ' + e.message);
      json(res, 200, { image: '' });
    }
  }

  // Returns true if it handled the request.
  return function handle(req, res, url) {
    const p = url.pathname;
    if (req.method === 'GET' && p.startsWith('/mb/')) { proxyMb(req, res, url); return true; }
    const cm = req.method === 'GET' && p.match(/^\/cover\/([0-9a-f-]{36})\/(250|500)$/);
    if (cm) { cover(req, res, cm); return true; }
    const wm = req.method === 'GET' && p.match(/^\/wikidata\/members\/([0-9a-f-]{36})$/);
    if (wm) {
      wikidataMembers(wm[1]).then((j) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); });
      return true;
    }
    const ap = req.method === 'GET' && p.match(/^\/artist-photo\/([0-9a-f-]{36})$/);
    if (ap) { artistPhoto(res, ap[1]); return true; }
    if (req.method === 'GET' && p === '/spotify/status') { json(res, 200, { configured: !!CLIENT_ID, connected: !!(token && token.refresh_token) }); return true; }
    if (req.method === 'GET' && p === '/spotify/login') { login(req, res, url); return true; }
    if (req.method === 'GET' && p === '/spotify/callback') { callback(req, res, url); return true; }
    if (req.method === 'GET' && p === '/spotify/artist') { artistImage(req, res, url); return true; }
    if (req.method === 'GET' && p === '/spotify/tracks') { searchTracks(req, res, url); return true; }
    if (req.method === 'POST' && p === '/spotify/play') { play(req, res); return true; }
    if (req.method === 'GET' && p === '/spotify/now') { nowPlaying(req, res); return true; }
    if (req.method === 'POST' && p === '/spotify/control') { control(req, res); return true; }
    return false;
  };
};
