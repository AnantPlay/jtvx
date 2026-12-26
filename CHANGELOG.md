# Changelog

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
- DNS fallbacks, startup no longer blocks on the GitHub update check, server output is drained so it can't freeze, and the token store is written atomically.

### Packaging
- Own package `me.champdev.jtvx`, minSdk 23, ~11 MB (arm64-v8a + armeabi-v7a).
- Built with plain Android SDK tools (no Gradle) and a tag-triggered release workflow.
