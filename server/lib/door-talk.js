// Talking through a doorbell, whichever way the sound gets there.
import { UserError } from '../core/errors.js';

/**
 * `open(onSound)` resolves to a line like the one from `openRtsp`: { say, done, close }. Its errors become a sentence:
 * `refused` for a wrong password, and `none` when the doorbell doesn't offer sound.
 */
export function doorTalk(ctx, open, { refused, none }) {
  const lines = new Set();
  return {
    async talk(nativeId, onSound) {
      let line;
      try { line = await open(onSound, nativeId); } catch (e) {
        ctx.log('no sound:', e.message);
        if (e instanceof UserError) throw e;
        throw new UserError(e.code === 'password' ? refused : e.code === 'codec' || e.status ? none : 'The doorbell didn’t answer. Please try again.');
      }
      lines.add(line);
      line.done.then(() => lines.delete(line));
      return line;
    },
    close() { for (const line of lines) line.close(); },
  };
}
