import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { Integrations } from '../server/integrations.js';
import { publicDriver } from '../server/core/api.js';

// "preview" builds one stand-alone page with a pretend home inside it, for showing the app without a server.
export default defineConfig(async ({ mode }) => {
  const preview = mode === 'preview';
  const { drivers } = preview ? await Integrations.open() : {};
  const standAlone = { name: 'stand-alone', transformIndexHtml: (html) => html.replace(/ *<link rel="(icon|apple-touch-icon|manifest)"[^>]*>\n/g, '').replace('</title>', ' preview</title>\n  <meta name="claude:search" content="A clickable preview of Porchlight, a self-hosted home automation app like Home Assistant. Control pretend lights, fans, TVs, speakers, shades, locks and a thermostat, start scenes and build automations on a phone or computer.">') };
  return {
    plugins: [preact(), preview && standAlone, preview && viteSingleFile()],
    define: { __PREVIEW__: preview, __DRIVERS__: JSON.stringify(preview ? Object.values(drivers).map(publicDriver) : []) },
    build: { outDir: preview ? 'dist-preview' : 'dist', emptyOutDir: true, assetsInlineLimit: preview ? 1e8 : 0 },
    publicDir: preview ? false : 'public',
    server: { proxy: { '/api': 'http://localhost:8300', '/live': { target: 'ws://localhost:8300', ws: true }, '/camera': { target: 'ws://localhost:8300', ws: true }, '/talk': { target: 'ws://localhost:8300', ws: true }, '/call': { target: 'ws://localhost:8300', ws: true } } },
  };
});
