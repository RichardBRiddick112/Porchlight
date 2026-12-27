// A mail server that keeps what it's sent. It knows one account, and refuses addresses that start with "nobody".
import net from 'node:net';
import tls from 'node:tls';

export async function fakeSmtp({ user = 'alex@example.com', password = 'abcdefghijklmnop', cert, key } = {}) {
  const mails = [];
  const server = { mails, busy: false, sockets: new Set() };
  const talk = (socket) => {
    server.sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => server.sockets.delete(socket));
    let mail = {};
    let text = '';
    let body = false;
    const say = (s) => socket.write(`${s}\r\n`);
    say('220 fake ready');
    socket.on('data', (d) => {
      text += d;
      for (;;) {
        if (body) {
          const end = text.indexOf('\r\n.\r\n');
          if (end < 0) return;
          mails.push({ ...mail, text: text.slice(0, end) });
          text = text.slice(end + 5);
          body = false;
          say('250 kept');
          continue;
        }
        const end = text.indexOf('\r\n');
        if (end < 0) return;
        const line = text.slice(0, end);
        text = text.slice(end + 2);
        if (/^EHLO/i.test(line)) say(`250-fake\r\n250 ${user ? 'AUTH PLAIN' : 'SIZE'}`);
        else if (/^STARTTLS/i.test(line)) say('502 not here');
        else if (/^AUTH PLAIN /i.test(line)) say(Buffer.from(line.slice(11), 'base64').toString() === `\0${user}\0${password}` ? '235 welcome' : '535 5.7.8 Username and Password not accepted');
        else if (/^MAIL FROM/i.test(line)) { mail = { from: /<(.*?)>/.exec(line)[1] }; say(server.busy ? '451 try later' : '250 ok'); } else if (/^RCPT TO/i.test(line)) { mail.to = /<(.*?)>/.exec(line)[1]; say(mail.to.startsWith('nobody') ? '550 no such user' : '250 ok'); } else if (/^DATA/i.test(line)) { body = true; say('354 go on'); } else if (/^QUIT/i.test(line)) { say('221 bye'); socket.end(); } else say('250 ok');
      }
    });
  };
  const listener = cert ? tls.createServer({ cert, key }, talk) : net.createServer(talk);
  await new Promise((r) => { listener.listen(0, '127.0.0.1', r); });
  server.port = listener.address().port;
  server.close = () => { for (const s of server.sockets) s.destroy(); return new Promise((r) => { listener.close(r); }); };
  return server;
}
