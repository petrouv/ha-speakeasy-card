# Speakeasy

[![Marketplace](https://img.shields.io/badge/Marketplace-Default-41BDF5.svg)](https://www.home-assistant.io/integrations/marketplace/)
[![GitHub release](https://img.shields.io/github/v/release/petrouv/ha-speakeasy-card)](https://github.com/petrouv/ha-speakeasy-card/releases)
[![Check](https://github.com/petrouv/ha-speakeasy-card/actions/workflows/check.yml/badge.svg)](https://github.com/petrouv/ha-speakeasy-card/actions/workflows/check.yml)

A doorbell, intercom and camera card for Home Assistant: live WebRTC video, push-to-talk microphone and stream quality switching. Built for video doorbells and intercoms with an audio backchannel (Aqara G4, Aqara G400, Reolink Doorbell and similar), but works with any camera served by go2rtc. Without go2rtc, it also plays an HLS playlist straight from a streaming server and shows a video provider's own player (Rutube, VK Video) in a frame.

<p align="center">
  <img src="https://raw.githubusercontent.com/petrouv/ha-speakeasy-card/main/images/doorbell-goose.jpg" alt="Doorbell: a goose at the door, Doorbell and Motion badges, Talk button, HD/SD/LD switch and quick replies" width="300">
  &nbsp;
  <img src="https://raw.githubusercontent.com/petrouv/ha-speakeasy-card/main/images/camera-cat.jpg" alt="Indoor camera without a microphone, dark theme: a cat in IR mode, Pet badge, a recording in progress, PTZ, presets and toggles" width="460">
</p>

## Features

- **Push-to-talk.** The microphone is captured only on **Talk**, on the established connection without renegotiation; **Listen** detaches it. A conversation survives a lost connection to go2rtc, such as a Home Assistant restart (where MSE or HLS carries the picture beside it, the conversation resumes once the connection is back); it ends when the WebRTC connection itself drops. The microphone is released when the connection drops, you leave the page or switch streams. Failures (no HTTPS, permission denied, the camera does not accept audio) are explained in a notification.
- **Quality switching** over the `streams` list, any number of streams, go2rtc and direct ones mixed. Labels come from `name`, defaulting to `HD` / `SD` / `LD`. Hidden for a single stream.
- **Direct streams** without go2rtc: an HLS playlist (`hls`), played by the browser's own HLS or hls.js, or a provider's embedded player (`iframe`). See [Direct streams](#direct-streams-hls-and-iframe).
- **Control bar under the video**, never over the picture: one row, two rows, or a "more" menu for the least needed buttons on the narrowest cards. Its width never changes, so it never reflows. Colours follow the theme. Pause, sound, reconnect, snapshot, recording, stats, picture-in-picture, fullscreen. A pause stops the download: the picture stays on the paused frame, a return to the view or a reconnect loads nothing, and play (or Reload stream, or a stream switch) starts the stream again from live. An HLS recording (a finished playlist) only pauses: play goes on from where it paused, unless the card was out of view or in a hidden tab for 5 s meanwhile: then play starts it over. Exceptions: an HLS stream that Safari or iOS plays with its own HLS player stops loading only by dropping its source, so the paused frame stays as a still picture; with `ui: false`, for a playlist from another site (its frame cannot be kept) and in picture-in-picture it keeps loading while paused instead, and play catches up with live. The browser's own HLS from another site (Chrome's too) loses its paused frame (black, or the `poster`) once the card has been out of view or in a hidden tab for 5 s. A pause while you talk takes effect when the talk ends. Not kept: a pause from media keys, a headset, the media notification or the picture-in-picture window, or one made in iOS fullscreen once you leave it. After an error that ends the stream (go2rtc's own, such as a camera that refuses the connection or an unknown stream, a WebRTC connection that cannot be set up or that brings no picture within 20 s of connecting, video over MSE that brings no picture within 20 s of go2rtc's answer or that the browser cannot decode, mjpeg or mp4 that brings no frame within 20 s of go2rtc's answer, or the last HLS engine failing), also when it comes after the stream has started playing, the button shows play, and pressing it tries again, as Reload stream does. An error of one mode while another still connects (MSE failing while WebRTC negotiates) does not end the stream, nor does a WebRTC connection that cannot be set up or that brings no picture while MSE, HLS or mp4 plays, nor MSE, mp4 or mjpeg that brings no picture while WebRTC still connects, nor a late error of a mode that lost to the one playing; with `mjpeg` in `mode` the card falls back to it. After go2rtc's own error the card closes the connection at once and does not retry by itself: press play, or come back to the card. The same when go2rtc's HLS (`mode: hls`) fails on every engine before it ever played; one that played and then failed asks go2rtc for a new playlist once. With `mjpeg` in `mode` it falls back to mjpeg instead, as for WebRTC: on the same connection, or, where the browser's own HLS failed (Safari, iOS), with the reconnect that follows within 15 s. After an error from Home Assistant's side (the WebRTC Camera integration cannot reach go2rtc), a video error over MSE, or a connection lost while WebRTC was still being set up, go2rtc's player reconnects within 15 s, in any `mode`. When go2rtc's connection drops (a network blip, a go2rtc or Home Assistant restart), an MSE video pauses on its last frame under "Loading" until the card reconnects by itself, and with `ui: false`, one press of play on the video's own controls reconnects at once (the card's own button shows pause meanwhile, so a press there pauses). If Home Assistant still cannot sign the stream's address, the video pauses again on its frame, and the next press asks again. With `ui: false`, tap the badge; after a go2rtc error or a video error over MSE, play on the video's own controls tries again too (after other errors the video has no source left, and Chrome greys that button out).
- **Status tray under the card:** event badges (motion, person, doorbell) and the recording timer. It slides out only while something is going on, red while recording, else in the colour of the first event. With `ui: false` the badges sit over the video, without Record or the timer.
- **No layout jumps.** `aspect_ratio` reserves the height up front; in the Sections view the card spans the full width. Only the status tray changes the height; in a fixed-height Sections slot the video gives way to it.
- **Stream stats:** resolution, FPS, bitrate and RTT for WebRTC; mode and resolution for MSE/HLS, with the engine for HLS.
- **Digital zoom** (wheel, pinch, drag), optional PTZ buttons and service shortcuts.
- **Recording** with the [Speakeasy integration](https://github.com/petrouv/ha-speakeasy), see [Recording](#recording).
- **English and Russian UI**, following the Home Assistant user profile.

## Requirements

- For go2rtc streams (`url`, `entity`), the **[WebRTC Camera](https://github.com/AlexxIT/WebRTC)** integration. The card connects to its `/api/webrtc/ws` endpoint, which proxies the stream from the built-in or an external go2rtc; the go2rtc add-on or Home Assistant's built-in go2rtc alone are not enough. Its `webrtc-camera` card is not used and does not conflict. WebRTC Camera 3.7.0 and later need Speakeasy 0.3.1 or later: they refuse the stream address that earlier versions of the card build (403). They also let a user who is not an administrator open only `entity` streams of `camera.*` entities the user may see; `url` streams, `server` and a go2rtc stream name as `poster` are for administrators (a `camera.*` or `image.*` entity, or a URL, works as `poster` for everyone). A card with only `hls` and `iframe` streams needs neither. While Home Assistant restarts, a card that has lost its go2rtc stream says it is waiting for Home Assistant and keeps trying while it is in view (always, with `background: true`, and while its video plays in picture-in-picture, also after the card left the page): at once when Home Assistant's connection is back, otherwise backing off to every 15 s. It then plays again by itself.
- **HTTPS** (or `localhost`) for the microphone: browsers require it for `getUserMedia`.
- For talking, a go2rtc stream with an audio backchannel. Audio to the camera goes over WebRTC only, hence the default mode `webrtc`.
- A browser with CSS container queries and `color-mix()`: Chrome / Android WebView 111+, Safari / iOS 16.2+, Firefox 113+. The current Home Assistant companion app qualifies.

## Installation

[![Open your Home Assistant instance and open this repository in the Marketplace.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=petrouv&repository=ha-speakeasy-card&category=plugin)

Install "Speakeasy — Doorbell, Intercom & Camera Card" and reload the page. Without the button: in **Settings → Marketplace** (HACS before Home Assistant 2026.11), search the dashboards for "Speakeasy — Doorbell, Intercom & Camera Card". The Marketplace and HACS install both files of the card: `speakeasy-card.js` and `hls.light-1.7.4.min.js` (hls.js, see [below](#hlsjs)).

**Manual.** Copy both `speakeasy-card.js` and `hls.light-1.7.4.min.js` into the same folder, e.g. `<config>/www/`, and add a dashboard resource for the card (Settings → Dashboards → Resources):

[![Open your Home Assistant instance and show your dashboard resources.](https://my.home-assistant.io/badges/lovelace_resources.svg)](https://my.home-assistant.io/redirect/lovelace_resources/)

```yaml
url: /local/speakeasy-card.js?v=0.4.1
type: module
```

Bump `?v=` after every update, otherwise browsers and the app keep the cached copy. The hls.js file needs no resource and no `?v=`: the card loads it from next to itself, and its version is in the name. Without it the card works, but `hls` streams that need hls.js, and go2rtc's `mode: hls` in Chrome and Firefox, fail with "hls.js did not load". After an update that brings a new hls.js, copy the new file and delete the old one.

## Example

```yaml
type: custom:speakeasy-card
aspect_ratio: '3:4'
media: video,audio,microphone
streams:
  - url: intercom_hd
    name: HD
  - url: intercom_sd
    name: SD
  - url: intercom_ld
    name: LD
```

`url` is a go2rtc stream name; a Home Assistant camera `entity` works too. For streams without go2rtc, see [Direct streams](#direct-streams-hls-and-iframe).

A PTZ camera (Tapo Control entities as an example). Camera controls, presets, toggles and **Talk** go into a panel opened by the last toolbar button; the card remembers its state per browser:

```yaml
type: custom:speakeasy-card
entity: camera.kitchen_hd_stream
media: video,audio,microphone
talk: panel
tools: [volume, reconnect, screenshot, record, info, pip, fullscreen]
ptz:
  service: button.press
  position: bar
  data_left: {entity_id: button.kitchen_move_left}
  data_up: {entity_id: button.kitchen_move_up}
  data_down: {entity_id: button.kitchen_move_down}
  data_right: {entity_id: button.kitchen_move_right}
preset: select.kitchen_move_to_preset
toggles:
  - entity: switch.kitchen_privacy
    icon: mdi:eye-off-outline
  - entity: switch.kitchen_auto_track
    icon: mdi:target-account
  - entity: select.kitchen_night_vision_switching
    icon: mdi:weather-night
    name: {en: IR, ru: ИК}
    options:
      auto: {en: Auto, ru: Авто}
      'on': {en: 'On', ru: Вкл}
      'off': {en: 'Off', ru: Выкл}
    on_states: ['on']
```

A doorbell with a privacy switch, a quick reply (a script that plays a message) and event badges:

```yaml
type: custom:speakeasy-card
url: doorbell_hd
media: video,audio,microphone
toggles:
  - entity: switch.doorbell_privacy
    icon: mdi:eye-off-outline
  - entity: script.doorbell_say_one_minute
    name: {en: One minute, ru: Одну минуту}
    icon: mdi:timer-sand
indicators:
  - entity: event.doorbell_ring
    name: {en: Doorbell, ru: Звонок}
    icon: mdi:bell-ring
    color: '#ff9800'
  - entity: binary_sensor.doorbell_motion
    icon: mdi:motion-sensor
```

Labels (`name`, `options`) take a string or a map by language code; the card picks the Home Assistant UI language (any, even one the card's own buttons are not translated into), then `en`, then the first entry. Quote `'on'`, `'off'`, `'On'` and `'Off'`, or YAML reads them as booleans.

## Direct streams: hls and iframe

Two kinds of stream bypass go2rtc: the browser fetches them from the streaming server itself.

- **`hls`**: an HLS playlist (`.m3u8`), an `http(s)://` URL or a path on Home Assistant (`/local/…`). The card plays it in its own video, so most tools work as for go2rtc.
- **`iframe`**: a provider's embedded player, `https://` only. The provider's player has its own controls; the card shows it in a frame.

Each entry, the card itself or one of `streams`, has one source: `url` / `entity`, `hls` or `iframe`. Two of them in one entry, an `iframe` that is not `https://` or an `hls` that is neither http(s) nor a path is a config error. go2rtc and direct streams can be mixed in one `streams` list:

```yaml
type: custom:speakeasy-card
title: Street
streams:
  - hls: https://example.com/live/index.m3u8
    name: HLS
  - iframe: https://rutube.ru/play/embed/<video-id>
    name: Rutube
  - iframe: https://vk.com/video_ext.php?oid=…&id=…&hash=…&autoplay=1&muted=1
    name: VK
  - url: street_cam
    name: Cam
```

| | go2rtc | `hls` | `iframe` |
|---|---|---|---|
| Pause, sound, picture-in-picture, fullscreen, digital zoom | yes | yes | no: the provider's player has its own |
| PTZ buttons over the video (`ptz`) | yes | yes | hidden, so they do not cover the player's controls; with `position: bar` they stay in the camera panel |
| Snapshot | yes; with no frame on screen (none yet, an error), from the server | with hls.js; with the browser's own HLS only for a playlist on Home Assistant's own address; otherwise from the server | from the server, of the card's first go2rtc stream; dimmed without one |
| Stats | yes | engine and resolution | no |
| **Talk** | with `microphone` in `media` and `webrtc` in `mode` | hidden | hidden |
| **Record** | the card's first go2rtc stream, see [Recording](#recording) | the same, from this view too | the same, from this view too |
| Badge | `RTC`, `MSE`, `HLS`… | `NATIVE HLS` or `HLS.JS`: the engine playing | `IFRAME` |

Tools a stream cannot serve are dimmed and disabled, not hidden, so the bar keeps its layout when you switch streams.

**Snapshot** saves the picture on screen as a JPEG file. Where the screen has none to save (no frame yet, an error, a `poster` from a URL, an `iframe` stream, an `hls` stream whose picture the browser does not let the card read), it takes a frame from the server instead: of the go2rtc stream shown, else of the card's first go2rtc stream (the one **Record** records). When that is not the stream on screen, a notification names it ("Snapshot from stream HD"). The WebRTC Camera integration gets the frame from go2rtc, which can take several seconds (a camera that sleeps wakes up for it); the button pulses meanwhile (on the narrowest cards, where it sits in the "more" menu, the "more" button does), and the card gives up after 30 s. Limits of the frame from the server:

- It comes from the integration's own go2rtc, whatever `server` says, so a card with `server` never asks for one: its snapshot saves only the picture on screen.
- With WebRTC Camera 3.7.0 and later, a user who is not an administrator gets a frame only of an `entity` stream (`camera.*`). The card cannot tell in advance: it asks, and says so if the server refuses.

Snapshot is dimmed only where neither way works: on an `iframe` stream, or an `hls` stream the browser does not let the card read, of a card with no go2rtc stream or with `server`. A snapshot that saves nothing says why in a notification: the browser refused the picture (a same-origin playlist whose segments come from elsewhere), the user may not get the frame, the server sent none within 30 s, or there is no frame yet. The file, `snapshot_<UTC date and time>.jpeg`, is saved the way Home Assistant saves a camera snapshot, so the companion app saves it too: Android saves it to Downloads; iOS 17 and later show a download sheet, then the share sheet.

Like go2rtc streams, a direct stream stops 5 s after the card leaves the view or the tab is hidden, and starts again on return; `background: true` keeps it running. A card that loads out of view (below the fold, or less than `intersection` of it visible) starts only once it is scrolled into view. On that stop an `iframe` stream's frame is removed, so the provider's player stops downloading, and it loads afresh on return. A card that loads in a hidden tab (a dashboard opened in a background tab) starts only once the tab is shown, and a return to the tab starts only a card in view. Only a `poster` URL applies to direct streams; a go2rtc stream name as `poster` is not shown for them.

### HLS engines

`hls_engine` sets which engines play an `hls` stream, in order: `native` is the browser's own HLS, `hlsjs` is hls.js. The default `[native, hlsjs]` tries the browser first and falls back to hls.js when it fails. Firefox has no native HLS and goes straight to hls.js. When every engine has failed, the card shows the error; press play (or Reload stream) to try again. With `ui: false` tap the badge instead (on a card with several streams it switches to the next one): Chrome greys out the video's own play button once nothing is left to play. The same holds for go2rtc's `mode: hls`.

- **CORS.** The browser's own HLS needs none, so in Safari, on iOS and in the iOS companion app a public playlist plays without it. hls.js does: the playlists and segments must send `Access-Control-Allow-Origin` for your Home Assistant's address (or `*`). Without it the card says the stream is blocked for this page; in Safari and on iOS, when their own HLS has failed before, it shows that error instead.
- **Chrome.** Recent Chrome (and other Chromium browsers) claims native HLS, but some streams fail in it: MP3 audio in MPEG-TS, 4K with B-frames, quality switches between variants of different profiles. Sometimes the picture just stays black, with no error. So in Chromium a native attempt counts as failed when its video has not played within 8 s of its first data, or has had no data 20 s after playback started (time enough for a slow first segment), and the next engine takes over (only when there is one). For a stream known to fail there, set `hls_engine: hlsjs`.
- **Playlists on Home Assistant.** A playlist on Home Assistant's own address (`/local/…`) is requested with an extra `_=` query parameter on every start. Home Assistant lets browsers cache `/local/` for a month, and a playlist file that points at a provider's tokened, short-lived variant would go stale.
- **Mixed content.** Browsers may block or upgrade `http://` media on an `https://` page: serve the playlist over https where you can.

`hls_engine` applies to go2rtc's HLS (`mode: hls`) too. That is a different thing from the `hls` source: go2rtc remuxes the camera and serves HLS from Home Assistant's own address (so hls.js needs no CORS there). go2rtc's own player picks it only where the browser claims native HLS; the card also picks it where hls.js can play it instead (Firefox), unless `hls_engine` is `native` alone; then Firefox, which has no HLS of its own, shows "HLS is not supported in this browser". Where `mode` also has `mse` and the browser supports it, MSE wins as before. Chromium's own HLS refuses go2rtc's playlist, so in Chromium the card skips `native` for go2rtc unless it is the only engine set.

### hls.js

hls.js 1.7.4 (light build, Apache-2.0) loads only where it is needed: an `hls` stream whose browser has no native HLS or whose native attempt failed, `hls_engine: hlsjs`, or go2rtc's HLS in Chromium and Firefox. It loads from `hls.light-1.7.4.min.js` next to `speakeasy-card.js` on your Home Assistant. Nothing is fetched from a CDN or any other third party. A dashboard that never needs it never downloads the file, and `hls` streams from your own network keep playing without internet access. The Marketplace (and HACS) installs both files; for a manual install, copy both into the same folder. If only the card is there, hls.js fails to load, and only the streams that need it fail.

The light build plays no separate audio rendition (a master playlist with `EXT-X-MEDIA:TYPE=AUDIO,…,URI=…`, common on broadcasters' and CDN live streams) and no subtitles. With hls.js such a stream plays its video silently, without an error and without the volume button; only the browser's own HLS (`native`) plays its sound, where the browser has one that plays the stream.

Home Assistant sets no Content-Security-Policy. If your reverse proxy adds one, allow `'self'` in `script-src` (the hls.js file), `blob:` in `media-src` (hls.js plays through MediaSource from a `blob:` URL), and the streaming servers in `connect-src` (hls.js fetches playlists and segments) and in `media-src` (the browser's own HLS). For go2rtc's HLS (`mode: hls`) also allow `data:` in `connect-src` and `media-src`: go2rtc's playlist reaches the player as a `data:` URL, which neither `'self'` nor `*` covers (its variant and segments come from Home Assistant's own address). hls.js starts no worker.

### Providers

- **Rutube:** `https://rutube.ru/play/embed/<video-id>`. The card starts the player muted through Rutube's embed API. On iOS the player still needs one tap inside it. Rutube's own playlists answer CORS only for rutube.ru, so as an `hls` stream they play only with the browser's own HLS (Safari, iOS), never with hls.js; elsewhere use the `iframe`.
- **VK Video:** `https://vk.com/video_ext.php?oid=…&id=…&hash=…` from VK's embed code, with `&autoplay=1&muted=1` added so it starts by itself, muted. VK may show its own ads and branding inside its player; the card has no control over that.
- Any other provider whose embed page works in a frame can be used the same way, but starts only as the provider's player decides (usually after a tap).
- **YouTube:** `https://www.youtube.com/embed/<video-id>` (or `youtube-nocookie.com`), with `?autoplay=1&mute=1` added so it starts by itself, muted. YouTube's player does not play without knowing which site embeds it ("Error 153"), so for YouTube the frame sends your Home Assistant's origin: its scheme, host name or IP and port (for example `https://ha.example.com:8123`), never the dashboard's path. Google gets that address with every view; there is no way to embed YouTube without it.
- Every other provider gets no referrer, so your Home Assistant's address stays private. A provider that requires one does not play.

## Recording

With the [Speakeasy integration](https://github.com/petrouv/ha-speakeasy) added (**Settings → Devices & services → Add integration**), the toolbar gets a **Record** button without a page reload; removing or disabling the integration hides it the same way. It needs the integration 0.1.0 or newer (0.1.1 recommended) and `record` in `tools` (included by default). Without the integration, or with a version the card does not support, there is no button and the rest of the card works as usual.

- The integration records on the Home Assistant server, from the go2rtc set in the integration: a stream name (`url`, `record_url`) must exist there. A card whose `server` is a different address cannot record (`invalid_source`). Closing the page, switching streams or losing the connection does not stop a recording; a card opened later shows it and can stop it.
- The card records the first go2rtc stream of `streams` (`url` or `entity`; by convention HD), whatever is shown, also while an `hls` or `iframe` stream is on screen. `hls` and `iframe` streams are not on go2rtc: they are skipped and cannot be recorded. `record_url` overrides it. A card with neither has no **Record** button.
- While recording, the button is a red dot and the elapsed time runs in the status tray; a tap stops it.
- Cards (with the control bar) whose first go2rtc stream (`url` exactly, `entity` case-insensitive) and `server` (trailing `/` ignored; no `server` and the address written out count as different) match share one recording on any device. `record_url` is not compared: **Record** joins the running recording whatever `record_url` the card sets. A card with no go2rtc stream records its `record_url` and is matched by it in place of the first go2rtc stream: it shares the recording of cards whose first go2rtc stream `url`, or whose `record_url` in the same situation, is the same, with the same `server`.
- After **Stop** the file is saved to Home Assistant **Media**, in the folder set in the integration options, and downloaded on the device where **Stop** was pressed, the way a snapshot is saved, so the companion app saves it too: Android saves it to Downloads; iOS 17 and later show a download sheet, then the share sheet.
- A recording that ends without **Stop** (low disk space, no data from the camera, the stream ended, an error, Home Assistant stopping, the integration reloaded, disabled or removed) is reported once its file is saved, once per page on every device with a card showing it. A page whose card closed, or whose connection dropped, while the file was being saved reports it later, possibly before knowing whether it was saved. A file that could not be saved, after **Stop** too, is reported as lost, or as kept for the integration to save at its next start. Notices name the camera: the card's `title`, else the camera entity's name, else the go2rtc stream name or the camera address without login, path and query. With no card open nothing is shown; for that, automate on the integration's [`speakeasy_recording_finished`](https://github.com/petrouv/ha-speakeasy#event) event.
- A camera that is asleep or offline cannot be recorded: after a few seconds of retrying, the card says it did not answer.

The file keeps the camera's own video and sound, so the go2rtc stream decides what is recorded; see [Setting up camera streams](https://github.com/petrouv/ha-speakeasy#setting-up-camera-streams).

## Options

| Option | Default | Description |
|---|---|---|
| `url` | — | go2rtc stream name or source URL (`rtsp://…`). One of `url`, `entity`, `hls`, `iframe` or `streams` is required. |
| `entity` | — | Home Assistant camera as the stream source. |
| `hls` | — | HLS playlist played without go2rtc: an `http(s)://` URL or a path on Home Assistant (`/local/…`). See [Direct streams](#direct-streams-hls-and-iframe). |
| `iframe` | — | A provider's embedded player shown in a frame, without go2rtc; `https://` only. See [Direct streams](#direct-streams-hls-and-iframe). |
| `streams` | — | Streams for the quality switch, each with one source (`url` or `entity`, `hls`, or `iframe`), optional `name`, `mode`, `media`, `hls_engine`. The first opens on load. |
| `media` | `video,audio` | What to request: `video`, `audio`, `microphone`. `microphone` adds the **Talk** button. |
| `mode` | `webrtc` | go2rtc technologies to allow, comma-separated: `webrtc`, `mse`, `hls`, `mp4`, `mjpeg` (the order does not matter). Talking works only over `webrtc`; without it **Talk** is hidden. `hls` here is go2rtc's HLS, not the `hls` source. A `mode` with nothing the browser can play shows an error. After any error that ends the stream, play (or Reload stream) tries again. |
| `hls_engine` | `[native, hlsjs]` | For `hls` streams and go2rtc's `mode: hls` (card-wide or per stream): `native` (the browser's own HLS, needs no CORS), `hlsjs` (hls.js, needs CORS on another address), or a list tried in order until one plays. In Chromium a `native` attempt that plays nothing within 8 s of its first data (or gets none within 20 s) counts as failed when another engine follows, and go2rtc's HLS skips `native` unless it is the only engine. See [HLS engines](#hls-engines). |
| `aspect_ratio` | `16:9` | `'16:9'`, `'3:4'`, `'1920x1080'` or a number (`1.5`). Quote it: YAML reads unquoted `16:9` as the number 969; the card recognises common cases, but not all. |
| `muted` | `false` | Start muted. If the browser blocks autoplay with sound, the card falls back to muted by itself. |
| `ui` | `true` | Show the control bar. `false` leaves the video with its own controls and the stream technology badge (RTC, MSE…); with the bar the badge shows only while loading or on error. Over go2rtc's `mjpeg` / `mp4` frames the video has no media of its own, and Chrome greys its controls out there. |
| `title` | — | Text in the status line; also names the camera in recording notices. |
| `poster` | — | Image before the video starts: a URL or path (`/local/…`), or a go2rtc stream name for a camera snapshot (go2rtc streams only). |
| `intersection` | `0.75` | Share of the card that must be visible for the stream to start, also when the dashboard loads: a card further out of view waits until it is scrolled in. `0` starts it always. |
| `background` | `false` | Keep streaming while the card is out of view or the tab is inactive, any kind of stream. Otherwise a stream stops 5 s after that, and a card that loads in a hidden tab or out of view waits until it is shown. A card taken off the page still stops 5 s later, also on a switch to another dashboard view (it reconnects when you come back), unless its video is in picture-in-picture: then it stops 5 s after that window closes. |
| `server` | — | External go2rtc address for the WebRTC Camera integration. **Record** works only if it is the address set in the Speakeasy integration; any other `server` makes recording fail (`invalid_source`). |
| `record_url` | — | What **Record** saves instead of the first go2rtc stream: a go2rtc stream name or source URL. |
| `digital_ptz` | enabled | Digital zoom; `false` disables it. Fine-tuning: `mouse_drag_pan`, `mouse_wheel_zoom`, `mouse_double_click_zoom`, `touch_pinch_zoom`, `touch_drag_pan`, `touch_tap_drag_zoom`, `persist`. |
| `tools` | all | Toolbar buttons, in fixed order: `play`, `volume`, `reconnect`, `screenshot`, `record`, `info`, `pip`, `fullscreen`. Unlisted ones are left out. `record` needs the [Speakeasy integration](https://github.com/petrouv/ha-speakeasy). |
| `talk` | `bar` | Where **Talk** lives (needs `microphone` in `media`): `bar` in the toolbar, `panel` in the camera panel, `false` hidden. |
| `ptz` | — | PTZ buttons: `service` (e.g. `onvif.ptz`), `data_left`, `data_right`, `data_up`, `data_down`, `data_zoom_in`, `data_zoom_out`, `data_home`, `opacity`, `position`. `position: bar` moves them from the video into the camera panel (needs `ui`). |
| `preset` | — | A `select` entity (e.g. camera presets) as a drop-down in the camera panel; choosing calls `select.select_option`. |
| `toggles` | — | Chips in the camera panel: an entity id, or `entity` + `icon` + `name`. Any other entity (`switch`, `light`, `siren`, `input_boolean`…) is toggled (`homeassistant.toggle`) and tinted while `on`. A `select` opens the system picker (`select.select_option`); optional `options` (value → label), `icons` (value → icon), `on_states` (values tinted, default `[on]`). A `script` / `scene` is run and a `button` / `input_button` pressed: these chips are filled, sit in their own top row, tint briefly on tap, and a script stays tinted while it runs. |
| `indicators` | — | Event badges, shown only while active: in the status tray, or over the video with `ui: false`. An entity id, or `entity` + `icon` + `name` + `color` (CSS colour, default red; the first active badge tints the tray unless recording). A `binary_sensor` (or any entity) is active while `on`; an `event` entity for `hold` seconds after its event (default `60`). |
| `shortcuts` | — | Icons over the video: `name`, `icon`, and either `service` + `service_data` or `more_info`. |
| `style` | — | Extra CSS inside the card. Rarely needed. |

`${...}` templates, supported by WebRTC Camera, are intentionally not supported: they were evaluated with `eval`.

## Development

Building the bundle, the source layout and adding a language: see [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

- [go2rtc](https://github.com/AlexxIT/go2rtc) `video-rtc.js` (v1.10.0), the WebRTC/MSE player — AlexxIT, MIT.
- [WebRTC Camera](https://github.com/AlexxIT/WebRTC), the basis of the card and `digital-ptz.js` — AlexxIT, MIT.
- [pan-zoom-controller](https://github.com/dbuezas/pan-zoom-controller), behind the digital zoom — dbuezas; `digital-ptz.js` is taken as distributed with WebRTC Camera.
- [hls.js](https://github.com/video-dev/hls.js), the HLS player for browsers without native HLS — Dailymotion and contributors, Apache-2.0; shipped with its license notice as `hls.light-<version>.min.js`.

MIT license, see [LICENSE](LICENSE). Third-party notices: [NOTICE](NOTICE).
