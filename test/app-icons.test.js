// The Android app draws the same icons as the web screens. An icon it doesn't know would silently turn into another one.
import './helpers.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const kotlin = 'android/screens/src/commonMain/kotlin/com/porchlightha/screens';
const web = (file, name) => Object.fromEntries([...new RegExp(`const ${name} = \\{([\\s\\S]*?)\\};`).exec(read(file))[1].matchAll(/'?([\w-]+)'?: (\w+)/g)].map((m) => [m[1], m[2]]));
const app = (name) => Object.fromEntries([...new RegExp(`val ${name} = mapOf\\(([\\s\\S]*?)\\)\\n`).exec(read(`${kotlin}/Icons.kt`))[1].matchAll(/"([\w-]+)" to "(\w+)"/g)].map((m) => [m[1], m[2]]));

test('the app has every icon for rooms, activities and buttons', () => {
  const drawn = read(`${kotlin}/IconShapes.kt`);
  const lists = [
    [web('web/src/ui.jsx', 'ROOM_ICONS'), { home: 'House', ...app('ROOMS') }],
    [{ ...web('web/src/ui.jsx', 'ACTIVITY_ICONS'), ...web('web/src/icons.jsx', 'ALL_ICONS') }, { zap: 'Zap', ...app('OWN') }],
  ];
  for (const [there, here] of lists) {
    assert.ok(Object.keys(there).length > 40);
    assert.deepEqual(here, there);
    for (const shape of Object.values(here)) assert.ok(drawn.includes(`"${shape}" to "`), `${shape} isn't drawn: run node android/build-icons.mjs`);
    for (const name of Object.keys(there)) assert.match(name, /^[\w-]{1,20}$/, 'core/icons.js would refuse this name');
  }
});
