// Describes what an integration looks like, so VS Code can suggest names and underline mistakes. The app itself doesn't read this file.

export type Category = 'lights' | 'switches' | 'fans' | 'tv' | 'streamers' | 'receiver' | 'media' | 'climate' | 'hubs' | 'cameras' | 'energy' | 'garden' | 'office' | 'online' | 'other';
export type Kind = 'light' | 'switch' | 'fan' | 'tv' | 'media' | 'receiver' | 'cover' | 'lock' | 'climate' | 'vacuum' | 'sensor' | 'camera';

/** What a device can do. Each one allows certain values in `command` (see `Command`). Sensors have none. */
export type Cap =
  | 'on' | 'brightness' | 'color' | 'ct' | 'speed'
  | 'volume' | 'mute' | 'playback' | 'skip' | 'source' | 'group' | 'keys' | 'raw'
  | 'position' | 'coverMove' | 'locked' | 'target' | 'range' | 'mode' | 'clean';

/** The usual remote buttons, sent as `set.key` to devices with the `keys` cap. */
export type Key = 'up' | 'down' | 'left' | 'right' | 'select' | 'back' | 'home' | 'volumeUp' | 'volumeDown' | 'mute' | 'channelUp' | 'channelDown';

export interface Named { id: string; name: string }
/** A button. Those of a thermostat with the same `group` are shown together, and the ones in `state.active` light up. */
export interface ExtraKey extends Named { group?: string; /** The voice never presses it, such as the button that switches an alarm off. */ byHand?: boolean }

export interface Meta {
  /** Apps or inputs, for the `source` cap. */
  sources?: Named[];
  /** A speaker whose `sources` are music, such as favorites: shown as Music, with “Play” instead of “Switch to”. */
  music?: boolean;
  /** People can look through the music and the queue. Needs `browse`, `playItem`, `queue` and `changeQueue`. */
  browse?: boolean;
  /** For the `group` cap: the other speakers it can play together with. The ids are your own, and the app doesn't need to have them as devices. */
  partners?: Named[];
  /** More buttons than the usual ones. The id arrives as `set.key`. */
  extraKeys?: ExtraKey[];
  /** A `switch` without caps whose `extraKeys` are looks for the lights, such as the scenes of a room. It's listed with the lights, but isn't counted or switched as one. */
  scenes?: boolean;
  /** For the `raw` cap: one line that says what kind of code to type. */
  rawHelp?: string;
  /** Highest volume, when it isn't 100. */
  maxVolume?: number;
  /** Warmest and coolest white in kelvin, for the `ct` cap. Normally [2200, 6500]. */
  ctRange?: [number, number];
  /** How many speeds a fan has. Speeds still arrive as 1-100. */
  speeds?: number;
  /** Lowest and highest target temperature, in Celsius. */
  min?: number;
  max?: number;
  /** For the `mode` cap, such as ['off', 'heat', 'cool', 'auto']. */
  modes?: string[];
  /** A streaming box: shown with the TVs instead of the speakers. */
  box?: boolean;
  /** Has a single play/pause button, sent as the key `playPause`. List it in `extraKeys` too. */
  toggle?: boolean;
  /** Which of the usual buttons work, if not all of them. Only with the `keys` cap. */
  keys?: string[];
  /**
   * A garage door: a `cover`, or a `switch` with one button in `extraKeys`. It's listed under Security, asks before it opens, and
   * automations and scenes can't open it. Report `position` (0 is closed) whenever it changes, because the app doesn't guess it.
   */
  garage?: boolean;
  /** The device can't say whether it's on, so activities send the command either way. */
  assumed?: boolean;
  /** For a camera: whether it has video that browsers can play, and whether there's a larger picture too. */
  video?: boolean;
  sharp?: boolean;
  /** For a camera with a bell button: its activity is called Entry. */
  doorbell?: boolean;
  /** The door can carry sound both ways. Needs `talk`. `false` means that it never will, so there are no buttons for it. */
  talk?: boolean;
  /** A camera whose maker only offers its picture as a call (WebRTC). Needs `live`, and `watch` for the last photo. */
  live?: boolean;
  /** With `live`: the sound comes along, so people can listen even without `talk`. */
  hear?: boolean;
  /** A camera that sleeps, because it runs on a battery: small pictures only show its last photo, and the video ends after ten minutes. */
  wakes?: boolean;
  /** For a camera: why it can't report what it sees, as a sentence. */
  deaf?: string;
  /** Can be switched on but not off, so activities leave it alone when they end. */
  wakeOnly?: boolean;
  /** For a sensor with a `value`: its unit, such as "ppm". */
  unit?: string;
  /** The battery can be charged, so nobody has to change it. */
  charges?: boolean;
  /** What a sensor or switch looks like, when its kind doesn't say it. */
  icon?: 'printer' | 'ink' | 'meter' | 'solar' | 'tablet' | 'sprinkler' | 'siren' | 'button' | 'alarm';
  /** For a wireless button: which kinds of presses it can tell apart. Report `press`. A remote with several buttons is several devices. */
  presses?: ('single' | 'double' | 'long')[];
  /** People can talk to their home through it. Needs `voice` and `setVoice`, and `talk` in the context. */
  voice?: boolean;
  [more: string]: unknown;
}

export interface Device {
  /** Tells this device apart from others on the same connection. Must never change. Use 'main' if there's only one. */
  nativeId: string;
  name: string;
  kind: Kind;
  caps: Cap[];
  meta?: Meta;
  model?: string;
  /** Puts a new device in the room with this name, if there is one. */
  roomHint?: string;
}

/** What a device reports. Send only what you know; `undefined` means unknown. */
export interface State {
  on?: boolean;
  /** 1-100 */
  brightness?: number;
  color?: { h: number; s: number };
  /** White tone in kelvin. */
  ct?: number;
  /** Which of the two a light is showing now. */
  colorMode?: 'color' | 'white';
  /** 1-100 */
  speed?: number;
  /** 0-100, or 0 to `meta.maxVolume` */
  volume?: number;
  muted?: boolean;
  playback?: 'playing' | 'paused' | 'idle';
  /** An id from `meta.sources` */
  source?: string | null;
  /** Ids from `meta.partners` that play along now. */
  with?: string[];
  title?: string;
  artist?: string;
  app?: string;
  /** The sound mode a receiver is in, in its own words. */
  soundMode?: string;
  /** 0 is closed, 100 is open. */
  position?: number;
  locked?: boolean;
  /** What a robot vacuum is doing. `text` can add where it is or what's wrong. */
  cleaning?: 'cleaning' | 'paused' | 'returning' | 'docked' | 'stopped' | 'stuck';
  /** Percent */
  battery?: number;
  /** Celsius. A thermostat with the `range` cap has `heatTo` and `coolTo` instead while its mode is `auto`: send null for what doesn't apply. */
  target?: number | null;
  heatTo?: number | null;
  coolTo?: number | null;
  mode?: string;
  /** For a thermostat: a few words after its temperature, such as "on hold". Empty when there's nothing to say. */
  note?: string;
  /** Ids from `meta.extraKeys` that are in effect now, such as a thermostat's Away. */
  active?: string[];
  /** Celsius */
  temperature?: number;
  humidity?: number;
  motion?: boolean;
  /** true means closed. */
  contact?: boolean;
  /** What a camera sees, besides `motion`. `sightings` in server/lib/camera-events.js keeps track of these. */
  person?: boolean;
  vehicle?: boolean;
  animal?: boolean;
  /** Someone crosses a line, or is in an area, that was drawn on the camera. */
  line?: boolean;
  area?: boolean;
  /** The doorbell button. */
  visitor?: boolean;
  /** The camera is covered or was moved. */
  tamper?: boolean;
  leak?: boolean;
  smoke?: boolean;
  /** The power of the home is out, for something with a battery that notices. */
  outage?: boolean;
  /** A wireless button was pressed just now. Back to an empty text after about a second, and also empty at the start. */
  press?: 'single' | 'double' | 'long' | '';
  /** An alarm system is going off. */
  alarm?: boolean;
  /** In words, such as "Good". */
  airQuality?: string;
  /** Watts */
  power?: number;
  /** Any other number, in `meta.unit`. */
  value?: number;
  /** Something it says in words. */
  text?: string;
}

/** What someone asked for. Already checked against the device's caps, and may hold several things at once. */
export interface Command {
  on?: boolean;
  brightness?: number;
  color?: { h: number; s: number };
  ct?: number;
  speed?: number;
  volume?: number;
  muted?: boolean;
  /** 'next' and 'previous' need the `skip` cap. */
  playback?: 'play' | 'pause' | 'next' | 'previous';
  source?: string;
  /** All the speakers that should play along with this one, and no others. An empty list means by itself. */
  with?: string[];
  /** One of the usual buttons, or an id from `meta.extraKeys`. */
  key?: Key | (string & {});
  /** The brand's own code, typed by the owner. Only with the `raw` cap. */
  raw?: string;
  position?: number;
  move?: 'open' | 'close' | 'stop';
  clean?: 'start' | 'pause' | 'dock';
  locked?: boolean;
  target?: number;
  /** Only with the `range` cap. */
  heatTo?: number;
  coolTo?: number;
  mode?: string;
}

export interface Field {
  key: string;
  label: string;
  type?: 'address' | 'text' | 'password' | 'email' | 'code' | 'files' | 'choice';
  required?: boolean;
  help?: string;
  placeholder?: string;
  /** For the type `choice`: what to choose from, and in `value` what's chosen at first. */
  options?: { value: string; name: string }[];
  value?: string;
  /** For a key typed as ordinary text: once saved, it isn't shown again. Passwords and files are never shown. */
  secret?: boolean;
  /** Only shown when other fields have these values, such as { server: 'other' }. */
  when?: Record<string, string>;
}

export type Condition = 'clear' | 'partly' | 'cloudy' | 'fog' | 'wind' | 'rain' | 'pouring' | 'sleet' | 'snow' | 'thunder';
type Known = number | null | undefined;
/** Temperatures in Celsius, wind in km/h, rain in millimeters, `chance` of rain or snow from 0 to 100. Leave out what the service doesn't know. */
export interface Weather {
  now: { temperature: Known; feels?: Known; humidity?: Known; wind?: Known; gust?: Known; condition: Condition };
  /** `at` is when it starts, in milliseconds. */
  hours: { at: number; temperature: Known; condition: Condition; chance?: Known; rain?: Known }[];
  /** `day` is a date at home, such as "2026-12-28". */
  days: { day: string; high: Known; low: Known; condition: Condition; chance?: Known; rain?: Known; wind?: Known }[];
  /** Official ones only. */
  warnings?: { id: string; title: string; text?: string; until?: number | null }[];
}
/** Times in milliseconds. A whole day runs from midnight to midnight in the time zone of the home. */
export interface Calendar {
  calendars: Named[];
  events: { id: string; calendar: string; title: string; start: number; end: number; allDay: boolean; place?: string }[];
}

/** A zone or load that someone added to shared equipment. */
export interface Part {
  /** Used as the `nativeId` of its device. */
  id: string;
  name: string;
  /** A `value` from `parts.kinds`, if you have those. */
  kind: string;
}

/** An object with whatever you need to remember, such as `host` and any keys. Saved for you. */
export type Config = any;

export interface Found {
  /** Something unique to this device, such as a serial number. Leave it empty if there's nothing. */
  uid: string;
  name: string;
  config: Config;
}

export interface Context {
  /** What `setup` returned as `config`. */
  config: Config;
  /** The zones or loads added so far, if the integration has `parts`. Always up to date. List each one in `setDevices`. */
  readonly parts: Part[];
  /** The complete list every time: a device you leave out is removed from the app. */
  setDevices(devices: Device[]): void;
  setState(nativeId: string, state: State): void;
  /** For an online service instead of `setDevices`: everything it knows, every time. See `service` in `Integration`. */
  setService(data: Weather | Calendar): void;
  /** Where the home is. `placeOf` in server/core/weather.js rounds it, and says so when no town is set. */
  readonly home: { lat: number | null; lon: number | null; tz: string; units: 'F' | 'C' };
  /** For one device behind a hub that doesn't answer. */
  setOnline(nativeId: string, online: boolean): void;
  /** The connection works. `poller` and `keepLink` call this for you. */
  ok(): void;
  /** The connection doesn't work. `poller` and `keepLink` call this for you. */
  fail(error: unknown): void;
  /**
   * For a device with `meta.voice`: someone said something to it. `sound` is a WAV file as base64. The home does what they asked, and
   * `speech` is the answer to play. After a `question` the device should listen again. Throws a UserError when it can't answer.
   */
  talk(nativeId: string, sound: string): Promise<{ question: boolean; speech: { rate: number; samples: Int16Array } }>;
  /** Gives a file an address in the home for a minute, so a device can fetch it. `at` is the connection with that device. `fetched` says whether it did. */
  handOut(bytes: Buffer, type: 'flac' | 'wav', at: { host: string; local?: string }): { url: string; fetched: Promise<boolean> };
  /** Remembers more settings, such as a renewed key. */
  saveConfig(patch: Config): void;
  /** Shown in the log when PORCHLIGHT_DEBUG=1. */
  log(...message: unknown[]): void;
}

/** One line in the music browser. `favorites` is the folder with everything that `sources` has as `fav:…`. `open` goes into it, `play` plays it, and `queue` means it can also wait its turn. */
export interface MusicItem { id: string; name: string; about?: string; kind?: 'service' | 'folder' | 'artist' | 'album' | 'playlist' | 'song' | 'station'; open?: boolean; play?: boolean; queue?: boolean; favorites?: boolean }

export interface Connection {
  /** `device` also holds what it's doing now, as `device.state`. If this throws, the screen goes back to how it was. */
  command(nativeId: string, set: Command, device: Device & { state: State; online: boolean }): Promise<void> | void;
  /** For integrations with `parts`: someone added, changed or removed one. Call `setDevices` again. */
  refresh?(): void;
  /** What can be added. `area` is the room it's in according to the device, `about` a few words to recognize it. */
  find?(): Promise<{ id: string; name: string; kind?: string; area?: string; about?: string }[]>;
  /** Throws a UserError if this part, typed in by hand, doesn't exist. */
  check?(part: Part): Promise<void>;
  /** With `parts.outputs` or `parts.behind`: what devices can be connected to, how to send a code that isn't saved yet, and how to learn one. */
  outputs?(): Promise<{ id: string; link: 'ir' | 'serial' | 'relay'; name: string; oneWay?: boolean }[]>;
  send?(part: any, code: string): Promise<void>;
  learn?(): Promise<string>;
  stopLearning?(): void;
  /**
   * For cameras: sends the live picture to one viewer until the function it returns is called. `stills` are JPEG pictures.
   * `videoFeed` and `stillsFeed` in server/lib/camera-feed.js do the work.
   */
  watch?(nativeId: string, quality: 'small' | 'sharp' | 'stills', viewer: { start(codec: string, first: Uint8Array): void; data(bytes: Uint8Array, key: boolean): void; end(error?: any): void }): () => void;
  /**
   * For doors with a speaker and a microphone, with `meta.talk`: opens the sound both ways. Sound is G.711 µ-law, 8000 samples
   * a second, in pieces of any size. `onSound` gets what the door hears, and `say` plays something there. Throw a UserError if it can't.
   */
  talk?(nativeId: string, onSound: (sound: Uint8Array) => void): Promise<{ say(sound: Uint8Array): void; close(): void; done: Promise<void> }>;
  /** For devices with `meta.voice`: whether it listens for this home, its wake words, the one it uses, and what the owner has to do to make it work. */
  voice?(nativeId: string): { on: boolean; words: Named[]; word: string; problem: string };
  setVoice?(nativeId: string, set: { on?: boolean; word?: string }): Promise<void>;
  /**
   * For cameras with `meta.live`: passes a screen's offer (SDP) on to the maker, and resolves to the answer. `speak` switches the door's
   * speaker on, `extend` keeps a short call going, and `close` hangs up. `server/live-call.js` uses it.
   */
  live?(nativeId: string, sdp: string): Promise<any>;
  /** With `network` in the integration: what's on it, letting new devices in for some seconds (0 stops), and removing one. */
  network?: {
    about(): { channel?: number; seconds: number; devices: { id: string; name: string; model: string; state: 'joining' | 'failed' | 'ready' | 'unused' | 'gone'; parts: string[] }[] };
    open(seconds: number): Promise<void>;
    remove(id: string): Promise<void>;
    retry(id: string): Promise<void>;
  };
  /**
   * For speakers with `meta.browse`: a page of what's under `path`, which is the id of an item that can be opened, or empty for the
   * start. `searchBy` is what people can search for there, and `note` is a sentence below the list. Throw a UserError if it can't.
   */
  browse?(nativeId: string, look: { path: string; search: { text: string; by: string } | null; from: number; owner: boolean }): Promise<{
    items: MusicItem[]; more: boolean; searchBy?: Named[]; note?: string;
    /** This service needs someone to sign in on its own page first. The screen asks again until it's gone. `code` is what to type there, if anything. */
    signIn?: { url: string; code: string };
    /** The owner can sign out here, with `signOut`. */
    signOut?: boolean;
  }>;
  signOut?(nativeId: string, what: { path: string }): Promise<void>;
  playItem?(nativeId: string, what: { id: string; how: 'now' | 'next' | 'add' }): Promise<void>;
  /** What's lined up. `now` is the id of the song that's on. */
  queue?(nativeId: string, look: { from: number }): Promise<{ items: MusicItem[]; more: boolean; now?: string | null }>;
  /** Plays or removes one song, or empties the queue. Check that `name` is still at that place. */
  changeQueue?(nativeId: string, what: { id: string; name: string; what: 'play' | 'remove' | 'clear' }): Promise<void>;
  /** Must stop every timer and connection. Also runs when the file is saved again. */
  close(): void | Promise<void>;
}

export interface Integration {
  /** A short name with only letters, numbers and dashes. Different from every other file, and never changed later. */
  type: string;
  name: string;
  category: Category | 'demo';
  /** One sentence about what it's for. */
  blurb?: string;
  /**
   * An online service instead of a device. It has no `setDevices`: it calls `setService` with everything it knows, in the shape of its kind.
   * It's then in Settings, Weather and calendars. `order` puts the easiest choice first, and `source` names where the data is from, if the service asks for that.
   */
  service?: 'weather' | 'calendar';
  order?: number;
  source?: { text: string; url: string };
  /** Something to set up on the device first. */
  note?: string;
  /** Shown before connecting, when something has to be pressed or accepted on the device. */
  pairing?: { title: string; text: string };
  fields?: Field[];
  /** What to remember from the config for the next device of this brand, such as an account. */
  share?: string[];
  /** Ports to look for when searching the home. Needs `probe`. */
  ports?: number[];
  /** Is the device at this address one of ours? Must be quick, and must not change anything on the device. */
  probe?(where: { host: string; port: number }): Promise<(Found & { ask?: string[]; /** When this one belongs somewhere else than the brand, such as a TV among streamers. */ category?: Category }) | null>;
  /** Always treat it as shared equipment: one box for several rooms. */
  shared?: boolean;
  /**
   * For a box that serves several rooms, such as a receiver with zones. People add its parts one by one and give each a room.
   * `word` is what they're called, such as "zone". `kinds` are the types to choose from. `manual` lets people type the number of a part.
   * `outputs` is for adapters that send infrared or serial codes: each part is a device with buttons people teach it. See globalcache.js.
   * `behind` is for a box that has zones and can also send codes to other devices. See atlona.js.
   */
  parts?: { word: string; kinds?: { value: string; name: string }[]; manual?: { label: string; help: string }; outputs?: boolean; behind?: { word: string; kinds: { value: string; name: string }[] } };
  /** It runs a radio network of its own that people add devices to. `word` is its name, such as "Zigbee". See `network` in `Connection`. */
  network?: { word: string };
  /** When the same device is added a second time: which settings to keep. Normally the new ones. */
  again?(old: Config, fresh: Config): Config;
  /** The connection was removed. For devices that only accept one owner at a time, so they can be paired again. */
  forget?(config: Config): Promise<void> | void;
  /** Checks the device is there and returns what to remember, or asks for one more thing, such as a number on a screen. */
  /** `about.owner` says whether an owner is asking: anyone can connect a calendar, but only an owner may point the app at things inside the home. */
  /** `about.near` has the addresses of what's connected already, as a clue to where to search. */
  setup(input: Config, about: { home: Context['home']; owner: boolean; near: string[] }): Promise<Found | { ask: { title: string; text: string; fields: Field[]; /** A page to open first. */ link?: { url: string; name: string }; /** A picture to look at, as a data: address. */ picture?: string } }>;
  connect(ctx: Context): Connection;
}
