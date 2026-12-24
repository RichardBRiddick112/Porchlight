// Regenerates server/data/cities.json from GeoNames data (CC BY 4.0), via the all-the-cities package.
// Each row is [name, region, country, latitude, longitude], largest cities first.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const cities = createRequire(import.meta.url)('all-the-cities');
const round = (n) => Math.round(n * 100) / 100;
const rows = cities
  .filter((c) => c.population >= 5000 && c.featureCode !== 'PPLX')
  .sort((a, b) => b.population - a.population)
  .map((c) => [c.name, /^[A-Z]{2}$/.test(c.adminCode) ? c.adminCode : '', c.country, round(c.loc.coordinates[1]), round(c.loc.coordinates[0])]);
writeFileSync(new URL('../server/data/cities.json', import.meta.url), JSON.stringify(rows));
console.log(`${rows.length} cities`);
