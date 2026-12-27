// One picture from a camera, for an email.
const LONGEST = 12_000;

export function pictureFrom(hub, id) {
  const device = hub.data.devices[id];
  const api = device && hub.runtime.get(device.connId)?.api;
  if (!api?.watch) return Promise.reject(new Error('the camera isn’t connected'));
  return new Promise((resolve, reject) => {
    let leave = null;
    let over = false;
    const finish = (fn, value) => { if (over) return; over = true; clearTimeout(timer); leave?.(); fn(value); };
    const timer = setTimeout(() => finish(reject, new Error('the camera took too long')), LONGEST);
    leave = api.watch(device.nativeId, 'stills', {
      start() {},
      data(bytes) { finish(resolve, Buffer.from(bytes)); },
      end(e) { finish(reject, e ?? new Error('the camera stopped')); },
    });
    if (over) leave();
  });
}
