// TV show support: episode picker + play, and the list-view pages for shows, networks, years and genres.
// Relies on globals from index.html: tmdb(), card(), chip(), esc(), year(), view, pushTrail(), playOnKodi(), toast().

const TVSEASONS = {};   // "<prefix><showId>" -> [{ n: seasonNumber, count: episodeCount }]

// Season and episode drop-downs plus a Play button. `prefix` keeps the ids unique when the control appears
// in more than one place (g = graph bar, l = list page, d = details panel).
function tvPlayHtml(prefix, id, title, seasons) {
  const list = (seasons || []).filter((s) => s.episode_count > 0).map((s) => ({ n: s.season_number, count: s.episode_count }));
  TVSEASONS[prefix + id] = list;
  const first = list.find((s) => s.n >= 1) || list[0];   // start at season 1 rather than "Specials"
  if (!first) return `<span class="tvnone">No episodes listed yet.</span>`;
  const seasonOpts = list.map((s) => `<option value="${s.n}"${s.n === first.n ? ' selected' : ''}>${s.n === 0 ? 'Specials' : 'Season ' + s.n}</option>`).join('');
  const t = JSON.stringify(title).replace(/"/g, '&quot;');
  setTimeout(() => nameEpisodes(prefix, id, first.n), 0);   // the names arrive a moment later
  return `<span class="tvplay"><select id="${prefix}-s" aria-label="Season" onchange="tvSeasonChanged('${prefix}', ${id})">${seasonOpts}</select>
    <select id="${prefix}-e" aria-label="Episode" onchange="tvEpisodeChanged('${prefix}', ${id})">${episodeOpts(first.count)}</select>
    <button class="play" onclick="playTv('${prefix}', ${id}, ${t})">▶ Play on Kodi</button></span>`;
}
const episodeOpts = (n) => Array.from({ length: n }, (_, i) => `<option value="${i + 1}">Episode ${i + 1}</option>`).join('');

function tvSeasonChanged(prefix, id) {
  const s = document.getElementById(prefix + '-s'), e = document.getElementById(prefix + '-e');
  const season = (TVSEASONS[prefix + id] || []).find((x) => x.n === +s.value);
  if (season && e) e.innerHTML = episodeOpts(season.count);
  if (season) nameEpisodes(prefix, id, season.n);
  tvEpisodeChanged(prefix, id);
}

// Picking an episode in the drop-downs opens its synopsis in the Episodes list on the page, if there is one.
function tvEpisodeChanged(prefix, id) {
  const s = document.getElementById(prefix + '-s'), e = document.getElementById(prefix + '-e');
  if (s && e && document.getElementById('eplist')) showSeason(id, +s.value, +e.value);
}

// ---------- episodes: names and synopses from TMDB, one request per season, kept for the session ----------
const TVEP = { seasons: {}, state: {} };   // seasons: "<showId>/<n>" -> Promise<episodes>; state: showId -> { season, open }
function loadSeason(id, n) {
  const k = id + '/' + n;
  if (!TVEP.seasons[k]) {
    TVEP.seasons[k] = tmdb('/tv/' + id + '/season/' + n).then((d) => d.episodes || []);
    TVEP.seasons[k].catch(() => delete TVEP.seasons[k]);   // try again next time
  }
  return TVEP.seasons[k];
}
const epLabel = (ep) => 'E' + ep.episode_number + (ep.name && !/^Episode \d+$/i.test(ep.name) ? ' · ' + ep.name : '');

// Put the episode names into an episode drop-down ("E3 · The One with the Thumb"), keeping the choice.
async function nameEpisodes(prefix, id, n) {
  let eps;
  try { eps = await loadSeason(id, n); } catch (e) { return; }   // keep "Episode 3"
  const s = document.getElementById(prefix + '-s'), e = document.getElementById(prefix + '-e');
  if (!s || !e || +s.value !== n) return;   // gone, or another season chosen meanwhile
  for (const o of e.options) {
    const ep = eps.find((x) => x.episode_number === +o.value);
    if (ep) { o.textContent = epLabel(ep); o.title = ep.name || ''; }
  }
}

// The Episodes section, below a show's graph and on its list page: a season picker, then one row per episode.
// A row opens to show the synopsis (hidden until asked for: it can give the plot away) and a Play button.
function tvEpisodesHtml(id, title, seasons) {
  const list = (seasons || []).filter((s) => s.episode_count > 0);
  if (!list.length) return '';
  const st = TVEP.state[id] || (TVEP.state[id] = { season: (list.find((s) => s.season_number >= 1) || list[0]).season_number, open: 0 });
  TVEP.title = title;
  setTimeout(() => showSeason(id, st.season, st.open), 0);
  const tabs = list.map((s) => `<button class="eptab" data-n="${s.season_number}" onclick="showSeason(${id}, ${s.season_number})">${s.season_number === 0 ? 'Specials' : 'Season ' + s.season_number}</button>`).join('');
  return `<h3 id="episodes">Episodes <small class="trsum">click an episode for its synopsis</small></h3>
    <div class="eptabs">${tabs}</div><div id="eplist" class="tracks"><p class="msg">Loading episodes…</p></div>`;
}

async function showSeason(id, n, open = 0) {
  const st = TVEP.state[id] || (TVEP.state[id] = {});
  st.season = n; st.open = open;
  document.querySelectorAll('.eptab').forEach((b) => b.classList.toggle('on', +b.dataset.n === n));
  const box = document.getElementById('eplist');
  if (!box) return;
  let eps;
  try { eps = await loadSeason(id, n); }
  catch (e) { box.innerHTML = `<p class="msg">Could not load the episodes: ${esc(e.message)}</p>`; return; }
  if (st.season !== n || !document.getElementById('eplist')) return;   // another season was clicked meanwhile
  box.innerHTML = eps.length ? eps.map((ep) => {
    const meta = [ep.air_date ? new Date(ep.air_date + 'T12:00').toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '',
      ep.runtime ? ep.runtime + ' min' : '', ep.vote_average ? '★ ' + ep.vote_average.toFixed(1) : ''].filter(Boolean).join(' · ');
    return `<div class="ep${ep.episode_number === open ? ' open' : ''}" id="ep-${ep.episode_number}">
      <div class="trk" onclick="toggleEpisode(${id}, ${n}, ${ep.episode_number})"><span class="trn">${ep.episode_number}</span>
        <span class="trt">${esc(ep.name || 'Episode ' + ep.episode_number)}</span><span class="trl">${esc(meta)}</span></div>
      <div class="epbody">${ep.still_path ? `<img loading="lazy" src="${IMG}w300${ep.still_path}" alt="">` : ''}
        <div><p>${esc(ep.overview || 'No synopsis yet.')}</p>
        <button class="play" onclick="playEpisode(${id}, ${n}, ${ep.episode_number})">▶ Play on Kodi</button></div></div></div>`;
  }).join('') : '<p class="msg">No episodes listed for this season yet.</p>';
  if (open) { const el = document.getElementById('ep-' + open); if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
}

// Opening an episode also sets the season and episode drop-downs above, so their Play button matches.
function toggleEpisode(id, n, e) {
  const el = document.getElementById('ep-' + e);
  if (!el) return;
  const opening = !el.classList.contains('open');
  document.querySelectorAll('.ep.open').forEach((x) => x.classList.remove('open'));
  el.classList.toggle('open', opening);
  TVEP.state[id].open = opening ? e : 0;
  if (!opening) return;
  for (const prefix of ['g', 'l']) {
    const s = document.getElementById(prefix + '-s'), sel = document.getElementById(prefix + '-e');
    if (!s || !sel) continue;
    if (+s.value !== n) {
      s.value = n;
      const season = (TVSEASONS[prefix + id] || []).find((x) => x.n === n);
      if (season) sel.innerHTML = episodeOpts(season.count);
      nameEpisodes(prefix, id, n);
    }
    sel.value = e;
  }
}

function playEpisode(id, season, episode) {
  playOnKodi(id, `${TVEP.title || ''} ${season === 0 ? 'Special' : 'S' + season} E${episode}`.trim(), { type: 'tv', season, episode });
}

function playTv(prefix, id, title) {
  const s = document.getElementById(prefix + '-s'), e = document.getElementById(prefix + '-e');
  if (!s || !e) return;
  const season = +s.value, episode = +e.value;                 // read these first: closing the panel clears it
  if (typeof closeDetails === 'function') closeDetails();       // stops a trailer and keeps the toast visible
  playOnKodi(id, `${title} ${season === 0 ? 'Special' : 'S' + season} E${episode}`, { type: 'tv', season, episode });
}

const tvSpan = (t) => {
  const y = year(t.first_air_date), y2 = year(t.last_air_date);
  return !y ? '' : t.in_production ? y + '–' : y2 && y2 !== y ? y + '–' + y2 : y;
};
const tvCard = (r) => card('#/g/tv/' + r.id, r.poster_path, r.name, year(r.first_air_date) + (r.vote_average ? ' · ★' + r.vote_average.toFixed(1) : ''));

async function showTv(id) {
  const t = await tmdb('/tv/' + id, { append_to_response: 'aggregate_credits,recommendations' });
  const cast = ((t.aggregate_credits && t.aggregate_credits.cast) || []).slice(0, 14);
  pushTrail('tv' + id, t.name);
  const y = year(t.first_air_date);
  view.innerHTML = `
    <div class="hero">
      ${t.poster_path ? `<img src="${IMG}w342${t.poster_path}" alt="">` : ''}
      <div>
        <h2>${esc(t.name)}</h2>
        <div class="meta">${y ? chip('#/tvyear/' + y, tvSpan(t), 'year') + ' · ' : ''}${esc([t.number_of_seasons ? t.number_of_seasons + ' season' + (t.number_of_seasons > 1 ? 's' : '') : '', t.number_of_episodes ? t.number_of_episodes + ' episodes' : '', t.vote_average ? '★ ' + t.vote_average.toFixed(1) + ' (' + (t.vote_count || 0) + ' votes)' : ''].filter(Boolean).join(' · '))}</div>
        <div class="overview">${esc(t.overview)}</div>
        <div class="row"><span class="lbl">Creator</span>${(t.created_by || []).map((d) => chip('#/person/' + d.id, d.name)).join('') || '—'}</div>
        <div class="row"><span class="lbl">Cast</span>${cast.map((c) => chip('#/person/' + c.id, c.name)).join('') || '—'}</div>
        <div class="row"><span class="lbl">Network</span>${(t.networks || []).map((n) => chip('#/network/' + n.id, n.name)).join('') || '—'}</div>
        <div class="row"><span class="lbl">Genres</span>${(t.genres || []).map((g) => chip('#/tvgenre/' + g.id + '/' + encodeURIComponent(g.name), g.name)).join('')}</div>
        <div class="tvrow">${tvPlayHtml('l', t.id, t.name, t.seasons)}<button class="alt" onclick="openDetails(${t.id}, 'tv')">ℹ Details &amp; trailer</button></div>
      </div>
    </div>
    ${tvEpisodesHtml(t.id, t.name, t.seasons)}
    <h3>More like this</h3>
    <div class="grid">${((t.recommendations && t.recommendations.results) || []).slice(0, 12).map(tvCard).join('')}</div>`;
}

async function showTvList(key, label, heading, params, extraHead = '') {
  pushTrail(key, label);
  view.innerHTML = '<p class="msg">Loading…</p>';
  const d = await tmdb('/discover/tv', { include_adult: 'false', ...params });
  view.innerHTML = `${extraHead}<h3>${esc(heading)}</h3><div class="grid">${d.results.map(tvCard).join('')}</div>`;
}

async function showNetwork(id) {
  const n = await tmdb('/network/' + id);
  await showTvList('network' + id, n.name, `Top-rated TV shows from ${n.name}`,
    { with_networks: id, sort_by: 'vote_average.desc', 'vote_count.gte': 300 },
    `<div class="hero"><div><h2>${esc(n.name)}</h2><div class="meta">${esc([n.origin_country, n.headquarters].filter(Boolean).join(' · '))}</div></div></div>`);
}
const showTvYear = (y) => showTvList('tvyear' + y, y + ' (TV)', `Highest-rated TV shows that first aired in ${y} (min. 200 votes)`,
  { first_air_date_year: y, sort_by: 'vote_average.desc', 'vote_count.gte': 200 },
  `<div class="hero"><div><h2>${esc(y)}</h2><div class="meta">TV shows</div></div></div>`);
const showTvGenre = (id, name) => showTvList('tvgenre' + id, name + ' (TV)', `Highest-rated ${name} TV shows (min. 500 votes)`,
  { with_genres: id, sort_by: 'vote_average.desc', 'vote_count.gte': 500 });
