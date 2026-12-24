# Infrared codes

The buttons of many remotes, so people can add a TV, receiver, box, player or HDMI switch without teaching it. One folder per kind of device (`tv`, `projector`, `receiver`, `box`, `player`, `hdmi`), and one file per model: `Manufacturer-Model.json`, such as `tv/Samsung-UN55JU7500.json`. New and changed files work right away, without a restart.

```json
{
  "manufacturer": "LG",
  "model": "43UM7510PSB",
  "version": "1.0.0",
  "source": "Where the codes come from",
  "notes": "Optional. What someone should know, such as a button that wasn't confirmed.",
  "buttons": {
    "on": "NEC 04 C4",
    "off": "NEC 04 C5",
    "volumeUp": "NEC 04 02",
    "input:HDMI 1": "NEC 04 CE",
    "extra:Guide": "NEC 04 AB"
  }
}
```

- **The name of the file** is the manufacturer, a hyphen, and the model number as printed on the device or on its remote. The manufacturer has no hyphen itself (`M BOX`, not `M-BOX`), because the app reads the name up to the first one. A `/` in a model number becomes `-`.
- **Unknown 01, 02, …** are codes that came without a model number (`"model": null`). People try those when their model isn't listed. When you find out which model one belongs to, make a file for that model.
- **alike** says how many other remotes had the same codes. The app tries the highest first. Leave it out of files you make.
- **version**: raise it with every change.
- **buttons**: the names are in `server/core/remote.js` (`BUTTON_GROUPS`). Inputs start with `input:` and other buttons with `extra:`, followed by the name people see.
- **A code** is a protocol, address and command in hexadecimal (`NEC 04 08`; the protocols are in `server/core/ir-codes.js`), or a recording: `frequency,repeat,offset,on,off,on,off…`, as in Global Caché's `sendir`. Two codes in a list, `["…", "…"]`, are sent in turn.
- An HDMI switch (`hdmi`) needs at least its inputs. Other kinds need `power`, `on` or `volumeUp`, so there's something to test.
- `on` and `off` are best: with only `power`, the app has to guess whether the device is on.

`node --test test/remote.test.js` checks every file.

## Where they come from

The `source` in each file says which. `scripts/build-ir-codes.mjs` makes the files of the first three again, so give a file you make or fix another `source`, and it's left alone.

- `IRDB`: [IRDB](https://github.com/flipperdevices/IRDB) by Flipper Devices, under the MIT license below.
- `SmartIR`: [SmartIR](https://github.com/smartHomeHub/SmartIR), under the same license, copyright (c) 2019 Vassilis Panos.
- `Flipper-IRDB`: [Flipper-IRDB](https://github.com/Lucaslhm/Flipper-IRDB), only files added since it's under CC0 1.0.
- Other files name their own source, such as a manufacturer's manual or the [Logitech Harmony archive](https://github.com/pickysysadmin/logitech-harmony-ir-archive) (CC0 1.0).

MIT License

Copyright (c) Flipper Zero

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
