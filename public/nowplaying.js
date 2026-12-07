// Now-playing bar: what Spotify is playing, with previous / play-pause / next, a progress bar you can click to jump,
// and volume. It sits at the bottom of every page while something is loaded on Spotify (whatever started it).
// Spotify is asked every 5 seconds while this tab is visible, and straight after you press a button.
// Relies on globals from index.html (esc, toast) and music.js (spotifyLogin).

const NP = { state: null, timer: null, tick: null, at: 0, busy: false, volAt: 0 };
const NP_POLL_MS = 5000;

const npTime = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

function npEl() {
  let el = document.getElementById('np');
  if (!el) {
    el = document.createElement('div');
    el.id = 'np';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', 'Now playing on Spotify');
    document.body.appendChild(el);
  }
  return el;
}

// Where the song is now: the last answer from Spotify plus the time since, if it is playing.
function npPosition() {
  const s = NP.state;
  if (!s) return 0;
  return Math.min(s.duration, s.progress + (s.playing ? Date.now() - NP.at : 0));
}

function npPaint() {
  const s = NP.state, el = npEl();
  const show = s && s.connected && s.active && s.track;
  document.body.classList.toggle('has-np', !!show);
  if (!show) { el.innerHTML = ''; return; }
  const pos = npPosition(), pct = s.duration ? (pos / s.duration) * 100 : 0;
  el.innerHTML = `
    ${s.image ? `<img src="${esc(s.image)}" alt="">` : '<div class="npimg"></div>'}
    <div class="npinfo"><div class="nptitle" title="${esc(s.track)}">${esc(s.track)}</div>
      <div class="npsub"><a href="#/music/search/${encodeURIComponent(s.artist.split(',')[0])}" title="Find this artist">${esc(s.artist)}</a>${s.album ? ' · ' + esc(s.album) : ''}</div></div>
    <div class="npmid">
      <div class="npbtns">
        <button onclick="npDo('previous')" title="Previous song" aria-label="Previous song">⏮</button>
        <button class="npmain" onclick="npDo('${s.playing ? 'pause' : 'play'}')" title="${s.playing ? 'Pause' : 'Play'}" aria-label="${s.playing ? 'Pause' : 'Play'}">${s.playing ? '❚❚' : '▶'}</button>
        <button onclick="npDo('next')" title="Next song" aria-label="Next song">⏭</button>
      </div>
      <div class="npprog"><span id="nppos">${npTime(pos)}</span>
        <div class="npbar" onclick="npSeek(event)" title="Click to jump"><div id="npfill" style="width:${pct.toFixed(2)}%"></div></div>
        <span>${npTime(s.duration)}</span></div>
    </div>
    <div class="npright">
      ${s.canVolume && s.volume !== null ? `<label class="npvol" title="Volume">🔊 <input type="range" min="0" max="100" value="${s.volume}" oninput="npVolume(this.value)"></label>` : ''}
      <div class="npdev" title="Playing on">${esc(s.device)}</div>
    </div>`;
}

// Between checks, move the progress bar along without asking Spotify.
function npTickOnce() {
  const s = NP.state;
  if (!s || !s.playing) return;
  const pos = npPosition(), fill = document.getElementById('npfill'), t = document.getElementById('nppos');
  if (fill) fill.style.width = (s.duration ? (pos / s.duration) * 100 : 0).toFixed(2) + '%';
  if (t) t.textContent = npTime(pos);
  if (s.duration && pos >= s.duration) npRefresh();       // the song ended: find out what came next
}

async function npRefresh() {
  if (NP.busy) return;
  NP.busy = true;
  try {
    const r = await fetch('/spotify/now');
    if (r.ok) { NP.state = await r.json(); NP.at = Date.now(); }
  } catch (e) { /* server not reachable; try again next time */ }
  finally { NP.busy = false; }
  // Don't redraw under your finger while you are moving the volume slider.
  if (Date.now() - NP.volAt > 1500) npPaint();
}

async function npDo(action, value) {
  // Answer the click straight away; Spotify catches up a moment later.
  if (NP.state && (action === 'pause' || action === 'play')) {
    NP.state.progress = npPosition(); NP.at = Date.now(); NP.state.playing = action === 'play'; npPaint();
  }
  try {
    const r = await fetch('/spotify/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, value }) });
    const j = await r.json().catch(() => ({}));
    if (j.login) return spotifyLogin();
    if (!r.ok) toast(j.error || 'Spotify did not respond.', 5000);
  } catch (e) { toast('Failed: ' + e.message, 5000); }
  setTimeout(npRefresh, action === 'next' || action === 'previous' ? 700 : 350);
}

function npSeek(ev) {
  const s = NP.state, bar = ev.currentTarget;
  if (!s || !s.duration) return;
  const r = bar.getBoundingClientRect();
  const ms = Math.round(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * s.duration);
  s.progress = ms; NP.at = Date.now(); npTickOnce(); npPaint();
  npDo('seek', ms);
}

let npVolTimer;
function npVolume(v) {
  if (NP.state) NP.state.volume = +v;
  NP.volAt = Date.now();
  clearTimeout(npVolTimer);
  npVolTimer = setTimeout(() => npDo('volume', +v), 250);   // send once you stop moving the slider
}

function npStart() {
  clearInterval(NP.timer); clearInterval(NP.tick);
  if (document.hidden) return;                        // no checking while the tab is in the background
  npRefresh();
  NP.timer = setInterval(npRefresh, NP_POLL_MS);
  NP.tick = setInterval(npTickOnce, 1000);
}
document.addEventListener('visibilitychange', npStart);
npStart();
