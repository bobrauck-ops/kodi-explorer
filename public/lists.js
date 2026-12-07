// Lists & Awards: AFI's 100 Years...100 Movies and the Academy Awards (Picture, Director and the four acting awards).
// The lists are plain data (public/data/lists.json). Each film is matched to its TMDB entry here in the browser
// by title and year; matches are remembered in localStorage. Matches we are not sure about are flagged with ⚠.
// Relies on globals from index.html: tmdb(), card(), esc(), view, pushTrail(); and homeTabsHtml() from home.js.

const LISTS = { data: null, running: 0 };
// The person awards, in the order they appear on the Lists & Awards page (keys match public/data/lists.json).
const PERSON_LABELS = { director: 'Best Director', actor: 'Best Actor', actress: 'Best Actress', supportingactor: 'Best Supporting Actor', supportingactress: 'Best Supporting Actress' };
const MATCH_KEY = 'listMatches:v1';
let MATCHES = {};
try { MATCHES = JSON.parse(localStorage.getItem(MATCH_KEY) || '{}'); } catch (e) { MATCHES = {}; }
const saveMatches = () => { try { localStorage.setItem(MATCH_KEY, JSON.stringify(MATCHES)); } catch (e) { /* storage full or unavailable */ } };

async function loadLists() {
  if (!LISTS.data) {
    const r = await fetch('data/lists.json');
    if (!r.ok) throw new Error('Could not load data/lists.json (' + r.status + ')');
    LISTS.data = await r.json();
  }
  return LISTS.data;
}

// ---------- matching a list entry to a TMDB film ----------
const normTitle = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim();
const withoutArticle = (s) => s.replace(/^(the|a|an) /, '');
// A title can match in full, or by the part before a colon ("Dr. Strangelove: or How I Learned..." ~ "Dr. Strangelove").
const headOf = (t) => String(t).split(/[:(]|\s+or\b/)[0];
// ("Dr. Strangelove or: How I Learned…" -> "Dr. Strangelove")
const titleKeys = (t) => {
  const keys = new Set([normTitle(t), withoutArticle(normTitle(t))]);
  const head = headOf(t);
  if (normTitle(head).length >= 3) { keys.add(normTitle(head)); keys.add(withoutArticle(normTitle(head))); }
  return keys;
};

function pickMatch(entry, results) {
  const want = titleKeys(entry.title), wantFull = normTitle(entry.title);
  let best = null;
  for (const r of results) {
    const ry = parseInt((r.release_date || '').slice(0, 4), 10);
    if (!ry) continue;
    const diff = Math.abs(ry - entry.year);
    const names = [r.title, r.original_title].filter(Boolean);
    // Same title = identical, or one is just the other plus a subtitle ("Dr. Strangelove" / "Dr. Strangelove or: How I Learned...").
    const exactTitle = names.some((n) => want.has(normTitle(n)) || want.has(withoutArticle(normTitle(n)))
      || withoutArticle(normTitle(headOf(n))) === withoutArticle(wantFull));
    const looseTitle = exactTitle || names.some((n) => [...titleKeys(n)].some((k) => want.has(k)));
    if (!looseTitle || diff > 2) continue;
    // Prefer the closest year, then an exact title, then the more-voted film (older films have many remakes and namesakes).
    const score = (3 - diff) * 1000 + (exactTitle ? 500 : 0) + Math.min(r.vote_count || 0, 400) / 10;
    if (!best || score > best.score) best = { score, r, diff, exactTitle };
  }
  if (!best) return null;
  const { r, diff, exactTitle } = best;
  // "sure" = same title and within a year (award years often differ from release years by one); anything else is flagged.
  return { id: r.id, title: r.title, year: parseInt(r.release_date.slice(0, 4), 10), poster: r.poster_path || '', sure: exactTitle && diff <= 1 };
}

async function matchEntry(entry) {
  const key = entry.title + '|' + entry.year;
  if (MATCHES[key] !== undefined) return MATCHES[key];
  let found = null;
  try {
    const d = await tmdb('/search/movie', { query: entry.title, include_adult: 'false' });
    found = pickMatch(entry, d.results || []);
    if (!found) {   // a second try with the year helps when a famous title has many namesakes
      const d2 = await tmdb('/search/movie', { query: entry.title, year: entry.year, include_adult: 'false' });
      found = pickMatch(entry, d2.results || []);
    }
  } catch (e) { return undefined; }   // network trouble: do not remember a failure
  MATCHES[key] = found || false;
  return MATCHES[key];
}

// ---------- matching a nominee (person) to TMDB ----------
// Names are not unique, so we find the film first and look the person up in that film's credits.
// If that fails we fall back to a name search and flag the result.
const CREDITS = {};
// "J. K. Simmons" = "J.K. Simmons": spacing around initials does not count.
const sameName = (a, b) => normTitle(a).replace(/ /g, '') === normTitle(b).replace(/ /g, '');
const looseName = (a, b) => { const A = normTitle(a).split(' '), B = normTitle(b).split(' '); return A[A.length - 1] === B[B.length - 1] && A[0][0] === B[0][0]; };
// Only used inside one film's cast, where a false match is very unlikely: every part of the shorter name appears in
// the longer one, in any order ("Salma Hayek" / "Salma Hayek Pinault", "Harry Carey Sr." / "Harry Carey",
// "Yuh-jung Youn" / "Youn Yuh-jung").
const nameParts = (s) => normTitle(String(s).replace(/-/g, ' ')).split(' ').filter((w) => w && !/^(sr|jr|ii|iii)$/.test(w));
const subsetName = (a, b) => { const A = nameParts(a), B = nameParts(b); const [s, l] = A.length <= B.length ? [A, B] : [B, A]; return s.length >= 2 && s.every((w) => l.includes(w)); };

async function matchPerson(entry) {
  const key = 'p|' + entry.name + '|' + entry.film + '|' + entry.year;
  if (MATCHES[key] !== undefined) return MATCHES[key];
  let found = null;
  try {
    const fm = await matchEntry({ title: entry.film, year: entry.year });
    if (fm === undefined) return undefined;
    if (fm) {
      const cr = CREDITS[fm.id] || (CREDITS[fm.id] = await tmdb('/movie/' + fm.id + '/credits'));
      const pool = entry.role === 'director' ? (cr.crew || []).filter((c) => c.job === 'Director') : (cr.cast || []);
      let p = pool.find((c) => sameName(c.name, entry.name)), sure = true;
      if (!p) { p = pool.find((c) => looseName(c.name, entry.name) || subsetName(c.name, entry.name)); sure = false; }
      if (p) found = { id: p.id, name: p.name, poster: p.profile_path || '', sure };
    }
    if (!found) {
      const d = await tmdb('/search/person', { query: entry.name, include_adult: 'false' });
      const rs = d.results || [];
      const p = rs.find((c) => sameName(c.name, entry.name)) || rs.find((c) => looseName(c.name, entry.name));
      if (p) found = { id: p.id, name: p.name, poster: p.profile_path || '', sure: false };
    }
  } catch (e) { return undefined; }
  MATCHES[key] = found || false;
  return MATCHES[key];
}
const matchAny = (e) => (e.kind === 'person' ? matchPerson(e) : matchEntry(e));

// ---------- rendering ----------
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : (n % 10 < 4 ? n % 10 : 0)]);
function listCard(entry, sub, m) {
  if (entry.kind === 'person') {
    if (!m) return card('#/search/' + encodeURIComponent(entry.name), '', entry.name, sub + (m === false ? ' · no match found' : ''));
    return card('#/g/person/' + m.id, m.poster, entry.name, sub + (m.sure ? '' : ` · ⚠ TMDB: ${m.name}`));
  }
  if (!m) return card('#/search/' + encodeURIComponent(entry.title), '', entry.title, sub + (m === false ? ' · no match found' : ''));
  const warn = m.sure ? '' : ` · ⚠ TMDB: ${m.title} (${m.year})`;
  return card('#/g/movie/' + m.id, m.poster, entry.title, sub + warn);
}

// Draw every card straight away (title and year only), then fill in posters as the matches arrive.
async function fillCards(entries, subOf, ids, onProgress) {
  const queue = entries.map((e, i) => i);
  let done = 0, unsure = 0, missing = 0;
  const worker = async () => {
    while (queue.length) {
      const i = queue.shift(), el = document.getElementById(ids[i]);
      if (!el) return;                                     // you left the page
      const m = await matchAny(entries[i]);
      const cur = document.getElementById(ids[i]);
      if (!cur) return;
      if (m !== undefined) {
        cur.innerHTML = listCard(entries[i], subOf(entries[i]), m);
        if (m === false) missing++; else if (!m.sure) { unsure++; cur.classList.add('check'); }
      }
      done++;
      onProgress(done, entries.length, unsure, missing);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}

const wrapCard = (id, html) => `<div class="lcw" id="${id}">${html}</div>`;
const listsHeader = (title, blurb) => `<div class="homehead"><div><h2>${esc(title)}</h2>${homeTabsHtml('lists')}<p class="homesub">${blurb}</p></div></div>`;

function progressLine(done, total, unsure, missing) {
  const el = document.getElementById('lprog');
  if (!el) return;
  const parts = [];
  if (unsure) parts.push(`${unsure} to double-check (⚠)`);
  if (missing) parts.push(`${missing} not found`);
  el.innerHTML = done < total ? `Matching to TMDB… ${done} / ${total}` : `All ${total} matched to TMDB.${parts.length ? ' ' + esc(parts.join(', ')) + '.' : ''}`;
  const t = document.getElementById('lchk');
  if (t) t.style.display = unsure + missing ? '' : 'none';
}

function toggleCheckOnly(on) { document.getElementById('lgrid').classList.toggle('checkonly', on); }

async function showLists(which, arg) {
  let data;
  try { data = await loadLists(); }
  catch (e) { view.innerHTML = `<p class="msg">${esc(e.message)}</p>`; return; }
  pushTrail('lists' + (which || ''), { afi100: 'AFI 100', bestpicture: 'Best Picture', ...PERSON_LABELS }[which] || 'Lists & Awards');

  if (!which) {
    const bp = data.bestpicture.years;
    view.innerHTML = listsHeader('Lists & Awards', 'Curated film lists and award history. Pick one to explore, then click any film to open it in the graph.') +
      `<div class="hubgrid">
        <div class="hub" onclick="location.hash='#/lists/afi100'"><h3>${esc(data.afi100.name)}</h3><p>${esc(data.afi100.blurb)}</p><span>${data.afi100.items.length} films</span></div>
        <div class="hub" onclick="location.hash='#/lists/bestpicture'"><h3>${esc(data.bestpicture.name)}</h3><p>${esc(data.bestpicture.blurb)}</p><span>${bp.length} ceremonies · ${bp.reduce((n, y) => n + y.films.length, 0)} films</span></div>
        ${Object.keys(PERSON_LABELS).filter((k) => data[k]).map((k) => `<div class="hub" onclick="location.hash='#/lists/${k}'"><h3>${esc(data[k].name)}</h3><p>${esc(data[k].blurb)}</p><span>${data[k].years.length} ceremonies · ${data[k].years.reduce((n, y) => n + y.entries.length, 0)} nominations</span></div>`).join('')}
      </div>`;
    return;
  }

  if (which === 'afi100') {
    const L = data.afi100;
    const entries = L.items, ids = entries.map((_, i) => 'lc-' + i);
    view.innerHTML = listsHeader(L.name, esc(L.blurb) + ` <a class="srcl" href="${L.source}" target="_blank" rel="noopener">Source</a>`) +
      progressBar() + `<div id="lgrid" class="grid">${entries.map((e, i) => wrapCard(ids[i], listCard(e, '#' + e.rank + ' · ' + e.year, undefined))).join('')}</div>`;
    await fillCards(entries, (e) => '#' + e.rank + ' · ' + e.year, ids, progressLine);
    return;
  }

  if (which === 'bestpicture') {
    const B = data.bestpicture;
    const decades = [...new Set(B.years.map((y) => Math.floor(y.filmYear / 10) * 10))];
    const mode = arg || 'winners';                 // 'winners' or a decade such as '1990'
    const chips = [`<span class="chip ${mode === 'winners' ? 'on' : ''}" onclick="location.hash='#/lists/bestpicture/winners'">All winners</span>`]
      .concat(decades.map((d) => `<span class="chip ${String(d) === mode ? 'on' : ''}" onclick="location.hash='#/lists/bestpicture/${d}'">${d}s</span>`)).join('');
    let body, entries = [], subs = [];
    const sub = (y, f) => (f.winner ? '🏆 Winner · ' : 'Nominee · ') + y.label;
    if (mode === 'winners') {
      B.years.forEach((y) => { const f = y.films[0]; entries.push({ title: f.title, year: y.filmYear }); subs.push(sub(y, f)); });
      const ids = entries.map((_, i) => 'lc-' + i);
      body = `<div id="lgrid" class="grid">${entries.map((e, i) => wrapCard(ids[i], listCard(e, subs[i], undefined))).join('')}</div>`;
      view.innerHTML = listsHeader(B.name, esc(B.blurb) + ` <a class="srcl" href="${B.source}" target="_blank" rel="noopener">Source</a>`) + `<div class="chips lchips">${chips}</div>` + progressBar() + body;
      await fillCards(entries, (e) => subs[entries.indexOf(e)], ids, progressLine);
    } else {
      const ys = B.years.filter((y) => String(Math.floor(y.filmYear / 10) * 10) === mode);
      let n = 0, html = '';
      const ids = [];
      for (const y of ys) {
        html += `<h3 class="yh">${esc(y.label)} <small>· ${ordinal(y.ceremony)} Academy Awards · ${y.films.length} nominees</small></h3><div class="grid lgrid">`;
        for (const f of y.films) {
          const id = 'lc-' + n++; ids.push(id); entries.push({ title: f.title, year: y.filmYear }); subs.push(sub(y, f));
          html += wrapCard(id, listCard(entries[entries.length - 1], subs[subs.length - 1], undefined));
        }
        html += '</div>';
      }
      view.innerHTML = listsHeader(B.name, esc(B.blurb) + ` <a class="srcl" href="${B.source}" target="_blank" rel="noopener">Source</a>`) + `<div class="chips lchips">${chips}</div>` + progressBar() + `<div id="lgrid">${html}</div>`;
      await fillCards(entries, (e) => subs[entries.indexOf(e)], ids, progressLine);
    }
    return;
  }
  if (PERSON_LABELS[which] && data[which]) { await showPersonAward(data[which], which, arg); return; }
  view.innerHTML = '<p class="msg">Unknown list.</p>';
}

// Best Director and the acting awards: every nominee is a person card (photo, name, film). Winners first.
async function showPersonAward(A, which, arg) {
  const decades = [...new Set(A.years.map((y) => Math.floor(y.filmYear / 10) * 10))];
  const mode = arg || 'winners';
  const chips = [`<span class="chip ${mode === 'winners' ? 'on' : ''}" onclick="location.hash='#/lists/${which}/winners'">All winners</span>`]
    .concat(decades.map((d) => `<span class="chip ${String(d) === mode ? 'on' : ''}" onclick="location.hash='#/lists/${which}/${d}'">${d}s</span>`)).join('');
  const entries = [], subs = [], ids = [];
  const mk = (y, e) => { entries.push({ kind: 'person', name: e.name, film: e.film, year: y.filmYear, role: A.role }); subs.push((e.winner ? '🏆 Winner · ' : 'Nominee · ') + e.film + ' (' + y.label + ')'); ids.push('lc-' + (ids.length)); return ids[ids.length - 1]; };
  let html = '';
  if (mode === 'winners') {
    html = '<div id="lgrid" class="grid">' + A.years.map((y) => y.entries.filter((e) => e.winner).map((e) => { const id = mk(y, e); return wrapCard(id, listCard(entries[entries.length - 1], subs[subs.length - 1], undefined)); }).join('')).join('') + '</div>';
  } else {
    const ys = A.years.filter((y) => String(Math.floor(y.filmYear / 10) * 10) === mode);
    html = '<div id="lgrid">' + ys.map((y) => `<h3 class="yh">${esc(y.label)} <small>· ${ordinal(y.ceremony)} Academy Awards · ${y.entries.length} nominees</small></h3><div class="grid lgrid">` +
      y.entries.map((e) => { const id = mk(y, e); return wrapCard(id, listCard(entries[entries.length - 1], subs[subs.length - 1], undefined)); }).join('') + '</div>').join('') + '</div>';
  }
  view.innerHTML = listsHeader(A.name, esc(A.blurb) + ` <a class="srcl" href="${A.source}" target="_blank" rel="noopener">Source</a>`) + `<div class="chips lchips">${chips}</div>` + progressBar() + html;
  await fillCards(entries, (e) => subs[entries.indexOf(e)], ids, progressLine);
}

const progressBar = () => `<div class="lbar"><span id="lprog" class="lprog">Matching to TMDB…</span>
  <label id="lchk" style="display:none"><input type="checkbox" onchange="toggleCheckOnly(this.checked)"> Show only matches to double-check</label>
  <a class="srcl" href="javascript:void 0" onclick="clearMatches()">Re-match all</a></div>`;
function clearMatches() { MATCHES = {}; saveMatches(); route(); }
