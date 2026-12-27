// The little bit of Docker's own API that installing an add-on takes.
import http from 'node:http';

export class DockerError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function createDocker(socketPath = '/var/run/docker.sock') {
  /** @param onLine gets every line of an answer that comes bit by bit, such as while downloading */
  const ask = (method, path, { body, onLine, timeout = 60_000 } = {}) => new Promise((resolve, reject) => {
    const text = body === undefined ? '' : JSON.stringify(body);
    const req = http.request({ socketPath, method, path, timeout, headers: { Host: 'docker', ...(text && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }) } }, (res) => {
      let rest = '';
      res.setEncoding('utf8');
      res.on('data', (t) => {
        rest += t;
        if (!onLine || res.statusCode >= 400) return;
        const lines = rest.split('\n');
        rest = lines.pop();
        for (const l of lines) if (l.trim()) onLine(JSON.parse(l));
      });
      res.on('error', reject);
      res.on('end', () => {
        let answer = null;
        try { answer = rest.trim() ? JSON.parse(rest) : null; } catch { answer = { message: rest.trim() }; }
        if (res.statusCode >= 400) reject(new DockerError(res.statusCode, answer?.message || `Docker answered ${res.statusCode}`));
        else resolve(answer);
      });
    });
    req.on('timeout', () => req.destroy(new DockerError(0, 'Docker took too long to answer')));
    req.on('error', reject);
    req.end(text);
  });
  /** The answer, or null when it isn't there. */
  const find = (path) => ask('GET', path).catch((e) => { if (e.status === 404) return null; throw e; });
  return { ask, find };
}
