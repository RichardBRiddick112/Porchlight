import WebSocket from 'ws';

/**
 * Opens a WebSocket to a device in the home. TVs use self-signed certificates, so those are accepted.
 * @param {string} url
 * @param {{ timeout?: number, headers?: Record<string, string>, largest?: number, onMessage?: (raw: any, ws: any) => void }} [options]
 * @returns {Promise<any>}
 */
export function openSocket(url, { timeout = 5000, headers, largest = 4 * 1024 * 1024, onMessage } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers, rejectUnauthorized: false, handshakeTimeout: timeout, maxPayload: largest });
    // Some TVs speak the instant the line opens, so start listening before that.
    if (onMessage) ws.on('message', (raw) => onMessage(raw, ws));
    ws.once('open', () => { ws.off('error', reject); ws.on('error', () => {}); resolve(ws); });
    ws.once('error', reject);
  });
}
