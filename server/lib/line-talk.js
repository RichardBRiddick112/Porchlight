import net from 'node:net';
import { telnet } from './telnet.js';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * A connection to a box that takes one line at a time and answers in lines, for `keepLink`. Questions wait their turn.
 * @param {{ host: string, port: number, hello?: string, pause?: number }} options `hello` goes out first, `pause` is how long the box needs between two lines
 * @returns {Promise<{ done: Promise<void>, close(): void, ask(line: string, enough?: (lines: string[]) => any, options?: { limit?: number, quiet?: number }): Promise<string[]> }>}
 */
export function openLines({ host, port, hello, pause = 50 }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const read = telnet(socket);
    const timer = setTimeout(() => socket.destroy(new Error('Timed out')), 5000);
    let buffer = '';
    let queue = Promise.resolve();
    let listening = null;
    /** @type {Promise<void>} */
    const done = new Promise((r) => { socket.once('close', () => { clearTimeout(timer); reject(new Error('Connection closed')); listening?.(null); r(); }); });
    socket.on('error', reject);
    socket.on('data', (chunk) => {
      const lines = (buffer + read(chunk)).split(/[\r\n]+/);
      buffer = lines.pop().slice(-500);
      for (const l of lines) if (l.trim()) listening?.(l.trim());
    });
    socket.once('connect', () => {
      clearTimeout(timer);
      if (hello) { socket.write(hello); queue = wait(pause); }
      resolve({
        done, close: () => socket.destroy(),
        /** Resolves to what came back: as soon as that's `enough`, after `quiet` ms without another line, or at the `limit`. */
        ask(line, enough = () => true, { limit = 2000, quiet = 0 } = {}) {
          const answer = queue.then(() => new Promise((ok, no) => {
            if (socket.destroyed) { no(new Error('Connection lost')); return; }
            const lines = [];
            let hush;
            const end = () => { clearTimeout(last); clearTimeout(hush); listening = null; ok(lines); };
            const last = setTimeout(end, limit);
            listening = (l) => {
              if (l === null) { clearTimeout(last); clearTimeout(hush); listening = null; no(new Error('Connection lost')); return; }
              lines.push(l);
              if (enough(lines)) { end(); return; }
              if (quiet) { clearTimeout(hush); hush = setTimeout(end, quiet); }
            };
            socket.write(`${line}\r`);
          }));
          queue = answer.catch(() => {}).then(() => wait(pause));
          return answer;
        },
      });
    });
  });
}
