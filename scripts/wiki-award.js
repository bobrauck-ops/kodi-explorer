#!/usr/bin/env node
// Builds a data-src/ file for an Academy Award person category from its Wikipedia page.
// Run from the project folder, for example after the next Oscars:
//   node scripts/wiki-award.js Best_Actress > data-src/bestactress.txt
//   node scripts/build-lists.js
// The argument is the end of the page name "Academy_Award_for_<...>" (Best_Actor, Best_Actress,
// Best_Supporting_Actor, Best_Supporting_Actress), or the path of a saved copy of the page's wikitext.
// Output: one line per ceremony, "ceremony|Name - Film;Name - Film;...", winner first, "=" marks a co-winner.
// A nominee appears once per ceremony; in the first years, when one nomination covered several films, the first
// film Wikipedia lists is used. Check the result with `git diff` before building: Wikipedia's layout can change.
// Best Director is not supported (its page lays the table out differently).
const fs = require('fs');

async function load(arg) {
  if (!arg) { console.error('Usage: node scripts/wiki-award.js Best_Actress > data-src/bestactress.txt'); process.exit(1); }
  if (fs.existsSync(arg)) return fs.readFileSync(arg, 'utf8');
  const url = 'https://en.wikipedia.org/w/index.php?action=raw&title=Academy_Award_for_' + encodeURIComponent(arg);
  const r = await fetch(url, { headers: { 'User-Agent': 'kodi-explorer-list-builder/1.0' } });
  if (!r.ok) throw new Error('Could not download ' + url + ' (' + r.status + ')');
  return r.text();
}

function parse(src) {

  function clean(s) {
    let t = s;
    t = t.replace(/<ref[^>]*\/>/g, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '');
    // {{sort|key|X}} -> X ; repeat for nesting
    for (let i = 0; i < 4; i++) t = t.replace(/\{\{\s*sort\s*\|[^|{}]*\|((?:[^{}]|\{\{[^{}]*\}\})*)\}\}/gi, '$1');
    t = t.replace(/\{\{[^{}]*\}\}/g, '');           // other templates (double dagger, ref label, ...)
    t = t.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replace(/\[\[([^\]]*)\]\]/g, '$1');
    t = t.replace(/'{2,}/g, '').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
    return t.replace(/\s+/g, ' ').trim();
  }
  // Split "| attrs | content" into {attrs, content}
  function cell(line) {
    let s = line.replace(/^\|/, '');
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      const two = s.slice(i, i + 2);
      if (two === '{{' || two === '[[') { depth++; i++; continue; }
      if (two === '}}' || two === ']]') { depth--; i++; continue; }
      if (s[i] === '|' && depth === 0) {
        const attrs = s.slice(0, i);
        if (/=/.test(attrs) && !/[\[{]/.test(attrs)) return { attrs, content: s.slice(i + 1) };
        break;
      }
    }
    return { attrs: '', content: s };
  }
  const span = (attrs) => { const m = attrs.match(/rowspan\s*=\s*"?(\d+)/); return m ? +m[1] : 1; };
  const isWin = (c) => /FAEB86/i.test(c.attrs) || /double dagger/i.test(c.content);

  const lines = src.split('\n');
  const out = new Map();   // ceremony -> [{name, film, winner}]
  let cer = null, carry = [null, null, null, null], rows = [];
  let row = null;
  function endRow() {
    if (!row || cer == null) { row = null; return; }
    // assign cells to columns 0..3 skipping columns still covered by a rowspan
    const vals = [];
    let ci = 0;
    for (let col = 0; col < 4; col++) {
      if (carry[col] && carry[col].left > 0) { vals[col] = carry[col]; carry[col].left--; continue; }
      const c = row[ci++];
      if (!c) { vals[col] = null; continue; }
      const v = { text: clean(c.content), win: isWin(c), left: span(c.attrs) - 1 };
      carry[col] = v; vals[col] = v;
    }
    if (vals[0] && vals[2] && vals[0].text && vals[2].text) {
      const list = out.get(cer) || []; out.set(cer, list);
      const name = vals[0].text.replace(/[†‡§*]/g, '').replace(/\s*\((tie|write-in)\)/gi, '').trim();
      if (!list.some((e) => e.name === name)) list.push({ name, film: vals[2].text.replace(/[†‡§*]/g, '').trim(), winner: vals[0].win });
    }
    row = null;
  }
  let inTable = false;
  for (const L of lines) {
    if (L.startsWith('{|')) { inTable = true; cer = null; carry = [null, null, null, null]; continue; }
    if (!inTable) continue;
    if (L.startsWith('|}')) { endRow(); inTable = false; continue; }
    if (L.startsWith('|-')) { endRow(); row = []; continue; }
    if (L.startsWith('!')) {
      const m = L.match(/\[\[(\d+)(?:st|nd|rd|th) Academy Awards/);
      if (m && /rowspan/.test(L) && !/scope="col"/.test(L)) { cer = +m[1]; carry = [null, null, null, null]; if (!row) row = []; }
      continue;
    }
    if (L.startsWith('|') && row) row.push(cell(L));
  }
  endRow();
  const result = [];
  for (const [c, list] of [...out.entries()].sort((a, b) => a[0] - b[0])) {
    const wins = list.filter((e) => e.winner), rest = list.filter((e) => !e.winner);
    const parts = wins.map((e, i) => (i ? '=' : '') + e.name + ' - ' + e.film).concat(rest.map((e) => e.name + ' - ' + e.film));
    result.push(c + '|' + parts.join(';'));
  }
  return result;
}

load(process.argv[2]).then((src) => {
  const lines = parse(src);
  if (lines.length < 50) throw new Error('Only ' + lines.length + ' ceremonies found: has the Wikipedia page layout changed?');
  console.log(lines.join('\n'));
}).catch((e) => { console.error(e.message); process.exit(1); });
