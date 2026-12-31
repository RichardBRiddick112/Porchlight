// What someone can add, in the words they'd use, and which brands go with it.
/** The kinds people choose from. `words` finds brands that do this too, though it isn't what they're listed under. `remote` also works by infrared. */
export const KINDS = [
  { id: 'tv', name: 'TV', category: 'tv', words: /\bTVs with/, remote: true, find: 'television screen' },
  { id: 'streamers', name: 'Video streamer', category: 'streamers', words: /\bstreaming (box|stick)/i, remote: true, find: 'video media player streaming box stick' },
  { id: 'media', name: 'Music and speakers', category: 'media', words: /speaker/i, find: 'soundbar player' },
  { id: 'talk', name: 'Voice assistant', words: /to talk to your home/i, find: 'microphone smart speaker' },
  { id: 'receiver', name: 'Receiver or HDMI switch', category: 'receiver', remote: true, find: 'amplifier avr matrix' },
  { id: 'lights', name: 'Lights', category: 'lights', words: /\b(lights?|bulbs?|dimmers?)\b/i, network: true, find: 'lamp dimmer' },
  { id: 'switches', name: 'Plugs and switches', category: 'switches', words: /\b(plugs?|relays?)\b/i, network: true, find: 'outlet' },
  { id: 'fans', name: 'Fans', category: 'fans', words: /\bfans?\b/i, find: 'ceiling' },
  { id: 'shades', name: 'Blinds and garage doors', words: /\b(shades?|blinds?|garage)\b/i, network: true, find: 'curtains shutters' },
  { id: 'vacuums', name: 'Robot vacuum', words: /\bvacuums?\b/i, find: 'cleaning robot mop' },
  { id: 'climate', name: 'Thermostat', category: 'climate', words: /\bthermostats?\b/i, network: true, find: 'heating cooling temperature' },
  { id: 'cameras', name: 'Camera or doorbell', category: 'cameras', find: 'intercom entry' },
  { id: 'sensors', name: 'Locks and sensors', words: /\b(locks?|sensors?)\b|Z-Wave/i, network: true, find: 'motion door leak alarm button remote presence' },
  { id: 'energy', name: 'Energy and batteries', category: 'energy', words: /\bsolar\b|\benergy use\b/i, find: 'solar panels inverter meter electricity gas water ups power outage' },
  { id: 'hubs', name: 'Smart home hub', category: 'hubs', network: true, find: 'bridge adapter zigbee z-wave' },
  { id: 'else', name: 'Something else', categories: ['garden', 'office'], remote: true, find: 'sprinklers irrigation watering lawn printer ink toner tablet wall screen' },
];
const holds = (kind, t) => (kind.categories ?? [kind.category]).includes(t.category);
const about = (t) => `${t.name} ${t.blurb}`;

/** The brands for one kind, with the ones that are mostly about it first. */
export function brandsFor(kind, types) {
  const own = types.filter((t) => holds(kind, t));
  return [...own, ...types.filter((t) => !own.includes(t) && t.category !== 'demo' && kind.words?.test(about(t)))];
}

/** Every word has to turn up in the brand, what it's for, or its kind. */
export function searchBrands(query, types) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const all = types.map((t) => [t, `${about(t)} ${KINDS.filter((k) => holds(k, t)).map((k) => `${k.name} ${k.find}`).join(' ')}`.toLowerCase()]);
  const named = (t) => t.name.toLowerCase().includes(words[0]);
  return all.filter(([, text]) => words.every((w) => text.includes(w))).map(([t]) => t).sort((a, b) => named(b) - named(a));
}
