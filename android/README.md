# Porchlight for Android

People sign in with their email address, pick a home from the list, and the app connects to it: directly on the home's own Wi-Fi, and through Porchlight Cloud from anywhere else. It never asks for an address. What people use every day is native. Settings, adding devices, activities, automations and everything that changes a page are the home's own web pages (`web/src`), which open inside the app.

Two parts:

**`screens`**: everything people see, in Kotlin with [Compose Multiplatform](https://www.jetbrains.com/compose-multiplatform/). Nothing in `commonMain` may know about Android, so an iPhone app can use the same screens later. It's also built for computers (`jvm`), which guards that and lets the tests draw every screen at any size without a phone.

| File | What it does | On the web |
|---|---|---|
| `App.kt` | The menu, the picture behind a page, moving between pages, messages | `main.jsx`, `backdrop.jsx` |
| `Account.kt` | Signing in and the list of homes. `Subscription` is the one place that decides whether the app opens a home | |
| `PagesOfHome.kt` | Home, rooms, lighting, music, climate, shades, fans, plugs, security, scenes. `isNative` says which pages are native | `home.jsx`, `scenes.jsx` |
| `Bar.kt`, `Items.kt`, `Tiles.kt` | The bar at the bottom, favorites, devices on a page | `bar.jsx`, `live-icons.jsx`, `page-items.jsx`, `summary.js`, `lit.js` |
| `Controls.kt`, `Sheets.kt`, `Parts.kt` | Everything a device can do, what comes up from the bottom, buttons and sliders | `device.jsx`, `wheel.jsx`, `ui.jsx` |
| `Look.kt`, `Words.kt`, `Icons.kt` | Colors, sentences, icons | `styles.css`, `words.js`, `page-choices.js`, `values.js`, `icons.jsx` |
| `Store.kt`, `Home.kt` | What the app knows about the home, and what it asks of it | `client.js` |

A page that exists here and on the web looks and reads the same: change both.

**`app`**: the phone.

| File | What it does |
|---|---|
| `MainActivity.kt` | Opens a home, and switches between native screens and web pages |
| `Route.kt` | Finds the way to a home: every address at once, and the cloud if none of them answers |
| `Tunnel.kt` | The way through the cloud, for the native screens and the web pages alike. What goes through is encrypted for the home |
| `HomeLine.kt` | Talks to the home, and looks for another way when this one is gone |
| `Cloud.kt` | The calls to Porchlight Cloud |
| `Trust.kt` | Accepts the certificate that a home made itself, and only that one |
| `Networks.kt` | Uses the Wi-Fi for a home, also when the phone prefers mobile data because the Wi-Fi has no internet |
| `PhoneSessions.kt` | Being signed in goes along when a home gets another address, and never to another home |
| `Pages.kt` | Shows the web pages, and what a browser would do for them: files, the microphone, full screen, links to elsewhere |
| `Notices.kt`, `PushKeys.kt` | Notifications, also while the app is closed. The home sends them through Google's service, encrypted for this phone |
| `Voice.kt` | The phone's own voice, for the answers of the home |

What web pages can ask of the app is in `Bridge` in `Pages.kt`, and `web/src/native.js` is the only place that calls it. Homes and phones aren't updated at the same time, so never remove something from it or change what it means. For the same reason the native screens skip what they don't know, and nothing here fails on something new or missing in the snapshot.

The app belongs to the subscription. While it's being tested it opens for everyone: `Subscription.CHECKED` in `Account.kt` turns the check on. The web version at home always works.

## Build it

With [Android Studio](https://developer.android.com/studio): open this folder. Without: install JDK 17 or newer and the Android SDK, then run `./gradlew assembleDebug`. With your own copy of Porchlight Cloud, add `-Pcloud=https://…`.

New icons: add their Lucide names to `build-icons.mjs` and run it with Node.

A version for real use has to be signed, always with the same key: phones refuse an update with another one. Put these lines in a `keystore.properties` in this folder, next to the key, or say where that file is with `PORCHLIGHT_KEYSTORE`. Neither may go into Git.

    storeFile=porchlight.keystore
    storePassword=…
    keyAlias=porchlight

Then raise `versionCode` and `versionName` in `app/build.gradle.kts` and run `./gradlew assembleRelease`. The app is in `app/build/outputs/apk/release`.

## Test it

- `./gradlew :screens:jvmTest` draws every screen for a folded phone, a phone, an open fold and a tablet, also with large text. Set `SHOTS` to a folder to look at them. `screens/src/jvmTest/resources/home.json` is a snapshot of the home in `test-home.mjs`.
- `./gradlew :app:testDebugUnitTest` finds the way to a real Porchlight, directly and through a pretend cloud (`test-cloud.mjs`). It needs Node, and `npm ci` in the folder above.
- `./gradlew connectedDebugAndroidTest` tries the whole app on a simulated phone. First run `npm run build` and `node android/test-cloud.mjs`.

GitHub does all of it for every change (`.github/workflows/android.yml`).

The font is [Figtree](https://github.com/erikdkennedy/figtree), see `Figtree-LICENSE.txt`. The icons are from [Lucide](https://lucide.dev) (ISC).
