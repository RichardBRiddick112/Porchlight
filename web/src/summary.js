// Tiles that sum up one thing about the whole home, such as how many lights are on. People can add them to the home page and to pages of their own.
import { Lightbulb, LightbulbOff, Music, ShieldAlert, ShieldCheck, Thermometer } from 'lucide-preact';
import { isGarage } from '../../server/core/garage.js';
import { isMusic, isOpenGarage, safety, visible } from './bar.jsx';
import { onlineSummaries } from './outside.js';
import { aim, count, isOn, listedAs, temp } from './words.js';

export const SUMMARY_NAMES = { lights: 'Lights that are on', security: 'Doors and safety', climate: 'Temperature', music: 'Music that’s playing', weather: 'Weather', calendar: 'What’s next on the calendar' };
export const unseen = (d) => isGarage(d) && d.state.position == null;

/** What the home has to sum up: a tile for each, readable from across the room. Something that isn't there has none. */
export function summaries(home) {
  const live = visible(home).filter((d) => d.online);
  const out = {};
  const lights = live.filter((d) => listedAs(d) === 'light');
  if (lights.length) {
    const on = lights.filter(isOn);
    const rooms = new Set(on.map((d) => d.roomId).filter(Boolean)).size;
    out.lights = { icon: on.length ? Lightbulb : LightbulbOff, title: on.length ? count(on.length, 'light') + ' on' : 'Lights off', text: on.length ? (rooms ? `In ${count(rooms, 'room')}` : 'Tap to see them') : 'In every room' };
  }
  // A garage door that can't say whether it's open is no reason to call the home secure.
  // Its sensor says the same thing as the door, so it isn't listed next to it.
  const guard = live.filter((d) => safety(d) && !unseen(d) && !live.some((x) => x.sensor === d.id));
  if (guard.length) {
    const open = guard.filter((d) => isOpenGarage(d) || d.state.contact === false || d.state.locked === false);
    const doors = guard.some((d) => d.kind === 'lock' || isGarage(d) || d.state.contact !== undefined);
    out.security = { alert: open.length > 0, icon: open.length ? ShieldAlert : ShieldCheck, title: open.length ? 'Check doors' : doors ? 'Home secure' : 'All clear', text: open.length ? open.map((d) => `${d.name} ${d.kind === 'lock' ? 'unlocked' : 'open'}`).join(', ') : doors ? 'Closed and locked' : 'Nothing to report' };
  }
  const heat = live.find((d) => d.kind === 'climate' && d.state.temperature !== undefined) ?? live.find((d) => d.state.temperature !== undefined);
  if (heat) out.climate = { icon: Thermometer, title: `${temp(heat.state.temperature, home.home.units)} inside`, text: heat.kind === 'climate' && aim(heat, home.home.units) ? `Set to ${aim(heat, home.home.units)}` : heat.name };
  const players = live.filter(isMusic);
  const playing = players.find(isOn);
  if (players.length) out.music = playing ? { icon: Music, title: playing.state.title || 'Music playing', text: playing.name } : { icon: Music, title: 'No music', text: 'Nothing is playing' };
  return { ...out, ...onlineSummaries(home) };
}
