# Porchlight for Android

The app finds the home, keeps someone signed in, and shows the home's own screens (`web/src`). So a new version of Porchlight is on every phone right away, and the app itself only changes when the phone has to do something new. It's written in Kotlin and uses nothing but Android.

| File | What it does |
|---|---|
| `MainActivity.kt` | The list of homes, "Can't reach…", and which of them is on the screen |
| `Finder.kt` | Looks for homes on the Wi-Fi and checks that a home is who it says it is |
| `Trust.kt` | Accepts the certificate that a home made itself, and only that one |
| `Networks.kt` | Uses the Wi-Fi for a home, also when the phone prefers mobile data because the Wi-Fi has no internet |
| `Homes.kt` | The homes on this phone. Being signed in goes along when a home gets another address, and never to another home |
| `Pages.kt` | Shows the pages, and what a browser would do for them: files, the microphone, full screen, links to elsewhere |
| `Voice.kt` | The phone's own voice, for the answers of the home |

What pages can ask of the app is in `Bridge` in `Pages.kt`, and `web/src/native.js` is the only place that calls it. Homes and phones aren't updated at the same time, so never remove something from it or change what it means.

## Build it

With [Android Studio](https://developer.android.com/studio): open this folder. Without: install JDK 17 or newer and the Android SDK, then run `./gradlew assembleDebug`.

A version for real use has to be signed, always with the same key: phones refuse an update with another one. Put these lines in a `keystore.properties` in this folder, next to the key, or say where that file is with `PORCHLIGHT_KEYSTORE`. Neither may go into Git.

    storeFile=porchlight.keystore
    storePassword=…
    keyAlias=porchlight

Then raise `versionCode` and `versionName` in `app/build.gradle.kts` and run `./gradlew assembleRelease`. The app is in `app/build/outputs/apk/release`.

## Test it

- `./gradlew testDebugUnitTest` starts real Porchlights (`test-home.mjs`) and needs Node, and `npm ci` in the folder above. Port 8300 has to be free.
- `./gradlew connectedDebugAndroidTest` tries the whole app on a simulated phone. First run `npm run build` and `node android/test-home.mjs`, which is the home it finds.

GitHub does both for every change (`.github/workflows/android.yml`).

The font is [Figtree](https://github.com/erikdkennedy/figtree), see `Figtree-LICENSE.txt`. The icons are from [Lucide](https://lucide.dev) (ISC).
