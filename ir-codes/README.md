# Infrared codes

The buttons of many brands' remotes, so people can add a TV, receiver, box or player without teaching it. One folder per kind of device, one file per brand. New and changed files work right away, without a restart.

A file is a list of sets, the most common one first. People try them in that order until their device reacts.

```json
[
  { "remote": "AKB76040302", "buttons": { "on": "NEC 04 C4", "off": "NEC 04 C5", "volumeUp": "NEC 04 02", "input:HDMI 1": "NEC 04 CE", "extra:Guide": "NEC 04 AB" } }
]
```

- **remote** is optional: the remote or model it came from.
- **buttons**: the names are in `server/core/remote.js` (`BUTTON_GROUPS`). Inputs start with `input:` and other buttons with `extra:`, followed by the name people see.
- A code is a protocol, address and command (`NEC 04 08`; the protocols are in `server/core/ir-codes.js`), or a recording: `frequency,repeat,offset,on,off,on,off…`, as in Global Caché's `sendir`. Two codes in a list, `["…", "…"]`, are sent in turn.
- `on` and `off` are best: with only `power`, the app has to guess whether the device is on.

## Where they come from

Built by `scripts/build-ir-codes.mjs` from two collections. Fixing a file by hand is fine, but running the script replaces all of them.

- [IRDB](https://github.com/flipperdevices/IRDB) by Flipper Devices, under the MIT license below.
- [Flipper-IRDB](https://github.com/Lucaslhm/Flipper-IRDB), only files added since it's under CC0 1.0.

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
