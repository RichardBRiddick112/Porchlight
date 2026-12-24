/** Takes the control codes out of a telnet stream and says no to whatever they ask for. */
export function telnet(socket) {
  let kept = Buffer.alloc(0);
  return (chunk) => {
    const data = Buffer.concat([kept, chunk]);
    const text = [];
    let i = 0;
    for (; i < data.length; i += 1) {
      if (data[i] !== 255) { text.push(data[i]); continue; }
      if (i + 1 >= data.length) break;
      const verb = data[i + 1];
      if (verb < 251 || verb > 254) { i += 1; continue; }
      if (i + 2 >= data.length) break;
      // 251 and 252 say what the other side does, 253 and 254 what it wants from us.
      if (verb === 251 || verb === 253) socket.write(Buffer.from([255, verb === 251 ? 254 : 252, data[i + 2]]));
      i += 2;
    }
    kept = data.subarray(i);
    return Buffer.from(text).toString('latin1');
  };
}
