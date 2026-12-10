# Kodi Explorer

A personal movie discovery tool. Start from any movie or person, click through
directors, cast, studios, years and genres, and press **Play on Kodi** to start
playback in Kodi (via TMDb Helper and Seren).

Status: working prototype with a radial graph view and a list view. Browsing and
Play on Kodi verified end to end on macOS with Kodi 21.

Data and images: this product uses the TMDB API but is not endorsed or certified
by TMDB. Movie data is provided by [The Movie Database](https://www.themoviedb.org).

## Using it

- **One search bar for everything:** type a movie, TV show, actor, director, artist, album or song. Results come in
  rows by kind (Movies, TV shows, People, Artists, Albums, Songs), best match first. When the words name several
  kinds of thing (*Purple Rain*: a film, an album and a song) they sit side by side at the top, labelled. Albums and
  songs are ranked by how widely released or played they are, so the famous one beats a namesake. Songs come from
  Spotify's search while Spotify is connected (MusicBrainz otherwise); ▶ on a song plays it, a click opens its album
  with the song marked.
- Click a movie or person. It opens in the **graph view**: the item sits in the
  centre and its connections (director, cast, studios, year, genres, or a person's films)
  sit on a ring.
- Click any node to re-centre the graph on it. The breadcrumb trail shows where you have been.
- Click **+N more** to expand a group (for example the rest of the cast).
- **TV shows:** search finds shows as well as films. A show's graph has its creator, cast, network, first-aired
  year and genres (click a network, year or genre to see more shows). Actors and creators also list their TV
  work (talk shows and news programmes are left out). Pick a **season and episode** (listed by name) next to
  Play, then **Play on Kodi**. Below the graph and on the list page, **Episodes** lists every episode of a season;
  click one to read its synopsis (kept closed until you ask, so nothing is given away) and play it. The Details
  panel has the show's trailer.
- **Home page:** use the **Movies / TV shows** tabs. Opening the app shows 30 random films rated 7.5 or higher by at least 1,000 people.
  Click a poster to explore it. The selection is new every time the app is opened or reloaded, and
  **New selection** draws another 30 (avoiding films already shown that session). Going back or
  clicking the logo keeps the current selection. To make the picks more or less famous, change
  `HOME_RULES` at the top of `public/home.js`.
- **Lists & Awards** (third home tab, prototype): browse **AFI's 100 Years...100 Movies** (2007 edition), the
  **Academy Award for Best Picture**, **Best Director**, **Best Actor**, **Best Actress**, **Best Supporting Actor** and
  **Best Supporting Actress** (every winner and nominee, by year; the supporting awards start in 1936; filter
  by decade or show winners only). Film pages open the film graph; director and actor cards open that person's graph.
  The lists are stored in `public/data/lists.json`; each film is matched to TMDB in your browser the first
  time you open a list (a few seconds, then cached). For people, the app finds the film first and then the
  person in that film's credits, because names are not unique. A match that is not certain (different year,
  different spelling, or found only by a name search) shows **⚠ TMDB: name** so you can check it; one with no match
  links to a search instead. **Show only matches to double-check** hides the sure matches and **Re-match all** clears
  the cache. The list text comes from Wikipedia (CC BY-SA). To update it (for example after the next Oscars), edit
  the files in `data-src/` and run `node scripts/build-lists.js`. The acting lists can be downloaded fresh instead of
  edited by hand: `node scripts/wiki-award.js Best_Actress > data-src/bestactress.txt` (likewise `Best_Actor`,
  `Best_Supporting_Actor` > `supportingactor.txt`, `Best_Supporting_Actress` > `supportingactress.txt`). Check the change
  with `git diff` before building. Best Picture and Best Director are still edited by hand.
- **Play on Kodi** appears on movie pages.
- **Music** (fourth home tab, prototype): the tab opens with **30 random acclaimed albums** (🏆 = winner), drawn from
  every winner and nominee of the Grammy Album of the Year, the Grammy album awards for rap, rock, alternative, R&B,
  pop vocal and country, and the Mercury Prize (about 1,570 albums, mostly from the 1990s on). **New selection** draws
  another 30 without repeats. Covers are kept on this Mac in `cache/covers/` (about 40 MB): when Kodi Explorer starts it
  downloads any home-page covers it does not have yet in the background (about 10 minutes the first time), and every
  other cover is saved the first time it is shown, so covers appear instantly after that. The list is stored in
  `public/data/music-home.json`; to update it (for example after the next Grammys) run
  `node scripts/build-music-home.js` (the first run took about an hour; later runs only look up new albums).
  Or search for an artist or band (the search bar at the top), then click through their **members**, the bands
  they were **part of**, **related acts**, musicians they **played with**, **family & teachers** and their **albums**. An
  album shows who it **features**, who **produced** and **wrote** it, the **musicians** on it and **more by** the same
  artist, plus the **tracklist**: click a song to play the album from that song. The **List view / Graph view** button in
  the header switches between the graph and a page of cards, as for films. **Play on Spotify** plays the artist or album in the Spotify app (it opens Spotify on this Mac if no Spotify
  player is running). If Spotify's copy is not an exact match (a different edition, say) a ⚠ message says what is playing.
  While something is playing on Spotify (however it was started), a **now-playing bar** sits at the bottom of every
  page: the song, artist and album, ⏮ / pause-play / ⏭, a progress bar you can click to jump, volume, and which device
  it is playing on. It checks Spotify every 5 seconds while the Kodi Explorer tab is visible.
  Music data comes from [MusicBrainz](https://musicbrainz.org), a volunteer-edited open database: it is thorough for
  bands, jazz and older artists and thinner for recent pop stars, whose album pages are usually richer than their artist
  page. MusicBrainz allows one request per second and is sometimes busy, so a page you have not opened before can take a
  few seconds; everything is cached in `cache/musicbrainz/` and opens instantly after that.
  Band membership is topped up from [Wikidata](https://www.wikidata.org) (free to use, no key): people MusicBrainz does
  not link to a band, such as the Beastie Boys' DJ Hurricane, are added with their years. Its answers are kept for 30
  days in `cache/wikidata/`; if Wikidata cannot be reached, pages show MusicBrainz alone.
  Artist photos come from Spotify (while it is connected). In search results the artist's Spotify ID is looked up in
  Wikidata by their MusicBrainz ID, so well-known artists get their photo and others keep a name card; these are kept
  in `cache/artist-photos/`.
- **Details & trailer** (next to Play, in both views) opens a panel with the trailer and the
  movie's tagline, overview, release date, runtime, US rating, score, language, countries,
  budget and box office. Nothing is requested from YouTube until you press the trailer's play
  button, and trailers use YouTube's privacy-enhanced player. Esc or a click outside closes it.
- **Size:** the graph starts in **Fit** mode (largest size that fits your window). Use **A+ / A−** in the
  bar above the graph, or the **+ / −** keys, to make everything larger or smaller. Larger sizes
  scroll sideways. **Fit** returns to the default. Your choice is remembered in the browser.
- **Motion:** click a node and it glides to the centre while the old graph dims. If you were just
  looking at something that also appears in the new graph (for example the film you came from, now
  in the director's filmography), it travels from where it was to its new place; everything else
  spreads out from the centre. The **Motion: on/off** button in the bar above the graph turns this
  off (remembered in the browser). It is also skipped automatically if macOS "Reduce motion" is on.
  To change the speed, edit `slow` in the `MOTION` line in `public/graph.js` (1 = fast, 1.25 = the
  default, 2 = twice as slow).
- The **List view / Graph view** button in the header switches between the two views of the
  same item.

## Requirements

- Node.js 18 or newer (no npm packages needed)
- A free TMDB API key (themoviedb.org > Settings > API, "Developer" / non-commercial)
- Kodi 21 with the web server enabled, plus the **TMDb Helper** and **Seren** add-ons
- For **Play on Spotify** (Music tab): Spotify Premium and a free Spotify developer app (see step 5)

## 1. Configure

```
cp config.example.json config.json
```

Edit `config.json`:

| Key | Meaning |
|---|---|
| `tmdbKey` | TMDB API key or v4 read access token |
| `kodi.host` / `kodi.port` | Kodi web server. Use `127.0.0.1` if Kodi is on the same Mac (that address never changes, whatever network you are on) |
| `kodi.user` / `kodi.password` | Kodi web server login |
| `bringKodiToFront` | macOS only. Raises the already-running Kodi window when you press Play (default true). Never launches Kodi by name |
| `kodiAppPath` | Optional, macOS. Which Kodi app to start if it is not running, e.g. `/Applications/Kodi.app`. If you leave it out, the one Kodi app in `/Applications` is used. Set it if you have several |
| `kodiStartTimeoutSec` | Optional. How long to wait for Kodi to start answering before giving up. Default 90 |
| `kodiSettleSec` | Optional. Extra seconds to wait after a freshly started Kodi answers, so its add-ons finish loading. Default 6. If Play does nothing the first time after Kodi was started for you, raise it (try 10) |
| `spotifyClientId` | Optional. The Client ID of your Spotify developer app, for **Play on Spotify** (see step 5) |
| `musicbrainzUserAgent` | Optional. How the app introduces itself to MusicBrainz, which asks for a name and a contact address. Defaults to this project's GitHub page |

`config.json` is git-ignored. Never commit it: it holds your key and password.

## 2. Enable Kodi's web server

Kodi > Settings > Services > Control > **Allow remote control via HTTP**. Note the port,
username and password. Test it:

```
curl -u kodi:PASSWORD -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"JSONRPC.Ping","id":1}' http://127.0.0.1:8080/jsonrpc
```

Expected reply: `{"id":1,"jsonrpc":"2.0","result":"pong"}`

## 3. Give TMDb Helper a Seren player (one-time Kodi setup)

TMDb Helper hands movies to other add-ons using small "player" files. If its `players`
folder is empty, Play does nothing (the Kodi log shows "Error getting ... /players/").
Install the Seren player file from this repo (macOS paths):

```
D="$HOME/Library/Application Support/Kodi/userdata/addon_data/plugin.video.themoviedb.helper/players"
mkdir -p "$D"
cp docs/seren.json "$D/seren.json"
```

This file is based on community examples for Seren 3.x and may need adjusting for other
Seren versions. On other systems, use that add-on's `userdata/addon_data/...` folder.

Then make Seren the default so Kodi skips TMDb Helper's player-choice dialog:

1. In Kodi: Add-ons > Video add-ons > TheMovieDb Helper > Settings (context menu).
2. In the list of sections on the left, scroll down past "Trakt" and open **Players**.
   Some skins clip that list without a scroll bar, so the section can be easy to miss.
3. Click the default player for **Movies** and choose **Seren**. Leave the TV default alone
   (the supplied `seren.json` only handles movies).
4. Press OK.

### TV shows: one more Kodi step

Do the same two things for episodes: copy `docs/seren.json` again (it now also has an episode entry), then in
TMDb Helper's **Players** settings set the default player for **episodes** to Seren. The episode entry is based on
community Seren player files. It uses Seren's `getSources` action, so you get the same source list as for movies. If an episode does not start,
check `tail -n 60 ~/Library/Logs/kodi.log`.

## 4. Run

```
node server.js
```

Open http://localhost:3000. Press **Play on Kodi** on a movie. If Kodi is not open yet, it is started for you and Play is sent once it is ready (this can take up to a minute; the page says so). Kodi comes to the front on
Seren's source list. Pick a source. (If you skipped the default-player step above, Kodi first
asks which player to use. Choose Seren.)

### Optional: start automatically at login (macOS)

From the project folder:

```
bash scripts/install-autostart.sh
```

This installs a macOS launch agent. Kodi Explorer then starts whenever you log in, restarts if it
stops, and needs no Terminal window. Bookmark http://localhost:3000. Its log is
`~/Library/Logs/kodi-explorer.log`. If you used `node server.js` in a Terminal before, press
Ctrl+C there first, because only one copy can use the port. After changing `config.json`, apply it with:

```
launchctl kickstart -k gui/$(id -u)/com.kodi-explorer
```

To remove it: `bash scripts/uninstall-autostart.sh`.

Prefer a manual start? Double-click **Kodi Explorer.command**. It starts the server if needed and
opens the page. (The first time, macOS may require right-click > Open.)

### Network note

The server listens on this computer only (`127.0.0.1`), so other devices on your Wi-Fi cannot reach
it. Only set `listenHost` in `config.json` if you deliberately want access from another device,
and remember anyone on that network could then use your TMDB key and control Kodi.

## 5. Spotify (optional, for the Music tab's Play button)

Browsing music needs no account. To play it you need Spotify Premium and a Spotify developer app (free, 5 minutes):

1. Sign in at [developer.spotify.com](https://developer.spotify.com), open the **Dashboard** and click **Create app**.
2. Any name and description. Leave Website empty. **Redirect URI:** `http://127.0.0.1:3000/spotify/callback` exactly
   (Spotify does not accept `localhost`; use your `listenPort` if you changed it). Tick **Web API**. Save.
3. Copy the app's **Client ID** into `config.json` as `"spotifyClientId"`. The Client Secret is not needed.
4. Restart Kodi Explorer, open the **Music** tab and click **Connect Spotify**, then approve the app on Spotify's page.

The sign-in is remembered in `spotify-token.json` in this folder (it is not uploaded to git). Delete that file to sign
out. Spotify only allows a developer app to be used by up to 5 people, which is fine for a personal tool.

## Troubleshooting

- **Play does nothing:** read the end of Kodi's log: `tail -n 60 ~/Library/Logs/kodi.log`.
  The server also prints Kodi's reply in the terminal as `[kodi] response:`.
- **Dialog appears but you didn't see it:** the Kodi window was behind the browser. Set
  `bringKodiToFront` to true, or switch to Kodi with Cmd+Tab.
- **TMDB error 401:** the key is wrong or has extra spaces.
- **Could not reach Kodi:** check host, port, username and password, and that the web
  server is enabled.
