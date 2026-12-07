#!/usr/bin/env node
// Turns the plain-text sources in data-src/ into public/data/lists.json.
// Run from the project folder:  node scripts/build-lists.js
// Sources: AFI's 100 Years...100 Movies (10th Anniversary Edition, 2007) and the Academy Awards for Best Picture,
// Director and the four acting categories, copied from Wikipedia (CC BY-SA). The films are matched to TMDB inside the app, not here.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, 'data-src', f), 'utf8').split('\n').filter((l) => l.trim());

const afi = read('afi100_2007.txt').map((l) => { const [rank, title, year] = l.split('|'); return { rank: +rank, title, year: +year }; });
if (afi.length !== 100 || afi.some((f, i) => f.rank !== i + 1)) throw new Error('AFI list must be ranks 1..100, got ' + afi.length);

const years = read('bestpicture.txt').map((l) => {
  const [label, ceremony, films] = l.split('|');
  const names = films.split(';');
  // The label is the film year, or "1927/28" for the first seasons. The film's own release year is the first number.
  const filmYear = parseInt(label, 10);
  return { label, ceremony: +ceremony, filmYear, films: names.map((title, i) => ({ title, winner: i === 0 })) };
});
years.forEach((y, i) => { if (y.ceremony !== i + 1) throw new Error('Ceremony numbers out of order at ' + y.label); });

// Best Director and the acting awards: one line per ceremony, "Name - Film;Name - Film;...", winner first.
// A leading "=" marks a co-winner (a shared award). The label and film year come from the Best Picture list.
function personAward(file, role) {
  return read(file).map((l) => {
    const [num, rest] = [l.slice(0, l.indexOf('|')), l.slice(l.indexOf('|') + 1)];
    const by = years[+num - 1];
    if (!by || by.ceremony !== +num) throw new Error(file + ': unknown ceremony ' + num);
    const entries = rest.split(';').map((s, i) => {
      const co = s.startsWith('=');
      const [name, film] = (co ? s.slice(1) : s).split(' - ').map((x) => x.trim());
      if (!name || !film) throw new Error(file + ' ceremony ' + num + ': cannot read "' + s + '"');
      return { name, film, role, winner: i === 0 || co };
    });
    if (entries.filter((e) => e.winner).length < 1) throw new Error(file + ': no winner in ceremony ' + num);
    return { label: by.label, ceremony: by.ceremony, filmYear: by.filmYear, entries };
  });
}
const director = personAward('bestdirector.txt', 'director');
const actor = personAward('bestactor.txt', 'actor');
const actress = personAward('bestactress.txt', 'actor');
// The supporting awards began at the 9th ceremony (films of 1936), so their files start there.
const supActor = personAward('supportingactor.txt', 'actor');
const supActress = personAward('supportingactress.txt', 'actor');
for (const [n, a, first] of [['director', director, 1], ['actor', actor, 1], ['actress', actress, 1], ['supportingactor', supActor, 9], ['supportingactress', supActress, 9]]) {
  const want = years.length - first + 1;
  if (a.length !== want || a[0].ceremony !== first) throw new Error(n + ' file has ' + a.length + ' ceremonies from ' + (a[0] && a[0].ceremony) + ', expected ' + want + ' from ' + first);
  a.forEach((y, i) => { if (y.ceremony !== first + i) throw new Error(n + ': ceremony ' + y.ceremony + ' out of order'); });
}

const out = {
  built: new Date().toISOString().slice(0, 10),
  afi100: {
    name: "AFI's 100 Years...100 Movies (10th Anniversary Edition, 2007)",
    blurb: "The American Film Institute's list of the 100 greatest American films, chosen by a poll of film-industry figures.",
    source: 'https://www.afi.com/afis-100-years-100-movies-10th-anniversary-edition/', items: afi,
  },
  bestpicture: {
    name: 'Academy Award for Best Picture',
    blurb: 'Every winner and nominee, from the first ceremony (1929) to the 98th.',
    source: 'https://en.wikipedia.org/wiki/Academy_Award_for_Best_Picture', years,
  },
  director: {
    name: 'Academy Award for Best Director', role: 'director',
    blurb: 'Every winner and nominee, with the film they were nominated for.',
    source: 'https://en.wikipedia.org/wiki/Academy_Award_for_Best_Director', years: director,
  },
  actor: {
    name: 'Academy Award for Best Actor', role: 'actor',
    blurb: 'Every winner and nominee, with the film they were nominated for.',
    source: 'https://en.wikipedia.org/wiki/Academy_Award_for_Best_Actor', years: actor,
  },
  actress: {
    name: 'Academy Award for Best Actress', role: 'actor',
    blurb: 'Every winner and nominee, with the film they were nominated for.',
    source: 'https://en.wikipedia.org/wiki/Academy_Award_for_Best_Actress', years: actress,
  },
  supportingactor: {
    name: 'Academy Award for Best Supporting Actor', role: 'actor',
    blurb: 'Every winner and nominee since the award began (films of 1936), with the film they were nominated for.',
    source: 'https://en.wikipedia.org/wiki/Academy_Award_for_Best_Supporting_Actor', years: supActor,
  },
  supportingactress: {
    name: 'Academy Award for Best Supporting Actress', role: 'actor',
    blurb: 'Every winner and nominee since the award began (films of 1936), with the film they were nominated for.',
    source: 'https://en.wikipedia.org/wiki/Academy_Award_for_Best_Supporting_Actress', years: supActress,
  },
};
fs.mkdirSync(path.join(root, 'public', 'data'), { recursive: true });
fs.writeFileSync(path.join(root, 'public', 'data', 'lists.json'), JSON.stringify(out));
const total = years.reduce((n, y) => n + y.films.length, 0);
const count = (a) => a.reduce((n, y) => n + y.entries.length, 0);
for (const [n, a] of [['Director', director], ['Actor', actor], ['Actress', actress], ['Supporting Actor', supActor], ['Supporting Actress', supActress]]) {
  console.log(`${n}: ${a.length} ceremonies, ${count(a)} nominations, ${a.reduce((k, y) => k + y.entries.filter((e) => e.winner).length, 0)} winners.`);
}
console.log(`AFI: ${afi.length} films. Best Picture: ${years.length} ceremonies, ${total} films, ${years.filter((y) => y.films.filter((f) => f.winner).length === 1).length} winners.`);
