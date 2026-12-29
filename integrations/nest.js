/*
Google Nest doorbells, cameras and thermostats
Version 1.1.1

For Nest Doorbells, Nest Cams and Nest Thermostats, through Google’s own Device Access program. Shows who’s at the door, can start automations when someone rings, and sets the temperature. Google has no way to do this inside your home, so it needs the internet.

## Before you start
Google asks a one-time fee of 5 US dollars for this, and setting it up takes about half an hour. You need a computer, and the Google account your Nest belongs to. It has to be a personal account, not one from work or school.

## First, in Google Cloud
1. Open console.cloud.google.com and make a new project, for example named Porchlight. Write down its Project ID, which looks like porchlight-123456.
2. Search at the top for “Smart Device Management API” and choose Enable. Do the same for “Cloud Pub/Sub API”, unless you only have thermostats.
3. Open “Google Auth Platform”. Fill in an app name and your email address, and choose External.
4. Under Audience, choose “Publish app”. Without that, Google signs this app out every seven days. You don’t need to have it verified.
5. Under Clients, make a client of the type “Web application”. Under “Authorized redirect URIs”, add https://www.google.com, without anything after it.
6. Copy the client ID and the client secret. Google shows the secret only once.

## Then, in Device Access
1. Open console.nest.google.com/device-access, sign in with the account of your Nest, accept the terms and pay the fee.
2. Make a project there. Paste the client ID when it asks for the OAuth client ID. Leave events off for now.
3. Copy the Project ID, a long line of letters and numbers.

## How to connect
1. Fill in the four things you copied, and choose Connect.
2. Open Google’s page with the button, choose your home and your devices, and allow everything. Google warns that it doesn’t know this app. That’s because it’s your own: choose Advanced, and go on.
3. You end up on Google’s search page. Copy the whole address from the address bar, and paste it here.
4. With a doorbell or camera, the app shows a topic. In Device Access, open your project, choose the three dots next to “Pub/Sub topic”, then “Enable events with PubSub topic”, and paste it. That’s how the app hears the bell.

## Good to know
- Give the doorbell a room, and its Entry button is in the bar at the bottom by itself. The picture comes up by itself when someone rings.
- Talking isn’t possible from here, only listening. Google only allows talking in its own app.
- The live picture starts when you open the doorbell, and stops after ten minutes. That saves the battery. Google has no photos for other apps, so small pictures stay empty.
- An older camera or doorbell that’s still in the Nest app can’t show its picture here until you move it to the Google Home app.
- A Nest thermostat in Eco keeps its own temperatures. Turn Eco off here before you set one.
- Google allows few questions, so a change made on the thermostat itself takes up to two minutes to show here.
- Events usually cost nothing: Google Cloud gives far more for free than a home uses.
- To add another device later, open Google’s page again: choose Add a device, Google Nest, and connect once more. Everything keeps its room.
- This was tested against a simulated Google account, not a real one.

## Version history
- 1.1.1 (2026-12-29): Entry is there by itself once the doorbell has a room.
- 1.1.0 (2026-12-27): Nest thermostats.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { sightings } from '../server/lib/camera-events.js';
import { keepOpen } from '../server/lib/http-stream.js';
import { consentPage, NestAccount, readEvent, redeem } from '../server/lib/nest.js';
import { poller } from '../server/lib/poll.js';

const half = 30 * 60_000;
// People halfway through: client ID -> the account, once Google's page was accepted.
const asking = new Map();
const remember = (who, account) => { clearTimeout(asking.get(who)?.timer); const timer = setTimeout(() => asking.delete(who), half); timer.unref(); asking.set(who, { account, timer }); };
const forget = (who) => { clearTimeout(asking.get(who)?.timer); asking.delete(who); };

export default {
  type: 'nest', name: 'Google Nest', category: 'cameras',
  blurb: 'Nest doorbells, cameras and thermostats: see who’s there, react when someone rings, and set the temperature.',
  note: 'Google asks 5 US dollars once for this, and it takes about half an hour. Open the instructions first: they go through every step.',
  fields: [
    { key: 'project', label: 'Device Access Project ID', type: 'text', required: true, placeholder: '32c4c2bc-fe0d-461b-b51c-f3885afff2f0', help: 'From console.nest.google.com/device-access.' },
    { key: 'cloudProject', label: 'Google Cloud Project ID', type: 'text', required: true, placeholder: 'porchlight-123456', help: 'From console.cloud.google.com.' },
    { key: 'client', label: 'Client ID', type: 'text', required: true, help: 'It ends in apps.googleusercontent.com.' },
    { key: 'secret', label: 'Client secret', type: 'password', required: true },
  ],

  async setup(input) {
    const c = { project: input.project, cloudProject: input.cloudProject, client: input.client, secret: input.secret.trim() };
    if (!/^[a-z][a-z0-9-]{4,29}$/.test(c.cloudProject)) throw new UserError('That Google Cloud Project ID doesn’t look right. It has small letters, numbers and dashes, such as porchlight-123456.');
    const who = JSON.stringify(c);
    let account = asking.get(who)?.account;
    if (!account) {
      const pasted = String(input.answer ?? '').trim();
      let code = '';
      try { code = new URL(pasted).searchParams.get('code') ?? ''; } catch { /* nothing yet, or something else */ }
      if (!code) {
        return { ask: { title: 'Allow it at Google', text: `${pasted ? 'That address has no code in it. ' : ''}Open Google’s page and allow your devices. You end up on Google’s search page. Copy its whole address from the address bar, and paste it here.`,
          link: { url: consentPage(c), name: 'Open Google’s page' }, fields: [{ key: 'answer', label: 'Address of the page you ended up on', type: 'text', required: true, placeholder: 'https://www.google.com/?code=…' }] } };
      }
      account = new NestAccount({ ...c, ...await redeem(c, code) }, () => {});
    }
    let found;
    let topic;
    try { found = await account.all(); } catch (e) {
      if (e.status === 403 && /disabled|has not been used/i.test(e.said)) throw new UserError('In Google Cloud, the Smart Device Management API is still off. Search for it there, choose Enable, wait a minute, and start again.');
      if (e.status === 404 || e.status === 400) throw new UserError('Google doesn’t know that Device Access Project ID. Copy it again from console.nest.google.com/device-access.');
      throw e;
    }
    remember(who, account); // Google's page doesn't have to be opened again when something below goes wrong
    if (!found.cameras.length && !found.thermostats.length) throw new UserError('That worked, but Google shared no devices. Check that you signed in with the account of your Nest and ticked it on Google’s page.');
    const done = () => { forget(who); return { uid: `nest-${c.project}`, name: 'Google Nest', config: { ...account.saved } }; };
    if (!found.cameras.length) return done(); // a thermostat has no bell to listen for
    try { topic = await account.prepareEvents(); } catch (e) {
      if (e.status === 403 && /disabled|has not been used/i.test(e.said)) throw new UserError('In Google Cloud, the Cloud Pub/Sub API is still off. Search for it there, choose Enable, wait a minute, and choose Connect again.');
      if (e.status === 403 || e.status === 404) throw new UserError('This Google account may not change that Google Cloud project. Check the Google Cloud Project ID, and that you made it with the same account.');
      throw e;
    }
    if (!input.topic) {
      return { ask: { title: 'Last step: the bell', text: 'Copy this topic. In Device Access, open your project, choose the three dots next to “Pub/Sub topic”, then “Enable events with PubSub topic”, and paste it. Then choose Connect here.',
        link: { url: 'https://console.nest.google.com/device-access', name: 'Open Device Access' }, fields: [{ key: 'topic', label: 'Topic to copy', type: 'text', required: true, value: topic }] } };
    }
    return done();
  },

  connect(ctx) {
    const { config } = ctx;
    const account = new NestAccount({ ...config }, (tokens) => ctx.saveConfig(tokens));
    const seen = sightings(ctx);
    const leaving = new AbortController();
    let known = [];
    let climates = [];
    let line = null;
    let closed = false;

    const listen = () => keepOpen(async () => {
      const first = await account.events(leaving.signal);
      let open = true;
      let next = first;
      const done = (async () => {
        while (open && !closed) {
          for (const news of next.map(readEvent).filter(Boolean)) if (known.some((c) => c.id === news.id)) for (const what of news.whats) seen.report(news.id, what, true, { brief: true });
          const began = Date.now();
          next = await account.events(leaving.signal);
          if (!next.length && Date.now() - began < 1000) await new Promise((r) => { setTimeout(r, 1000); });
        }
      })().catch((e) => { if (!closed) ctx.log('no news from Google:', e.message); });
      return { done, close() { open = false; } };
    }, { onEnd: () => seen.clear(), onFail: (e) => ctx.log('no news from Google:', e.message) });

    const thermostat = (t) => ({ nativeId: t.id, name: /thermostat/i.test(t.name) ? t.name : `${t.name || 'Nest'} thermostat`, kind: 'climate', model: 'Nest Thermostat', roomHint: t.room, caps: ['target', 'mode', ...(t.modes.includes('auto') ? ['range'] : [])], meta: { min: 9, max: 32, modes: t.modes, extraKeys: [...(t.canEco ? [{ id: 'eco', name: 'Eco' }] : []), ...(t.fan ? [{ id: 'fan', name: 'Fan for an hour' }] : [])] } });
    const show = (t) => {
      ctx.setOnline(t.id, t.online);
      const both = t.mode === 'auto';
      ctx.setState(t.id, { mode: t.mode, target: { heat: t.heat, cool: t.cool }[t.mode] ?? null, heatTo: both ? t.heat ?? null : null, coolTo: both ? t.cool ?? null : null, temperature: t.temperature, humidity: t.humidity, note: t.eco ? 'in Eco' : '', active: [t.eco && 'eco', t.fan === 'ON' && 'fan'].filter(Boolean) });
    };
    const setThermostat = async (t, set) => {
      const run = async (command, params) => {
        try { await account.run(t.path, command, params); } catch (e) {
          if (e instanceof UserError) throw e;
          ctx.log(e.message);
          throw new UserError(e.status === 429 ? 'Google got too many questions. Wait a minute, then try again.' : 'Google didn’t accept that. Check whether it’s allowed in the Google Home app.');
        }
      };
      if (set.mode) { await run('ThermostatMode.SetMode', { mode: { heat: 'HEAT', cool: 'COOL', auto: 'HEATCOOL', off: 'OFF' }[set.mode] }); t.mode = set.mode; }
      if (set.key === 'eco') { await run('ThermostatEco.SetMode', { mode: t.eco ? 'OFF' : 'MANUAL_ECO' }); t.eco = !t.eco; }
      if (set.key === 'fan') { const on = t.fan !== 'ON'; await run('Fan.SetTimer', on ? { timerMode: 'ON', duration: '3600s' } : { timerMode: 'OFF' }); t.fan = on ? 'ON' : 'OFF'; }
      if (set.target !== undefined || set.heatTo !== undefined || set.coolTo !== undefined) {
        if (t.eco) throw new UserError('The thermostat is in Eco, which has its own temperatures. Turn Eco off first.');
        if (t.mode === 'off') throw new UserError('The thermostat is off. Choose Heat or Cool first.');
        if (t.mode === 'heat') { t.heat = set.heatTo ?? set.target; await run('ThermostatTemperatureSetpoint.SetHeat', { heatCelsius: t.heat }); }
        else if (t.mode === 'cool') { t.cool = set.coolTo ?? set.target; await run('ThermostatTemperatureSetpoint.SetCool', { coolCelsius: t.cool }); }
        else {
          let [heat, cool] = [set.heatTo ?? t.heat, set.coolTo ?? t.cool];
          if (cool - heat < 1.7) { if (set.heatTo !== undefined) cool = heat + 1.7; else heat = cool - 1.7; } // Google wants some room between them
          await run('ThermostatTemperatureSetpoint.SetRange', { heatCelsius: heat, coolCelsius: cool });
          Object.assign(t, { heat, cool });
        }
      }
      show(t);
      poll.soon(10_000);
    };

    const poll = poller(ctx, async () => {
      const all = await account.all();
      if (closed) return;
      known = all.cameras;
      climates = all.thermostats;
      ctx.setDevices([...climates.map(thermostat), ...known.map((c) => ({ nativeId: c.id, name: c.name || (c.bell ? 'Doorbell' : 'Camera'), kind: 'camera', caps: [], model: c.bell ? 'Nest Doorbell' : 'Nest Cam', roomHint: c.room, meta: { video: false, sharp: false, live: true, talk: false, hear: true, ...(c.bell && { doorbell: true }) } }))]);
      climates.forEach(show);
      for (const c of known) { ctx.setOnline(c.id, c.online); seen.offers(c.id, [...(c.bell ? ['visitor'] : []), 'motion', 'person']); }
      if (known.length) line ??= listen();
    }, { every: 2 * 60_000 });

    return {
      async command(id, set) { const t = climates.find((x) => x.id === id); if (t) await setThermostat(t, set); },
      watch(nativeId, quality, viewer) { const t = setTimeout(() => viewer.end(new UserError('Open it to see it live.')), 0); return () => clearTimeout(t); },
      async live(nativeId, offer) {
        const c = known.find((x) => x.id === nativeId);
        if (!c) throw new UserError('That camera isn’t here any more.');
        if (!c.live) throw new UserError('This older camera has to move from the Nest app to the Google Home app first. Google only shares its picture after that.');
        try { return await account.live(c.path, offer); } catch (e) {
          if (e instanceof UserError) throw e;
          ctx.log(e.message);
          throw new UserError(e.status === 429 ? 'Google got too many questions. Wait a minute, then try again.' : 'Google didn’t start the live picture. Check that it works in the Google Home app, then try again.');
        }
      },
      async close() { closed = true; leaving.abort(); poll.close(); line?.close(); seen.close(); await account.renewing?.catch(() => {}); },
    };
  },
};
