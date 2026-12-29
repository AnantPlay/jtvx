# JioTVx

An Android TV and phone build of **JioTV Go**: a transparent WebView interface over a native **Media3 ExoPlayer**, driving a bundled JioTV Go server. Reworked UI, native DRM, and a hardened local server.

Built on [developernextdoor/jiotvz_exo](https://github.com/developernextdoor/jiotvz_exo), which is itself a fork of [JioTV Go](https://github.com/jiotv-go/jiotv_go). Thanks to both.

> Unofficial. You sign in with your own Jio mobile number; JioTVx stores nothing off-device.

## Download

Grab the latest `JioTVx-TV.apk` from [Releases](../../releases/latest) and side-load it (`adb install JioTVx-TV.apk`, or a TV file manager / Downloader). Phones use the same file. Android 6 (minSdk 23) or newer. On the TV, you can enter code **3595871** in the Downloader app.

## What's improved over the fork

**Interface**
- Category browser with live counts, a favourites list, and a filter for one or more languages.
- Channels sorted by language, then category; channel up and down follow that order.
- Star button per channel and an on-screen audio picker.
- Menu bar on every channel visit (Channels, Favourite, Audio, Go to number, Settings) with a ▲▼ / ◀▶ / OK guide.
- Adaptive logo tiles — a dark tile behind white logos, a light one behind dark logos, so no logo disappears.

**Phone layout**
- The same APK shows a touch layout on phones: video on top, channel list with what's on now, search and categories.
- Channel dial: drag the logos under the needle and let go to watch. Swiping up or down on the video changes channel too.
- Turn the phone, or tap the fullscreen button, for fullscreen video with the same controls.

**Audio**
- Plays the channel's own language automatically.
- Remembers your manual pick **per channel by track position**, so it sticks even when a channel mislabels its audio (e.g. TravelXP HD).
- "Preferred audio" setting to force a language everywhere.

**Playback**
- Media3 ExoPlayer with Widevine DRM on the TV's own CDM.
- Removed the bundled Shaka/Flowplayer web players and classic web pages — smaller, faster.
- Audio stops when you leave the app or the TV sleeps and resumes to the live edge; reopens your last channel on launch.

**Security**
- HTTPS certificate verification enabled (the fork disabled it).
- Stream URLs sealed with AES-GCM, so links can't be forged or altered to steal your Jio login.
- The local server answers only the app (a random per-launch key), not every app or page on the device.

**Reliability**
- In-app updates from this repo's releases.
- Falls back to the next DNS server when one doesn't answer (the fork only ever asked the first).
- The saved login survives power cuts, and a damaged file no longer stops the app from starting.

**Packaging**
- Own package `me.champdev.jtvx`, ~11 MB (arm64-v8a + armeabi-v7a), Gradle-less build, tag-triggered releases.

## Build

Needs an Android SDK (platform-34 + build-tools), JDK 17+, and Go. Create a signing key once:

```sh
mkdir -p ~/jtvx-keys
keytool -genkeypair -keystore ~/jtvx-keys/jtvx-release.jks -storetype PKCS12 \
  -alias jtvx -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=JioTVx"
printf '%s' 'your-store-password' > ~/jtvx-keys/jtvx-release.pass
```

Then:

```sh
JTVX_KEYS=~/jtvx-keys app/build.sh          # release APK in app/
DEBUG=1 JTVX_KEYS=~/jtvx-keys app/build.sh  # debuggable build for the emulator
```

`app/` is the Android app (one `MainActivity`, Media3 jars in `app/libs`); `src/` is the Go server and the web UI it serves.

## Releasing

Push a tag like `v1.0.1`; the workflow in `.github/workflows/release.yml` builds, signs (from the `KEYSTORE_B64` / `KEYSTORE_PASS` repo secrets) and publishes the APK with the matching `CHANGELOG.md` section as the notes.

## Licence

[CC BY 4.0](LICENSE), inherited from JioTV Go. Keep the attribution above.
