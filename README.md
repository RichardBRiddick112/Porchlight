# Porchlight

A home control app you run yourself. It works in any web browser, on phones and computers, and talks to your devices directly over your home network. It needs no cloud account of its own.

## Install it

Porchlight runs in Docker, on a computer that stays on: [Windows](#windows), [macOS](#macos) or [Linux](#linux), such as a Raspberry Pi. The first start needs internet and takes a few minutes, because Docker prepares Porchlight on your computer.

### Windows

1. Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/). The choices it suggests are fine. Restart the computer if it asks you to.
2. Open Docker Desktop, accept its terms, and wait until it says that it's running. You can skip signing in.
3. Download [Porchlight as a ZIP file](https://github.com/RichardBRiddick112/Porchlight/archive/refs/heads/main.zip), right-click it and choose *Extract All*. Put the folder that has `Start Porchlight.bat` in it somewhere it can stay, such as your user folder.
4. Double-click `Start Porchlight.bat` in that folder. If Windows warns about it, choose *More info*, then *Run anyway*. When it's done, Porchlight opens in your browser.

**Does Docker Desktop say that virtualization is disabled?** Turn it on in the settings of the computer itself (UEFI or BIOS):

1. If Windows encrypts your drive, have your [recovery key](https://aka.ms/myrecoverykey) ready.
2. In Windows, open *Settings, System, Recovery*, and choose *Restart now* next to *Advanced startup*. Then choose *Troubleshoot, Advanced options, UEFI Firmware Settings, Restart*.
3. Turn on *Intel Virtualization Technology*, *VT-x* or *SVM Mode*. It's often under *Advanced* or *CPU*. Save, and let Windows start.

### macOS

1. Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/mac-install/). Choose the version for your Mac, Apple silicon or Intel: *About This Mac* in the Apple menu says which one you have.
2. Open Docker Desktop, accept its terms, and wait until it says that it's running. You can skip signing in. If macOS asks whether Docker may find devices on your local network, choose *Allow*.
3. Open *Terminal* and paste these lines. They put Porchlight in a `Porchlight` folder in your home folder, and start it:

   ```sh
   mkdir -p ~/Porchlight
   curl -fL https://github.com/RichardBRiddick112/Porchlight/archive/refs/heads/main.tar.gz | tar -xz -C ~/Porchlight --strip-components=1
   sh ~/Porchlight/start.sh
   ```

4. Open <http://localhost:8300>.

### Linux

1. Install [Docker Engine](https://docs.docker.com/engine/install/) with the steps for your system, such as Ubuntu, Debian or Raspberry Pi OS. Include the Compose plugin, which is part of those steps.
2. Paste these lines in a terminal. They put Porchlight in a `Porchlight` folder in your home folder, and start it:

   ```sh
   mkdir -p ~/Porchlight
   curl -fL https://github.com/RichardBRiddick112/Porchlight/archive/refs/heads/main.tar.gz | tar -xz -C ~/Porchlight --strip-components=1
   sudo sh ~/Porchlight/start.sh
   ```

3. Open <http://localhost:8300> on that computer. From another one, use its address on your network, such as `http://192.168.1.20:8300`; `hostname -I` shows it.

To let Porchlight wake sleeping TVs, it has to be directly on the home network. That only works on Linux: see `network_mode: host` in `docker-compose.yml`.

### After installing

Setup asks for a name and password, your town, your rooms, and then looks for devices.

No smart devices handy? Choose **Demo home** at the bottom of the device list.

**On your phone:** connect to the same Wi-Fi and open the address of the computer, such as `http://192.168.1.20:8300`. On Windows, the start window shows it. On a Mac, it's in *System Settings, Wi-Fi, Details*. In the browser menu choose *Add to Home Screen* to get an icon. For Android there's also [an app](#the-android-app).

It starts again by itself whenever Docker does. To stop it, run `docker compose down` in Porchlight's folder. Your settings are kept.

Keep the name of that folder, because Docker finds your settings by it. To get a newer version later, see [Updates](#updates).

## What it can control

| Brand | What works | What you need |
|---|---|---|
| Philips Hue | Bulbs, strips, plugs, motion and door sensors, Hue scenes | Press the button on the bridge |
| TP-Link Kasa and Tapo | Plugs, strips, switches, dimmers, bulbs | Newer models ask for your TP-Link login |
| Govee Cloud | Lights, plugs, fans, air purifiers, heaters, humidifiers and thermometers, through your Govee account and the internet | A free API key, which the Govee Home app requests and Govee emails |
| Govee Local | Lights with "LAN Control", directly and without an account | "LAN Control" switched on in the Govee Home app, and the light's address |
| Shelly | Relays, plugs, dimmers, blinds, temperature | Nothing, or its password |
| WLED, Tasmota | Light strips, plugs, bulbs, fan controllers | Nothing |
| WiZ, Yeelight, Magic Home, LIFX, Twinkly, Elgato, Nanoleaf | Lights, strips and their scenes, directly and without an account | WiZ and Yeelight: local control switched on in their app. Nanoleaf: hold its power button |
| Sonoff, WeMo, myStrom, Meross | Plugs, relays, dimmers, and Meross garage doors | Sonoff: DIY mode. Meross: your account once, for the key |
| Bond | Ceiling fans and their lights, fireplaces and shades that use a remote | Restart the Bond first |
| Dyson, VeSync (Levoit), Dreo | Fans, air purifiers and heaters | Dyson: the sticker with its Wi-Fi name. The others: your account and the internet |
| Motionblinds, Hunter Douglas PowerView, Somfy TaHoma | Blinds, shades, curtains and shutters | Motionblinds: the key from its app. Somfy: a token from its app |
| OpenGarage, Tailwind, iSmartGate and Gogogate2 | Garage doors and gates | The opener's key or login |
| Roku streaming boxes, sticks and TVs | Power on TVs, apps, remote buttons | "Control by mobile apps", "Network access" set to Enabled on the Roku |
| Lutron RadioRA 2 | Dimmers, switches, fans, shades | The address of the main repeater, and its login if you changed it |
| Lutron RadioRA 3 | Dimmers, switches, fans, shades | Three key files, made once by pairing. The app has the steps |
| LG and Samsung TVs | Power, volume, apps, inputs, remote buttons | Say yes on the TV |
| Android TV and Google TV | Sony, TCL, Hisense, Philips, Nvidia Shield and Chromecast with Google TV: power, apps, volume, remote buttons | Type the code the TV shows |
| Sony, Vizio and Philips TVs | Power, inputs or apps, volume, remote buttons | Sony: a Pre-Shared Key you choose on the TV. The others: the code they show |
| Lutron Caséta | Dimmers, switches, fans and shades, also on an RA2 Select hub | Three key files, made once by pairing. The app has the steps |
| ecobee Local | Temperature, mode, Home, Sleep and Away, fan, humidity, and room and door sensors, over your Wi-Fi without an account | Type the code it shows under Settings, HomeKit. It can't be in Apple's Home app at the same time |
| ecobee Cloud | The same without door sensors, plus comfort settings you made yourself, through your ecobee account and the internet | Your ecobee email address and password, or a developer key you already have |
| tado°, Netatmo, Honeywell Home, Sensibo | Thermostats, radiator valves, and air conditioners with a remote, through your account and the internet | tado°: sign in on its own page. Netatmo and Sensibo: a key you make there. Honeywell: your login |
| Daikin, Gree | Air conditioners, directly and without an account | Nothing. Not every Daikin works, the app says which |
| Apple TV | Power, apps, remote buttons | Type the number it shows |
| Denon, Marantz, Yamaha, Onkyo, Pioneer receivers | Power, volume, inputs, zones 2 and 3, sound modes, any code from the manual | Network standby switched on, so they can be woken |
| Atlona PRO3 matrix switches | Any source on any TV, with each output in its own room, and TVs controlled over RS-232 through the matrix. Made for the AT-UHD-PRO3-44M | Its address, and its login if you changed it |
| RTI AD-4x and AD-8x amplifiers | Each zone in its own room, with power, source, volume, mute, bass and treble. Tested with a simulated amplifier only | Nothing. It only listens to one app at a time |
| RTI VIP-UHD video over IP | Any source on any TV, with each output in its own room. Tested with a simulated box only | The address of the VIP-UHD-CTRL box |
| Sonos | Browsing music services, favorites, playlists and your own music library, the queue, the TV and line-in, play, pause, skip, volume, and several rooms playing together | Nothing |
| Denon HEOS | Browsing and searching your music services, such as Pandora and TIDAL, the queue, favorites, inputs, play, pause, skip, volume, and several rooms playing together, for Denon and Marantz speakers, soundbars and receivers with HEOS | The address of one speaker, and your HEOS account if you want its favorites |
| Google Cast | Play, pause, volume | Nothing |
| WiiM and LinkPlay, Bose SoundTouch, Bluesound, Kodi, internet radios (UNDOK) | Play, pause, skip, volume, inputs and presets, as far as each has them | Kodi: remote control over HTTP switched on. Radios: their PIN |
| Global Caché iTach, Flex, Global Connect | Anything with an infrared remote (TVs, receivers, cable boxes, HDMI switches), an RS-232 port or a dry contact input | Nothing for most brands. Otherwise the remote, to teach the app its buttons |
| Broadlink RM, Logitech Harmony Hub | Anything with an infrared remote, and Harmony activities | Broadlink: its lock switched off, and the remotes to teach it. Harmony: XMPP switched on |
| Roborock, iRobot Roomba, Ecovacs Deebot, and robots with Valetudo | Start, pause, back to the dock, suction, and cleaning one room with Roborock and Valetudo | Roborock: a code by email. Roomba: hold its Home button. Ecovacs: your login |
| Nuki, Schlage, SwitchBot | Locks, and SwitchBot's blinds, plugs, lights, sensors, vacuums and remotes | Nuki: the button on its bridge. The others: your account and the internet |
| ESPHome | Devices you make yourself with an ESP32, ESP8266 or similar board, and ready-made ones that run ESPHome: lights, switches, fans, blinds, garage doors, locks, thermostats, speakers, sensors, buttons and settings. Also Home Assistant Voice and other devices you can talk to. Directly over your Wi-Fi | Its encryption key, if it was made somewhere else |
| Wake-on-LAN | Wakes computers, media servers and TVs | The device's hardware (MAC) address |
| VeraEdge, VeraPlus and other Vera hubs | Z-Wave lights, fans, shades, locks, thermostats, garage doors, sensors, and Vera scenes | "Secure your Vera" switched off |
| Z-Wave JS | Z-Wave switches, dimmers, locks, blinds, thermostats and sensors of any brand | A running Z-Wave JS UI, with "WS Server" switched on |
| Aqara | Aqara hubs with everything on them: sensors, wireless buttons, switches, plugs, lights, curtains, locks, thermostats and the hub's alarm. Directly over your home network, without an account | The 8-digit HomeKit code on the hub. It can't be in Apple's Home app at the same time |
| Apple HomeKit accessories | Lights, plugs, blinds, locks and sensors on Wi-Fi with the Apple Home label | Its HomeKit code. It can't be in Apple's Home app at the same time |
| Matter | Lights, plugs, switches, fans, blinds, locks, thermostats, robot vacuums, buttons and sensors of any brand with the Matter logo, and what's behind bridges with Matter. Directly, inside your home | The device in another app first, such as Apple Home or Google Home, and a new Matter code from there. Thread devices need more: see *Known limits* |
| FRITZ!Box, IKEA DIRIGERA | Plugs, lamps, blinds, sensors and radiator thermostats on these hubs | A FRITZ!Box user, or the button on the IKEA hub |
| SMLIGHT SLZB-07 | Zigbee lights, plugs, sensors, locks, shades and thermostats of many brands, on a network the app creates itself | Plug in the USB stick. In Docker, also start with `docker-compose.zigbee.yml` |
| Hikvision cameras | Live picture, and automations when the camera sees something. Made for the DS-2CD1347G2-LUF and similar cameras | Camera address, name and password |
| 2N door intercoms | An Entry activity that shows who's at the door and lets you talk to them, opening the door, and automations when someone rings | An account under Services, HTTP API on the intercom. Smooth video and talking need 2N's Gold license |
| Reolink | Doorbells and cameras: live picture, talking at the door, and automations when someone rings or walks by. Stays inside your home | HTTP or HTTPS, RTSP and ONVIF switched on in the Reolink app |
| UniFi Protect | All your UniFi cameras and doorbells: live picture, talking, saved views, and automations when someone rings or walks by. Also Protect's floodlights, sensors and sirens. Stays inside your home | A key from your UniFi console |
| DoorBird | Live picture, talking, opening the door, and automations when someone rings. Stays inside your home | A user name and password from the DoorBird app, with the right to watch |
| Amcrest and Dahua | Doorbells, door stations and cameras: live picture, talking, opening the door, and automations. Stays inside your home | Its address and the admin password |
| Ring | Doorbells and cameras: live picture, talking, and automations when someone rings. Through the internet | Your Ring email address and password, and the code Ring sends |
| Google Nest | Thermostats, and doorbells and cameras: live picture with sound, and automations when someone rings. Through the internet. No talking | A Google Device Access project, which costs $5 once. The app goes through it step by step |
| Eufy Security | Doorbells and cameras: live picture, and automations when someone rings. No talking | The Eufy add-on, and a second Eufy account that the doorbell is shared with |
| Other cameras (ONVIF) | Live picture, automations when the camera sees something, and turning and zooming, for Axis, TP-Link and other brands | ONVIF switched on in the camera's own app, often with a separate name and password |
| HomeWizard | Electricity, gas and water meters, and energy plugs, directly and without an account | "Local API" switched on in the HomeWizard Energy app |
| Fronius | Solar panels, home use, the grid and the home battery | On a Gen24: "Solar API" switched on, on the inverter's own page |
| Backup batteries (UPS) from APC, CyberPower, Eaton and others | How full it is, how long it lasts, and automations when the power goes out | A NAS or computer that shares it with Network UPS Tools |
| Printers from HP, Canon, Epson, Brother and others | Whether it's ready, what's wrong, and the ink that's left | Nothing, for printers with AirPrint or Mopria |
| Fully Kiosk Browser | The screen of a tablet on the wall: on, off or dimmed | "Remote Administration" switched on, and its password |
| Rachio | Watering a zone, starting a schedule, skipping a day, through your account and the internet | A free key from your Rachio account |
| Zigbee2MQTT | Lights, sensors, locks, blinds, thermostats | A running Zigbee2MQTT hub |

Weather and calendars aren't devices, so they have [a place of their own](#weather-and-calendars).

## Add a device

Start in a room with *Add a device*, or in Settings, Devices. Pick something that was found in your home, choose what kind of thing it is, or search for the brand. After connecting, give it a name and a room. From a room, that room is filled in already. For a TV or a speaker, it then offers to set up an activity.

A room also offers devices that are connected but have no room yet. To remove a device, open it in Settings, Devices and choose *Remove*.

## Infrared, RS-232 and contact closure

Older TVs, receivers and cable boxes can be controlled through a Global Caché adapter (iTach, iTach Flex or Global Connect). An Atlona PRO3 matrix can send RS-232 commands to the TVs behind it. Add the adapter, then open it in Settings, Rooms and add each device it controls. Choose the brand and test which codes it listens to: codes for over 900 brands are included, in the `ir-codes` folder, with one file per model where the model is known. Anything that's missing can be taught from the device's own remote or pasted. After that it works like any other device, in activities too. Infrared only goes one way, so the app shows what it last sent. Models with relays work screens, shades, gates and garage doors.

## Activities

One button gets a room ready: “Watch Apple TV” turns on the TV and receiver, sets both to the right input and opens the Apple TV remote.

1. Add your devices. In a room, tap *Add a device* and it goes in that room. Or start in Settings, Devices.
2. Open Settings, Activities, choose *Add an activity*, and pick the thing you want to use (the endpoint), such as an Apple TV or a speaker. Then say what it's plugged into. The app works out the rest: what to switch on, which inputs, whose volume and whose remote. A TV can be an endpoint too, even when an Apple TV is plugged into it: then you also choose which app or channel it opens. Connections are remembered for the next activity.
3. *Change or add steps* lets you add any command at any point: a remote button (several times if needed), an app, an exact volume, a custom code, lights, scenes, a pause, or a web request. The play button tries a step right away.
4. *Test and adjust* runs the whole activity on your real devices and shows what each step did: confirmed by the device, sent but impossible to check, or failed and why. Give a step a pause or let it try again, move it, and test once more. Then run it 5 or 20 times in a row to be sure. Everything switches off and on again in between.

Its button is now in the bar at the bottom. Settings, Bottom bar changes the order, and can move the most recently used button to the far left. A single device, such as a TV, gets a button there when you tick *Show on the bottom bar* in its settings. When several rooms have an activity with the same name, they share one button, and it asks which room you want. When you switch activities, only the devices the next one doesn't need are switched off. When a step didn't work, the page says so, and *See why* lets you put that device right.

An activity's page fills the screen, without the menu and the bottom bar; go back to see them again. The slim bar at the top goes back, shows the room, and holds *Edit* and *Off*. Tap the activity's name there to switch to another one. Rewind, fast forward, skip and next sit under the arrows when the device has them; its other buttons, such as Guide, Menu and Info, are above the arrows. A TV with number buttons has *123* next to the arrows, which opens a number pad. When the buttons above the arrows don't all fit, the arrows on either side go to the next page. Tapping something under *Playing now* on the home page opens the page of its activity. If you started it another way, such as from your phone, nothing is sent and the activity counts as on from then. A speaker without an activity gets a page that looks the same.

Each activity has its own speakers. When you set one up, it asks which speakers to use, and then switches them on, picks their input and changes their volume. In a room where a Sonos is plugged into the receiver, choose the receiver for both music and TV; music leaves the TV off. In a room where the TV uses its own speakers and a Sonos only plays music, choose the TV for one activity and the Sonos for the other. To change it later, open the activity in Settings, Activities and look under *Sound and remote*.

A room’s page doesn’t have to show everything in the room. Choose *Arrange or hide* there and tap a device to hide it, or let it hide the TVs, receivers and streaming boxes that activities handle. Activities, pages of your own and *Playing now* can still use them. *Hide this device everywhere*, in a device’s own settings, takes it off every page.

There are two kinds of activities:

- A **media activity**, such as an Apple TV, switches on what a room needs. Its page always has the remote and the volume.
- A **subsystem activity**, such as an entry, cameras or a garage, is a page about something in the house. Opening it doesn't change what's playing. The owner puts buttons and readings directly on the page, and everyone sees them. Start with a camera, an intercom or a garage door, or choose *Empty page*.

The page of a doorbell or intercom starts with the picture, *Talk* and *Listen*. To open a door from there, the owner chooses *Edit*, then *Add*, and picks a lock under *Open this door*. When someone rings, the screen that comes up has every lock of that doorbell, until the owner puts some on the page. From then on it has only those.

### Change the buttons above the arrows

The owner can choose *Edit*, then *Top buttons*, to move, rename, remove or add buttons in that row. Everyone in the home sees them. A button can do anything a device in the room can: a receiver's sound mode, an input, an app, a custom code from the manual, a scene, a web request, or several of those in a row. *Start over* brings the standard buttons back. What you remove is gone from the page until you add it again.

### Add your own items

Every activity has a widgets bar at the bottom of its page, where each person can add what they like: choose *Edit*, then *My widgets bar* if you're the owner, then *Add*, and pick a light, a thermostat, a reading such as movement at a camera, a scene, a heading or a clock. Drag an item by its dots to move it, or use the buttons at the bottom. Your top row always shows at the bottom of the page. Pull the panel up by its handle, or tap the handle, to see the rest; the remote never scrolls away. On a very small phone only the handle shows. On a subsystem's page the owner chooses between *On the page*, for everyone, and *My widgets bar*. *Back to simple* removes everything you added. What you add belongs to your account: you see it on every phone and computer where you sign in, and nobody else does.

## Browse music

Sonos and HEOS speakers show a box with what's playing, on their own page, in their activity, and wherever you add *What's playing, and browse music*, such as your home page. Tap it to look through the music, search, and play something now, next, or at the end of the queue. *Queue* shows what's lined up, where you can play or remove a song.

HEOS shows the services you added in the HEOS app, once you type your HEOS email and password in the speaker's settings. On Sonos, the owner chooses *Add a music service* and signs in on the service's own page. After that everyone at home can look through it and search it, on every Sonos speaker. Three things to know:

- Add the service in the Sonos app too, because the speakers play it with that account.
- Signing in this way isn't official, so a service can stop allowing it. Spotify, Apple Music, Amazon Music and Napster don't.
- For services that don't work, add stations and playlists to your Favorites in the Sonos app. Those play from here as well.

## Favorites on the home page

The home page starts without buttons. Choose *Add favorites* and pick what you want there: a light, a reading, a scene, an activity, a shortcut, or a button you make yourself that does one thing or several. *Whole home* has tiles that sum up the lights, the doors, the temperature or the music. They belong to your account, so they're on every phone and computer you sign in on, and nobody else sees them.

The owner can also choose *For everyone* at the top while editing. Everyone sees those favorites, above their own. Only the owner can make buttons that send a web request.

## Pages of your own

The owner can add pages to the bar at the bottom. Open Settings, Bottom bar, choose *Add a page of your own*, and give it a name and an icon: one that comes with the app, or a picture you upload. The page starts blank, can use the devices of every room, and everyone in the home sees it.

Choose *Edit*, then *Add*:

- **Button** does any command of a device, a scene, a custom code, a web request, or several of those in a row. It has a name, an icon, a color and three sizes. It lights up when what it does is already on, or you choose a device or sensor it follows, such as *Garage door is open*.
- A button can also have a **line of text**: your own words, live values, or both, such as *Playing [Kitchen speaker: Song or title]*. Choose *Add a live value*, a device, and what to show: a song, an input, a sound mode, a temperature, or anything else the device reports. The line can replace the name of the button.
- **Text** is the same without a button. It also fits in a widgets bar.
- Lights, volume, readings, cameras, headings, a clock and links to other pages work like they do in a widgets bar.

Buttons can't unlock doors or open garage doors. For that, add the door itself: choose *Add*, the lock, then *Lock and unlock*. It asks before it unlocks. You can put the same buttons on the page of a subsystem activity, and upload an icon for any activity.

## Weather and calendars

Open Settings, Weather and calendars. The owner chooses where the weather comes from, for everyone:

- *Open-Meteo* works worldwide and needs no account. It's free for homes, not for businesses.
- *National Weather Service* is for the United States, needs no account, and has official warnings.
- *OpenWeatherMap* needs a free key.

Only the place of your town is sent, rounded to about a kilometer.

Everyone can connect their own calendars: iCloud, Fastmail, Nextcloud and other CalDAV calendars with an app password, or any calendar that has a private link, such as Google Calendar and Outlook. You're the only one who sees them, until you choose *Everyone* for one of them. Porchlight only reads calendars and never changes them. The calendar's page is a list of the next two weeks, a week or a month, and each screen remembers which one you chose there. You can look back to last month and a year ahead.

Put the weather or what's next on your home page with *Add favorites*. An automation can start when rain is expected, when it gets colder or warmer outside, or some time before an event, and can be skipped when it's going to rain. For events, it only goes by calendars that everyone sees. You can ask for the weather out loud, but never for someone's calendar.

## Natural light

Lights can follow the day: bright and cool while the sun is up, dimmer and warmer in the evening. Turn it on in Settings, Natural light. It starts with one group with all your lights. Take lights out, or make more groups, for example for a room that needs more light. Choosing a room chooses all its lights. A light that's in no group is never changed.

Each group has a graph of the day. Drag its points, or type the brightness, the white tones and the times; the graph and the numbers always match. *Not before* keeps lights bright on winter afternoons.

- Lights that are off stay off. When one goes on, also with a switch on the wall, it gets the light of that hour right after.
- Change a light by hand and it stays that way for 10 minutes, or as long as you choose for the group. Its controls say so, and *Follow again* ends it right away.
- What a scene, an automation or an activity sets stays until the light goes off, or until morning.
- *Sleep* makes a group as dim and warm as it goes, until you tap it again or until morning. Put it on your home page with *Add favorites*, or start it with an automation.

## Reminders and alerts

Settings, Reminders has two kinds of things to know about.

**Alerts from your sensors** work without setting anything up. When a water sensor finds a leak, a connected smoke detector detects smoke, or a backup battery sees the power go out, every open screen shows it until it's over. Devices that say how full their battery is count too: at 15% or less, *Low battery* appears on the home page until the new battery is in. Tap a kind to leave sensors out.

**To do in your home** is for what no sensor can tell: replacing the air filter, testing the smoke detectors, cleaning the gutters. Choose one of the ideas or type your own, say how often, and add a note such as the size of the filter. On the day, everyone sees it on the home page and anyone can tap *Done*, which counts to the next time from that day, or *In a week*.

Porchlight can also email the people you choose, once an account is set up in Settings, Email. Alerts are sent right away. Reminders come at 9 in the morning, and again every week until they're done.

- Porchlight only passes on what a smoke detector says. It never takes the place of one you can hear.

## Notifications

Settings, Notifications is for everyone at home, in the app and in the browser. Turn them on there on each phone or computer, and they also arrive while Porchlight is closed.

- **Your own.** Choose a device and anything it does or reports, such as a door that stays open for 15 minutes, a freezer that gets too warm, a lock that's unlocked or an input that changes. A time, the sun, the weather or a calendar works too. Write the message yourself, with what the device says filled in, and see how it will look. It can be only at some times, not too often, or without a sound.
- **From your home.** Water, smoke, a power outage, someone at the door, low batteries and reminders. Everyone chooses which of these they want.
- The owner can also send them to others at home, and use *Send a notification* as a step in an automation.

Your home encrypts every notification for one phone or browser. It travels through the maker's service (Google, Apple, Mozilla or Microsoft), which can't read it. An Android phone needs Google Play services. A browser asks for permission on Porchlight Cloud's website, because browsers only allow notifications from a website with a trusted certificate; you don't need an account there. iPhones and iPads don't get them yet.

## Garage doors

A *Garage* activity shows whether the door is open and has buttons to open, stop and close it. Set it up in Settings, Activities, or right after connecting. To show a camera above the door, open the page, choose *Edit*, then *Cameras and doors*, and tick the camera.

There, or in the door's *Name and room*, you can also choose a sensor that tells if the door is open: anything connected that says open or closed, or on or off, whatever its brand. That can be a door sensor, an alarm zone or an input. The app then believes the sensor and not the opener, on every page and under Security. If it says open while the door is closed, tick *It’s wired the other way around*. While the sensor doesn't respond, the app says so instead of guessing.

Doors from a Vera work, and so do openers with a simple wall button, through a relay of a Global Caché adapter. Newer LiftMaster and Chamberlain openers (yellow Learn button) don't react to a plain contact like that. Something else that opens and closes can be made a garage door with *Name and room*.

Opening by hand always asks first. Activities, buttons and the voice can only close a garage door and lock a lock.

An automation or a scene can unlock or open a door too, once the owner allows it for that one: choose the door, then tick *Allow this automation to open doors*. An automation that starts such a scene needs its own permission. The lists of automations and scenes show which ones open a door, and which door. Every time it happens is in Settings, History.

## Make your own devices with ESPHome

*Settings, ESPHome* makes devices from small Wi-Fi boards: a relay for the garage door, a contact on the freezer, an LED strip. [ESPHome](https://esphome.io) builds the software. It's an add-on: choose *Install* there, and Porchlight downloads it, starts it in a container of its own and connects to it.

- **A new device:** choose the board or product, give it a name and a room, and say what's connected to which pin. The first time it goes onto the board with a USB cable: the app makes a file, and [web.esphome.io](https://web.esphome.io) in Chrome or Edge puts it on the board from any computer. After that the device shows up in its room by itself.
- **Changes and updates:** add a part, or open *Configuration* to change anything ESPHome can do. It's checked before it's saved. Then install it over Wi-Fi. The list shows which devices have an update, and *Update all* does them one by one.
- **You have ESPHome already:** choose *Your own ESPHome* and fill in its address. A device that was made elsewhere can also be added under *Add a device*, like any other brand.

Building takes minutes the first time, and longer on a small computer. Only the owner can use this section. Its configurations are in a Docker volume of their own (`porchlight-esphome`) and aren't part of the app's backup.

## Updates

*Settings, Update* shows the version you have and what's new, and *Update* gets it. It looks for the newest version every time you open that page, and when you choose *Check again*. The list of settings says when there's a new version. Only the owner sees it, and nothing is ever updated by itself.

- **What happens:** the new version is downloaded and prepared while everything keeps working. Then Porchlight restarts, which takes about a minute, and open screens load the new pages. If the new version doesn't start, the old one comes back.
- **Your settings** aren't touched. Integrations and infrared codes you added stay. Of the ones that came with Porchlight, the new version is used. The old file is kept in the folder `replaced`, under the version you had, in case you changed something in it.
- **Your own `docker-compose.yml`:** what you changed in it goes along into the new one. When that doesn't fit together, yours stays in use and the new one is put next to it as `docker-compose.new.yml`.
- **By hand:** download Porchlight again over the same folder and start it as you did the first time. That's also what to do once if your version is older than 1.69.0, or if you removed the helper from `docker-compose.yml`. A copy made with Git is updated with `git pull`.

The helper from *Add-ons* below does the work. It always gets Porchlight from [this repository](https://github.com/RichardBRiddick112/Porchlight), and the app can only ask it to start. To show the newest version, Porchlight asks GitHub when the owner opens Settings or this page, or chooses *Check again*. Nothing about your home goes along.

## Add-ons

*Settings, Add-ons* installs, updates, stops and removes programs that run next to Porchlight. *ESPHome* makes your own devices, and removing it keeps what you made with it. *Eufy Security* reaches Eufy doorbells ([eufy-security-ws](https://github.com/bropat/eufy-security-ws), made by volunteers), and keeps your Eufy account in a Docker volume of its own (`porchlight-eufy`).

A small helper container (`porchlight-addons`) does the work, because whoever can use Docker can do anything on your computer. The app itself can't use Docker: it can only ask the helper for one of the add-ons in its list, or to update Porchlight. The helper has no network of its own. If you don't want it, remove the `addons` part from `docker-compose.yml` and start ESPHome yourself.

## People, and more than one home

The owner invites people in Settings, People: choose *Invite someone* and type an email address. They get a link and make their own account with it. It works once, for 7 days, and *Send again* makes a new one. Porchlight needs an email account to send from first, see below. Everyone signs in with their name or email address.

*Add a local account* is for an iPad on the wall, or anything else the household shares. You choose its name and password, and only an owner can change them. It can control the home, but not change settings, and it only works on the home's own network: open Porchlight there at a home address, such as `http://192.168.1.20:8300`. For someone without email who also needs it elsewhere, switch off *Only on the home network*.

*Forgot your password?* on the sign-in page sends a link to choose a new one. It works once, for an hour, and needs an email account in Settings, Email and your own address in Settings, People. The link opens an address where an owner has used Porchlight before. An owner can also give anyone a new password in Settings, People.

The link opens the address you're using yourself, unless you type another one. An address like `http://192.168.1.20:8300` only works on the Wi-Fi of that home, and the email says so.

Do you have Porchlight in more than one home? Open Settings, Homes in one of them, choose *Add a home* and type the address of the other. You sign in there one last time. After that, tap the name of the home on the home page to switch. Someone who's invited can also choose *I have an account in another home*.

- Every home keeps running by itself, and no company is in between. Your password stays in the home where your account is, and that home vouches for you in the others. Whoever runs it could open the others as you, so keep your account in your own home.
- A home only opens when your phone can reach it: on its Wi-Fi, or through a VPN to it.
- The clocks of the two computers can't be more than 5 minutes apart.

*Porchlight Cloud* opens your home in the Porchlight app from anywhere, without an address to type or a change to your router. In Settings, Homes choose *Sign in* next to it, type your email address, and then the code you get. Your home connects by itself from then on, also after a restart. Everyone in the home does this once for their own account.

- Nothing goes to Porchlight Cloud until someone signs in. Then it gets their name and email address, and the name and addresses of your home. What passes between the phone and your home is encrypted with your home's own certificate, so it can't be read there.
- The code by email is enough to come in, also to open doors. So whoever gets into your email, or runs Porchlight Cloud, could sign in as you.
- To use your own copy of the website, set `PORCHLIGHT_CLOUD` to its address.

The website, [users.porchlightha.com](https://users.porchlightha.com), does the same as another home for people who'd rather have their account there: it confirms who you are with a code by email, and each home decides who gets in. In Settings, People the owner sees who signs in with it. The bin next to someone's name keeps them out right away, also when the internet is out.

Is the internet out at home? Phones that are signed in at the home's own address don't notice. On another phone, turn off Wi-Fi, sign in to Porchlight Cloud on mobile data, turn Wi-Fi back on and tap your home within 15 minutes. A name and password for the home itself always work too.

## Emails from automations

An automation can send an email, such as when a door opens or someone rings. Open Settings, Email and choose who your email is with. Google, Apple and Yahoo don't accept your normal password, so the page shows how to create an app password for Porchlight, step by step. *Another mail server* works with any other SMTP server. Porchlight saves the account once a test email got out.

Then add an email address to people in Settings, People, and add the step *Send an email* to an automation. Tick who gets it, or type another address. Porchlight writes the email for you: what happened and when. You can write your own subject and message, and add a picture from one camera, taken when the automation runs.

If the internet is down, Porchlight keeps trying for an hour. If that doesn't help, or the password is refused, Settings, Email and Settings, History say what to do. Emails that are still waiting are lost when Porchlight restarts.

Outlook and Hotmail accounts can't send, because Microsoft doesn't accept passwords from apps any more. They can still receive the emails.

## Talk to your home

Tap the microphone on any page and say what you want, such as *Turn off the lights in the kitchen*, *Is the garage door open?* or *Start Watch Apple TV*. Stop talking when you're done, and Porchlight does it and answers out loud, in the voice of your phone or computer. Nothing you say appears on the screen. When it asks something back, it listens again by itself. Tap the light to finish sooner, or to interrupt an answer.

The microphone appears once the owner has chosen an AI in Settings, Voice. After that everyone with an account can use it.

- **OpenAI** is the easiest: add credit to an account, make a key and paste it. You pay OpenAI for what you use. When someone talks, OpenAI gets the recording, the names of your rooms and devices, and what they're doing.
- **In your home** keeps everything inside your network and costs nothing per question, but it takes a fast computer and more work to set up. Install [Ollama](https://ollama.com/download), get a model that can use tools (such as `qwen3`) and one that listens (such as `gemma4:e2b`), and let other devices on your network reach it. Other software that works like OpenAI is fine too, such as LM Studio or llama.cpp, and a separate Whisper server can do the listening.

*Try it and save* only saves when the AI can listen and use tools.

Each time someone talks, the AI first reads a short guide: how Porchlight works, your rooms with their devices, activities and scenes, and how everything is right now. Porchlight writes the part about your home itself, so it's always up to date. In Settings, Voice, *What the AI knows* shows all of it, and lets the owner add notes, such as *“The big light” is the ceiling light in the living room*.

*What didn't work* helps to make it better. It's off until the owner turns it on. Then the words of requests that failed are saved for 30 days on your Porchlight, without who said them and not in backups. Everyone who talks sees that they may be saved, and only the owner can see the list.

It can lock doors, but never unlock them or open a garage door, because a TV or a visitor can be heard too. Browsers only allow the microphone on Porchlight's secure address. The first time, the microphone shows how to get there, once for each phone or computer.

### Talk without a phone

[Home Assistant Voice](https://www.home-assistant.io/voice-pe/) is a small microphone and speaker for a room. It works with Porchlight directly, without Home Assistant, and so should other devices with ESPHome that have a microphone and find their wake word by themselves.

1. Choose an AI in Settings, Voice, if you haven't yet.
2. Put the device on your Wi-Fi: plug it into a computer with a USB cable that can carry data, open [web.esphome.io](https://web.esphome.io) in Chrome or Edge, choose *Connect*, and then *Configure Wi-Fi* in the menu with three dots.
3. Add it under *Add a device*, *Voice assistant*. Porchlight makes an encryption key and gives it to the device.
4. Choose its room, so *Turn off the lights* means the lights there. Then say *Okay Nabu* and what you want. Another wake word can be chosen on the device's page.

The device hears its wake word by itself, and sends nothing before that. After it, the AI you chose gets what you say, just like with the microphone on your phone. Anyone who's near it can use it, so it can do what every member can by voice: it locks doors but never opens them.

With *OpenAI*, the voice that answers is made by OpenAI too, and you can choose how it sounds. With AI *in your home*, the device needs software that speaks, such as [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI): choose *Change* in Settings, Voice and fill in its address.

It fetches each answer from Porchlight. If it stays silent, its page in Settings, Devices says why. A device can only listen for one home system at a time. When you remove it from Porchlight while it's on, it forgets its key, and another system can use it.

## Shared equipment

Some boxes serve several rooms: a receiver with a second zone, or a lighting system like RadioRA 2. Add them at the top of Settings, Rooms, under *Shared equipment*. Open one to add its zones or loads and choose a room for each. They then show up in those rooms like any other device, while the devices list keeps one line for the whole box. An activity uses the zone of its own room.

Is your shared equipment in more than one place, such as a media closet upstairs and a rack in the basement? Choose *Add an equipment zone* there and make one for each place. Give it a name and tick what's in it.

Every room can use a shared device, unless you choose otherwise. Choose *Rooms* next to it to pick the ones that can, whether it's in a zone or not. For the zones or loads of a bigger box, open the box and choose a room, or *Several rooms*.

A room only offers its own devices and the shared ones, both when you set up an activity and when you add items to its page. So the living room never lists the kitchen's Apple TV. To use one device in every room, such as the thermostat in the hallway, open it, choose *Name and room*, and set its room to *Shared by rooms* or to one of your equipment zones. Below it, choose whether every room can use it or only some. Shared equipment without a room is offered everywhere too. Activities that already use a device from another room keep it.

RadioRA 2 and 3 can list their loads by themselves, with names and rooms. If RadioRA 2 doesn't, add each load by its Integration ID.

## Instructions for each brand

Every integration comes with its own notes: how to connect it step by step, what to know, and what changed in each version. Read them with *Instructions* when adding a device, in Settings, Devices, or in Settings, Integrations. They're the comment at the top of each file.

Next to it, *Configuration* has what's needed to reach the device: its address, and any sign-in or key. Change it there when your router gave the device a new address, or when you changed its password. Rooms, activities and scenes stay as they are. *Pair again* is for a device that was reset or replaced. It's easiest to reserve a fixed address for each device in your router.

Tap a device in Settings, Devices for its own settings: name, room and how it behaves, and *Connection* for how it’s reached. *Commands and variables* there lists everything the device can be told, each with a button to try it, and everything it reports, with what it says right now.

## The Android app

A native app for phones, folding phones and tablets. Sign in with your email address and the code you get, pick your home from the list, and tap *Connect*. There's no address to type: on your home's Wi-Fi the app goes straight to your home, and from anywhere else through Porchlight Cloud, by itself.

1. At home, open Porchlight in your browser, go to Settings, Homes, and choose *Sign in* next to *Porchlight Cloud*.
2. Put the app on your phone and sign in with the same email address. Your home is in the list.

The home page, rooms, lighting, climate, shades, music, security, scenes and all device controls are made for the phone. Activities, cameras, Settings and everything you change about a page open as your home's own pages inside the app.

It doesn't tell you yet that someone rings while it's closed. It needs Android 8 or newer, with an up-to-date Android System WebView, which phones update by themselves. The browser at home keeps working without the app. How to build it is in [the android folder](android/README.md).

## Add your own integrations

Every brand is one JavaScript file in the `integrations` folder. Drop in a new file, or edit one, and the running app picks it up within seconds. Settings, Integrations lists them and points out mistakes. Start from `_template.js`, ideally in VS Code; the folder has [a short guide](integrations/README.md).

Only add files you trust: they run as part of the app.

### Known limits

- Each connection was tested against a simulated device, not the real hardware. Expect to find quirks in particular models.
- Govee Cloud, ecobee Cloud, Ring, Google Nest, Eufy Security, tado°, Netatmo, Honeywell Home, Sensibo, VeSync, Dreo, Schlage, SwitchBot, Roborock, Ecovacs, Rachio, the weather and calendars need the internet. Everything else stays inside your home. Govee allows 10,000 requests a day, so changes made elsewhere take 30 seconds or longer to show.
- The newest TP-Link updates use an encryption (TPAP) that isn't supported.
- Makers such as VeSync, Dreo, Honeywell, Schlage, Roborock and Ecovacs don't offer their connection officially, so it can stop working when they change something.
- Some recent LG TVs may refuse to pair.
- Wake-on-LAN, which is also how sleeping LG and Samsung TVs are switched on, needs the app to be directly on the home network. That works on Linux with `network_mode: host` (see `docker-compose.yml`), but usually not with Docker Desktop on Windows or Mac. A Samsung TV with IP Remote doesn't need it.
- ecobee Local uses HomeKit, which doesn't pass on comfort settings you made yourself, the schedule or vacations. ecobee Cloud signs in the way ecobee's website does. ecobee doesn't describe that for other apps, so it could stop working. It looks every 3 minutes.
- An Apple TV can be woken from Docker Desktop, and can switch the TV and receiver on with it if HDMI-CEC is enabled on all of them.
- Samsung TVs from 2024 on, such as the QN900F, need “IP Remote” turned on in the TV's Expert Settings, under Network. Older ones without it don't always switch inputs.
- Lutron doesn't publish how RadioRA 3 is controlled, so one of its updates could break it. The same goes for Caséta.
- Pioneer receivers from before about 2016 use a different language and aren't supported.
- Infrared-only devices need a hub that accepts web requests.
- The app can use one Zigbee USB stick at a time. Docker Desktop on Windows needs extra steps for USB, which the instructions of the SMLIGHT integration list, and on a Mac it can't use USB at all.
- When someone rings, the door comes up from the bottom over whatever is on the screen, with its picture and buttons to talk and open. *End*, the cross, or pulling it down brings back the page you were on. If nobody touches it, it goes away by itself. This works on every screen where Porchlight is open. A phone that's locked, or that has another app in front, doesn't get a message.
- Talking at the door works with 2N, DoorBird, Amcrest, Dahua, Reolink, UniFi Protect and Ring. With Google Nest you can only listen. Other cameras show their live picture without sound. The doorbells were tested against simulated ones, not real ones. Blink, EZVIZ and Tapo doorbells don’t tell other apps right away that someone rings, so they aren’t here. The picture of most Tapo doorbells works with *Other cameras (ONVIF)*. The app doesn't record. What a camera can report, such as movement or a person, depends on the camera.
- ESPHome was tried with its real builder and its real software on a computer, but not yet on a real board. Cameras and Bluetooth on ESPHome devices aren't supported.
- Email was tested with a simulated mail server, not with real Google, Apple or Yahoo accounts. An automation that runs often, such as on every movement, sends an email each time, and most providers limit how many you can send in a day.
- Reminders and alerts were tested with simulated sensors, not real ones. One device that shows up as several sensors can have its low battery listed more than once.
- Natural light was tested with simulated lights, not real ones. It changes lights in small steps as the day moves on, without a fade between them. Lights that only have colors follow the brightness, not the white tone. A scene started in the app of a brand, such as Hue, counts as a change by hand.
- The weather and calendars were tested with simulated services, not with real accounts. They're checked every so often, so a change in a calendar can take 15 minutes to show.
- Matter was tested with simulated devices, not real ones. A device goes in another app first, because Porchlight can't put a new one on your Wi-Fi. Matter devices that use Thread only work on Linux with `network_mode: host` (see `docker-compose.yml`) and IPv6, next to a hub with Thread, such as a HomePod or Google Nest Hub. TVs, speakers, cameras and kitchen appliances with Matter aren't part of it yet.
- Talking through Home Assistant Voice was tested with a simulated device and a simulated AI, not with real ones. Timers don't work on it. Alexa, Google Assistant and Siri can't control Porchlight yet.
- Z-Wave needs Z-Wave JS UI or a Vera hub.
- August and Yale only let apps they approve sign in, so their locks can't be connected through their account. Those with a Z-Wave or Zigbee module can come in that way.
- Browsers only allow the microphone on a secure address. The app has one on port 8343, with a certificate it made itself, and explains the steps when you choose *Talk*. Its key is in `secure.json` in the data folder and isn't part of a backup.
- Traffic between your browser and the app is plain HTTP, unless you use the secure address. Use it at home, and don't forward its ports to the internet. To reach it from outside, use a VPN.

## If something goes wrong

- **The search doesn't find a device:** open *Something missing?* under the search and type the device's address. The app then looks at that address first, and says whether anything answers there. For a search that finds nothing at all, your phone's Wi-Fi address works too.
- **Nothing answers, also at the right address:** the device is on a guest network or another part of your network, or a firewall on the computer keeps Docker off it. If a web page of the device, such as `http://192.168.1.20:8060` for a Roku, opens in the browser of that computer, but the app can't reach it, it's the firewall or Docker.
- **A device says "Not responding":** Settings, Devices shows why and has a *Try again* button.
- **Forgot the password:** in this folder run
  `docker compose exec porchlight node server/reset-password.js "Your name" "new password"`, then `docker compose restart`.
- **Moving to another computer:** Settings, Backup.

## For developers

`npm ci`, then `npm run build && npm start`. `npm test` runs the tests. `npm run dev` serves the screens with live reload next to a running server.

- `server/core` holds the rules of the app and has no Node dependencies.
- `integrations` has one file per brand. They load and reload while the app runs. See [its guide](integrations/README.md).
- `web/src` holds the screens (Preact).
- `test/fakes.js` holds the simulated devices.
- `android` has the Android app. See [its guide](android/README.md).

Town data comes from [GeoNames](https://www.geonames.org/), CC BY 4.0.
