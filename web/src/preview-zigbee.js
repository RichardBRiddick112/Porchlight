// A pretend Zigbee network for the preview: searching finds two new devices after a few seconds.
const NEW = [
  { nativeId: 'newplug', name: 'IKEA plug', kind: 'switch', caps: ['on'], model: 'IKEA E2204', first: { on: false } },
  { nativeId: 'newmotion', name: 'Aqara motion sensor', kind: 'sensor', caps: [], model: 'Aqara RTCGQ14LM', first: { motion: false, battery: 100 } },
];

export function zigbee(ctx, connect) {
  let old = [];
  let added = [];
  let joining = [];
  let until = 0;
  let timers = [];
  const removed = new Set();
  const show = () => { ctx.setDevices([...old, ...added].filter((d) => !removed.has(d.nativeId)).map(({ first, ...d }) => d)); };
  const api = connect({ ...ctx, config: ctx.config, setDevices: (list) => { old = list; show(); } });
  const wait = (fn, ms) => { timers.push(setTimeout(fn, ms)); };
  return {
    ...api,
    async command(id, set) { if (added.some((d) => d.nativeId === id)) ctx.setState(id, set); else await api.command(id, set); },
    network: {
      about: () => ({
        channel: 15, seconds: Math.max(0, Math.round((until - Date.now()) / 1000)),
        devices: [...joining.map((d) => ({ id: d.nativeId, name: 'New device', model: '', state: 'joining', parts: [] })), ...[...old, ...added].filter((d) => !removed.has(d.nativeId)).map((d) => ({ id: d.nativeId, name: d.name, model: d.model ?? '', state: 'ready', parts: [d.nativeId] }))],
      }),
      async open(seconds) {
        for (const t of timers) clearTimeout(t);
        timers = [];
        joining = [];
        until = Date.now() + seconds * 1000;
        const next = seconds ? NEW.filter((d) => !added.includes(d) || removed.has(d.nativeId)) : [];
        next.forEach((d, i) => {
          wait(() => { joining = [d]; }, 3000 + i * 7000);
          wait(() => { joining = []; removed.delete(d.nativeId); if (!added.includes(d)) added.push(d); show(); ctx.setState(d.nativeId, d.first); ctx.setOnline(d.nativeId, true); }, 6000 + i * 7000);
        });
      },
      async remove(id) { removed.add(id); show(); },
      async retry() {},
    },
    async close() { for (const t of timers) clearTimeout(t); await api.close?.(); },
  };
}
