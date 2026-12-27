import dgram from 'node:dgram';

/**
 * Asks a device something over UDP and waits for its answer. Such messages can get lost, so the question is repeated.
 * @param {string} host
 * @param {number} port
 * @param {Buffer | string} question
 * @param {(answer: Buffer) => any} read what the answer says, or undefined when it's not the answer to this question
 * @param {{ tries?: number, wait?: number }} [options]
 * @returns {Promise<any>}
 */
export function askUdp(host, port, question, read, { tries = 4, wait = 600 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    let timer;
    const done = (finish, value) => { clearTimeout(timer); socket.close(); finish(value); };
    const send = (left) => {
      if (!left) { done(reject, new Error('Timed out')); return; }
      socket.send(question, port, host, (e) => { if (e) done(reject, e); });
      timer = setTimeout(send, wait, left - 1);
    };
    socket.once('error', (e) => done(reject, e));
    socket.on('message', (answer) => {
      let value;
      try { value = read(answer); } catch (e) { done(reject, e); return; }
      if (value !== undefined) done(resolve, value);
    });
    send(tries);
  });
}
