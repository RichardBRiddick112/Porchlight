// The code library in the "ir-codes" folder: one folder per kind of device and one file per model, named
// "Manufacturer-Model.json". Files are read when someone needs them, so one that's added there shows up right away.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserError } from './core/errors.js';

const FOLDER = process.env.IR_CODES_DIR ?? fileURLToPath(new URL('../ir-codes', import.meta.url));
const FOLDERS = { tv: ['tv', 'projector'], receiver: ['receiver'], box: ['box'], player: ['player'], hdmi: ['hdmi'] };
const list = async (kind) => (await Promise.all(FOLDERS[kind].map(async (folder) => (await readdir(join(FOLDER, folder)).catch(() => [])).filter((f) => /^[^-]+-.+\.json$/.test(f)).map((f) => ({ file: `${folder}/${f.slice(0, -5)}`, brand: f.slice(0, f.indexOf('-')) }))))).flat();

export const codes = {
  async brands(kind) {
    const names = new Map((await list(kind)).map(({ brand }) => [brand.toLowerCase(), brand]));
    return [...names.values()].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  },
  /** Every file of a brand: { file, model, buttons, … }. A file with a mistake in it is left out, and named in `broken`. */
  async sets(kind, brand) {
    const broken = [];
    const sets = await Promise.all((await list(kind)).filter((f) => f.brand.toLowerCase() === String(brand).toLowerCase()).map(async ({ file }) => {
      try {
        const set = JSON.parse(await readFile(join(FOLDER, `${file}.json`), 'utf8'));
        if (!set.buttons || typeof set.buttons !== 'object') throw new Error('No buttons');
        return { ...set, file };
      } catch { broken.push(`ir-codes/${file}.json`); return null; }
    }));
    const good = sets.filter(Boolean);
    if (!good.length && broken.length) throw new UserError(`The file ${broken[0]} has a mistake in it.`);
    return Object.assign(good, { broken });
  },
};
