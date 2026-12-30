// Talking through a camera that takes Opus, the sound most calls on the internet use. The app itself speaks telephone sound (G.711 µ-law).
import dgram from 'node:dgram';
import OpusScript from 'opusscript';
import { muToPcm, pcmToMu } from './g711.js';
import { talker } from './rtp.js';

const RATE = 8000; // Opus says in each packet what it holds, so it doesn't have to be the rate the camera plays
const PIECE = 160;
const TYPE = 97; // what other software calls it on the way to a camera
const TICKS = 960; // the clock of Opus always counts 48000 a second
const coder = () => new OpusScript(RATE, 1, OpusScript.Application.VOIP);

/** Turns Opus into µ-law, piece by piece. */
export function opusEar() {
  const opus = coder();
  let closed = false;
  return {
    hear(piece) { try { return closed ? null : pcmToMu(opus.decode(piece)); } catch { return null; } }, // a damaged piece is only a click
    close() { if (!closed) { closed = true; opus.delete(); } },
  };
}

/** Sends what someone says to a camera, straight over the network. Nothing comes back, so it can't tell whether it arrived. */
export function opusMouth({ host, port }) {
  const socket = dgram.createSocket(host.includes(':') ? 'udp6' : 'udp4');
  const opus = coder();
  let closed = false;
  socket.on('error', () => {});
  const say = talker({ type: TYPE, ticks: TICKS, encode: (piece) => opus.encode(muToPcm(piece), PIECE), send: (packet) => socket.send(packet, port, host, () => {}) });
  return {
    say(sound) { if (!closed) say(sound); },
    close() { if (!closed) { closed = true; socket.close(); opus.delete(); } },
  };
}
