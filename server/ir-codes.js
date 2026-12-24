// The code library in the "ir-codes" folder: one folder per kind of device, one file per brand. Files are read when
// someone needs them, so a brand that's added there shows up right away.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserError } from './core/errors.js';

const FOLDER = process.env.IR_CODES_DIR ?? fileURLToPath(new URL('../ir-codes', import.meta.url));
const FOLDERS = { tv: ['tv', 'projector'], receiver: ['receiver'], box: ['box'], player: ['player'] };
const list = async (folder) => (await readdir(join(FOLDER, folder)).catch(() => [])).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));

export const codes = {
  async brands(kind) {
    const names = (await Promise.all(FOLDERS[kind].map(list))).flat();
    return [...new Set(names)].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  },
  /** Every set of buttons a brand's remotes use, the most common one first. */
  async sets(kind, brand) {
    const out = [];
    for (const folder of FOLDERS[kind]) {
      if (!(await list(folder)).includes(brand)) continue; // only names that are really there, never a path
      try { out.push(...JSON.parse(await readFile(join(FOLDER, folder, `${brand}.json`), 'utf8'))); } catch { throw new UserError(`The file ir-codes/${folder}/${brand}.json has a mistake in it.`); }
    }
    return out;
  },
};
