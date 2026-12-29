# Phone layout

**Why:** the app was TV-only. On a phone it was locked to landscape and nothing but the login buttons reacted to touch.

**Approach:** same APK, same page. `tv.js` keeps login, tuning, audio, favourites and settings; `touch.js` + `touch.css` add the phone screens on top.
Rejected: a separate mobile page (duplicates that logic) and native Android screens (a second UI to maintain).

**Portrait:** video on top, then the deck (channel, programme, favourite, audio, fullscreen, dial), then search, categories and the channel list.
**Landscape:** fullscreen video. A tap shows the same deck over the video.

**The dial:** a strip of channel logos under a fixed needle. Drag it and it ticks through the channels in list order (or only the favourites, if picked from there); let go and it plays.
The deck takes its colour from the channel's logo.

**Compact info bars:** the phone deck is two lines plus the dial. The TV bar has now and next on one line, buttons and guide on another.

**Gestures:** swipe up or down on the video changes channel. Back closes a sheet, then leaves fullscreen, then clears the search, then exits.

**TV or phone:** phone means a finger touchscreen and no TV mode. An OK press from a remote switches a wrongly detected TV box to the TV layout for good.

**Not included:** picture-in-picture, background audio, casting, a channel list in landscape.
