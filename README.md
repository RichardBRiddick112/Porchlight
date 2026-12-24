# Porchlight

A home control app you run yourself. It works in any web browser, on phones and computers, and talks to your devices directly over your home network. It needs no cloud account of its own.

## Start it

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and open it.
2. **Windows:** double-click `Start Porchlight.bat`. **Mac or Linux:** run `sh start.sh`.
3. Open <http://localhost:8300>. Setup asks for a name and password, your town, your rooms, and then looks for devices.

No smart devices handy? Choose **Demo home** at the bottom of the device list.

**On your phone:** connect to the same Wi-Fi and open the "On phones" address that the start window shows. In the browser menu choose *Add to Home Screen* to get an icon.

It starts again by itself whenever Docker does. To stop it, run `docker compose down` in this folder. Your settings are kept.

## What it can control

| Brand | What works | What you need |
|---|---|---|
| Philips Hue | Bulbs, strips, plugs, motion sensors | Press the button on the bridge |
| TP-Link Kasa and Tapo | Plugs, strips, switches, dimmers, bulbs | Newer models ask for your TP-Link login |
| Shelly | Relays, plugs, dimmers, blinds, temperature | Nothing, or its password |
| WLED, Tasmota | Light strips, plugs, bulbs, fan controllers | Nothing |
| Bond | Ceiling fans, fireplaces and shades that use a remote | Restart the Bond first |
| Roku | Power, apps, remote buttons | "Control by mobile apps" set to Enabled |
| LG and Samsung TVs | Power, volume, apps, inputs, remote buttons | Say yes on the TV |
| Sonos | Play, pause, skip, volume | Nothing |
| Google Cast | Play, pause, volume | Nothing |
| Zigbee2MQTT | Lights, sensors, locks, blinds, thermostats | A running Zigbee2MQTT hub |

### Known limits

- Each connection was tested against a simulated device, not the real hardware. Expect to find quirks in particular models.
- The newest TP-Link updates use an encryption (TPAP) that isn't supported.
- Some recent LG TVs may refuse to pair.
- Switching on a sleeping TV needs the app to be directly on the home network. That works on Linux with `network_mode: host` (see `docker-compose.yml`), but usually not with Docker Desktop on Windows or Mac.
- Cameras, voice assistants, Matter and Z-Wave aren't supported yet.
- Traffic between your browser and the app is plain HTTP. Use it at home, and don't forward its port to the internet. To reach it from outside, use a VPN.

## If something goes wrong

- **The search finds nothing:** open *Something missing?* under the search and type your phone's Wi-Fi address.
- **A device says "Not responding":** Settings, Devices shows why and has a *Try again* button.
- **Forgot the password:** in this folder run
  `docker compose exec porchlight node server/reset-password.js "Your name" "new password"`, then `docker compose restart`.
- **Moving to another computer:** Settings, Backup.

## For developers

`npm ci`, then `npm run build && npm start`. `npm test` runs the tests. `npm run dev` serves the screens with live reload next to a running server.

- `server/core` holds the rules of the app and has no Node dependencies.
- `server/drivers` has one file per brand. To add a brand, copy a short one such as `wled.js` and list it in `drivers/index.js`.
- `web/src` holds the screens (Preact).
- `test/fakes.js` holds the simulated devices.

Town data comes from [GeoNames](https://www.geonames.org/), CC BY 4.0.
