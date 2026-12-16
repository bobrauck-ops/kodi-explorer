# Kodi Explorer

Personal movie, TV and music discovery web app: browse via TMDB, MusicBrainz, Wikidata and Spotify, then play in Kodi or Spotify. Plain Node.js (18+, no npm packages): `server.js` and `music.js` on the server, the front end in `public/`. User docs are in `README.md`.

## Running it

- It runs as a launchd service, `com.kodi-explorer`. Restart after server changes with `launchctl kickstart -k gui/$(id -u)/com.kodi-explorer`. Log: `~/Library/Logs/kodi-explorer.log`.
- Node is Homebrew `node@24` (`/opt/homebrew/opt/node@24/bin/node`).
- Secrets are in `config.json` and `spotify-token.json`. Never commit or print them.

## Git

- Commit straight to `main`; no feature branches.
- Push only when asked, and only what was named. "Push the Purple Rain fix" does not cover later commits.

## Domain notes

- Unified search (`public/search.js`): one bar finds every kind of item. The guiding example is "Purple Rain", which is a film, an album and a song, all shown together.
- Songs come from Spotify search, because MusicBrainz ranks covers above originals. Spotify returns at most 10 search results per request, so song search asks for two pages. Spotify closed related-artists and recommendations to new apps, which is why the artist graphs use MusicBrainz.
- MusicBrainz often returns 503 under load, so the server retries and caches. Band membership merges in Wikidata (`wbgetentities` / `haswbstatement`; SPARQL times out).
- Never accept another artist's album with the same title when matching Spotify albums (Parade by Prince, not Spandau Ballet). Never play a different album by the same artist either: if no title matches, Play says the album is not on Spotify and offers the artist.
- Classical albums credit composer and performer ("Bach; Glenn Gould"). A match needs every credited artist on Spotify's album, not just one: the composer is on every recording. Spotify's classical titles carry extras ("Bach: The Goldberg Variations, BWV 988"), compared without them in `classicalCore`.
- Lists come from Wikipedia (CC BY-SA). Copyrighted editorial lists such as Rolling Stone 500 were rejected.
- Paused: more Academy Award lists (Animated, International, Screenplay). Don't bring them up unless the user returns to lists.
