# Changelog

## 1.2.0
- Choose more than one language, such as Hindi and English. Channels in other languages are left out everywhere: list, channel up and down, and number entry.
- Channels are sorted by language, then category; their numbers stay the same. Up and down stay in, say, Hindi kids until those run out, then go to the next Hindi category.

## 1.1.0
- Phone layout: on a phone, JioTVx now has a touch screen of its own, in portrait and fullscreen. TVs keep the remote layout.
- Channel dial: drag the channel logos under the needle and let go to watch.
- Channel list with what's on now, search by name or number, categories, and swipe up or down on the video to change channel.
- The channel info bar on TV is much shorter: programme now and next share one line, buttons and guide another.
- Fixed: the glow behind the logo at launch ended in a straight line, and the Send OTP button had a strip on each side.
- The app icon now says JioTVx.

## 1.0.2
- The app icon now has JTVx in it.

## 1.0.1
- New JioTVx app icon; 1.0.0 still had the original one.
- In-app updates: when a newer release is out, JioTVx offers to download and install it at launch. 1.0.0 can't do this, so install 1.0.1 by hand once.
- DNS: when a server doesn't answer, the next one is used after 2 seconds. Before, only the first was ever asked.
- The saved login survives a power cut while it is being written, and a damaged file no longer stops the app from starting.

## 1.0.0
First JioTVx release — a reworked Android TV build of JioTV Go (via the jiotvz_exo fork).

### New TV interface
- Category browser with live counts, a language filter, and a favourites list.
- Star button on every channel and an on-screen audio picker.
- Menu bar (Channels, Favourite, Audio, Go to number, Settings) shows on every channel visit, with a ▲▼ / ◀▶ / OK guide.
- Adaptive channel-logo tiles: a dark tile sits behind white logos, a light tile behind dark ones.

### Audio
- Plays the channel's own language automatically.
- Remembers your manual choice per channel by track position, so it sticks even on channels that mislabel their audio (e.g. TravelXP HD).
- A "Preferred audio" setting to override the language everywhere.

### Native playback
- Media3 ExoPlayer with Widevine DRM handled by the TV's own CDM.
- Removed the bundled Shaka/Flowplayer web players and the classic web pages — smaller and faster.

### Security
- HTTPS certificate verification is enabled (the fork had it disabled).
- Stream URLs are sealed with AES-GCM, so a link can no longer be forged or altered to steal your Jio login.
- The local server only answers the app (a random per-launch key) instead of being open to every app and web page on the device.

### Reliability & lifecycle
- Audio stops when you leave the app or the TV sleeps, and resumes to the live edge on return.
- Reopens your last channel on launch.
- Startup no longer waits for the server's own update check, and server output is drained so it can't freeze.

### Packaging
- Own package `me.champdev.jtvx`, minSdk 23, ~11 MB (arm64-v8a + armeabi-v7a).
- Built with plain Android SDK tools (no Gradle) and a tag-triggered release workflow.
