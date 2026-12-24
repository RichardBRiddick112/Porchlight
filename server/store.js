// Everything the app remembers lives in one readable file. Writes go to a temporary file first, so a power cut can't corrupt it.
import { mkdirSync, readFileSync, renameSync, writeFileSync, copyFileSync, openSync, fsyncSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { emptyData } from './core/hub.js';

export class Store {
  constructor(dir) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, 'porchlight.json');
    this.data = this.load();
  }

  load() {
    for (const file of [this.file, `${this.file}.bak`]) {
      try {
        const saved = JSON.parse(readFileSync(file, 'utf8'));
        const base = emptyData();
        return { ...base, ...saved, home: { ...base.home, ...saved.home } };
      } catch (e) {
        if (e.code !== 'ENOENT') {
          console.error(`Couldn't read ${file}: ${e.message}`);
          try { copyFileSync(file, `${file}.damaged`); } catch { /* keep going with the backup */ }
        }
      }
    }
    return emptyData();
  }

  /** Several changes in a row become one write. */
  save() { this.timer ??= setTimeout(() => this.flush(), 300); }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const tmp = `${this.file}.tmp`;
    try {
      const fd = openSync(tmp, 'w', 0o600);
      writeFileSync(fd, JSON.stringify(this.data, null, 1));
      fsyncSync(fd);
      closeSync(fd);
      try { copyFileSync(this.file, `${this.file}.bak`); } catch { /* first save */ }
      renameSync(tmp, this.file);
      this.problem = '';
    } catch (e) {
      this.problem = 'Changes can’t be saved. Check that the disk isn’t full.';
      console.error('Save failed:', e.message);
    }
  }
}
