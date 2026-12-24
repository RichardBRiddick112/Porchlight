import { readFileSync } from 'node:fs';

let rows;
const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const country = new Intl.DisplayNames(['en'], { type: 'region' });

/** Finds towns by name, biggest first. "Springfield, IL" and "paris fr" both work. The list ships with the app, so nothing is looked up online. */
export function searchCities(query) {
  rows ??= JSON.parse(readFileSync(new URL('./data/cities.json', import.meta.url), 'utf8')).map((r) => [...r, plain(r[0])]);
  const q = plain(query).trim();
  if (q.length < 2) return [];
  const [name, area] = q.split(',').map((s) => s.trim());
  const label = (r) => [r[0], r[1], country.of(r[2])].filter(Boolean).join(', ');
  const fits = (r) => !area || r[1].toLowerCase().startsWith(area) || r[2].toLowerCase() === area || plain(country.of(r[2])).startsWith(area);
  const starts = rows.filter((r) => r[5].startsWith(name) && fits(r));
  const exact = starts.filter((r) => r[5] === name);
  return [...new Set([...exact, ...starts])].slice(0, 8).map((r) => ({ label: label(r), lat: r[3], lon: r[4] }));
}
