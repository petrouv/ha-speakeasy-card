#!/usr/bin/env python3
"""Build the standalone speakeasy-card.js bundle from the src/ and vendor/ modules.

Usage:
    python3 scripts/build.py          # build the bundle and the hls.js file next to it
    python3 scripts/build.py --check  # verify both match src/ and vendor/ (CI)

The build is deliberately primitive: modules are concatenated in SOURCES order,
with only `import ...;` lines and the `export ` prefix of declarations removed.
All card behaviour lives in src/, not here.

hls.js is not bundled: it is written to its own file in the repository root, hls.light-<version>.min.js
(a license banner, then the vendored ESM build), which the card imports on first use. HACS downloads
every *.js in the root, so the root holds exactly these two files.
"""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTPUT = os.path.join(ROOT_DIR, 'speakeasy-card.js')

VENDOR_DIR = os.path.join(ROOT_DIR, 'vendor')
VENDOR_MANIFEST = os.path.join(VENDOR_DIR, 'vendor.json')

# hls.js: the vendored ESM build and its LICENSE (one npm package version), and the root file made of them.
# src/hls-player.js names that file in HLS_JS_FILE; the build checks the name instead of rewriting it.
HLS_JS_VENDOR = 'hls.light.min.mjs'
HLS_JS_LICENSE = 'hls.js.LICENSE'
HLS_JS_SOURCE = 'src/hls-player.js'
HLS_JS_FILE_RE = re.compile(r"^const HLS_JS_FILE = '([^'\n]*)';", re.MULTILINE)
HLS_JS_URL = 'https://github.com/video-dev/hls.js'
# ...and README.md names that file (and the version) for manual installs
README = 'README.md'
README_HLS_JS_FILE_RE = re.compile(r'hls\.light-\d[^\s`/]*?\.min\.js')
README_HLS_JS_VERSION_RE = re.compile(r'hls\.js (\d+\.\d+\.\d+)')
SOURCE_MAP_RE = re.compile(rb'\n//# sourceMappingURL=[^\n]*\n?\Z')

# Order matters: dependencies before dependents.
# vendor/ holds unmodified upstream copies (see vendor/vendor.json, scripts/vendor.py).
SOURCES = [
    'vendor/digital-ptz.js',
    'vendor/video-rtc.js',
    'src/video-rtc-ext.js',
    'src/hls-player.js',
    'src/iframe-embed.js',
    'src/speakeasy-card.js',
]

HEADER = """/**
 * Speakeasy — doorbell, intercom and camera card for Home Assistant
 * https://github.com/petrouv/ha-speakeasy-card
 *
 * WebRTC video with push-to-talk two-way audio,
 * HD/SD/LD stream switching, live stream stats and mobile-friendly controls.
 *
 * Includes code from:
 *   - go2rtc video-rtc.js by AlexxIT (MIT) - https://github.com/AlexxIT/go2rtc
 *   - WebRTC Camera by AlexxIT (MIT)       - https://github.com/AlexxIT/WebRTC
 *   - pan-zoom-controller by dbuezas, via WebRTC Camera - https://github.com/dbuezas/pan-zoom-controller
 *   See NOTICE for the copyright and license notices.
 * Loads hls.js (Apache-2.0, https://github.com/video-dev/hls.js) for some `hls` streams and go2rtc's
 * `mode: hls` in Chromium and Firefox, from the hls.light-<version>.min.js file next to this one, which
 * carries its own license notice.
 *
 * GENERATED FILE - do not edit by hand. Edit src/ and run scripts/build.py.
 */
"""

IMPORT_RE = re.compile(r'^import\s[^\n]*;[ \t]*\n?', re.MULTILINE)
EXPORT_RE = re.compile(r'^export\s+(?=(?:class|const|let|var|function|async)\b)', re.MULTILINE)
MODULE_SYNTAX_RE = re.compile(r'^\s*(import|export)\b', re.MULTILINE)


def fail(message):
    print(f'ERROR: {message}', file=sys.stderr)
    sys.exit(1)


def strip_module_syntax(name, code):
    code = IMPORT_RE.sub('', code)
    code = EXPORT_RE.sub('', code)
    leftover = MODULE_SYNTAX_RE.search(code)
    if leftover:
        line = code.count('\n', 0, leftover.start()) + 1
        fail(f'{name}:{line}: unsupported module syntax left after stripping')
    return code.rstrip('\n') + '\n'


def vendor_source(entry):
    """Short name of a manifest entry's upstream source: a GitHub commit or an npm package version."""
    if 'npm' in entry:
        return f'npm {entry["npm"]}@{entry["version"]}'
    return f'{entry["repo"]}@{entry["commit"][:7]}'


def check_vendor():
    """Every vendor/ file matches its sha256 in the manifest, i.e. was not edited by hand.
    Returns the manifest."""
    with open(VENDOR_MANIFEST, 'r', encoding='utf-8') as f:
        manifest = json.load(f)
    for name, entry in manifest.items():
        path = os.path.join(VENDOR_DIR, name)
        if not os.path.isfile(path):
            fail(f'vendored file not found: vendor/{name}; run scripts/vendor.py update {name}')
        with open(path, 'rb') as f:
            digest = hashlib.sha256(f.read()).hexdigest()
        if digest != entry['sha256']:
            fail(
                f'vendor/{name} differs from {vendor_source(entry)}; '
                f'do not edit vendored files - run scripts/vendor.py update {name}'
            )
    return manifest


def hls_js_name(manifest):
    """File name of the root hls.js file: the version is in it, so an hls.js update is a new URL for every cache
    (HACS and /local serve files with a month of max-age, and the card's ?hacstag does not reach this file)."""
    for name in (HLS_JS_VENDOR, HLS_JS_LICENSE):
        if name not in manifest:
            fail(f'vendor/vendor.json has no {name}')
    version = manifest[HLS_JS_VENDOR]['version']
    if manifest[HLS_JS_LICENSE]['version'] != version:
        fail(f'vendor/{HLS_JS_LICENSE} and vendor/{HLS_JS_VENDOR} are from different hls.js versions; '
             f'run scripts/vendor.py update {HLS_JS_VENDOR}')
    return f'hls.light-{version}.min.js'


def check_hls_js_name(name):
    """src/hls-player.js imports the file this build writes."""
    with open(os.path.join(ROOT_DIR, HLS_JS_SOURCE), 'r', encoding='utf-8') as f:
        match = HLS_JS_FILE_RE.search(f.read())
    if not match:
        fail(f"{HLS_JS_SOURCE} has no `const HLS_JS_FILE = '...';`")
    if match.group(1) != name:
        fail(f"{HLS_JS_SOURCE} loads {match.group(1)}, but vendor/ has {name}: set HLS_JS_FILE = '{name}'")


def check_readme_hls_js(name, version):
    """README.md tells manual installers which hls.js file to copy: every file name and `hls.js <version>` it
    writes out must be the current one (a placeholder like hls.light-<version>.min.js is not checked)."""
    with open(os.path.join(ROOT_DIR, README), 'r', encoding='utf-8') as f:
        text = f.read()
    stale = sorted({m for m in README_HLS_JS_FILE_RE.findall(text) if m != name}
                   | {f'hls.js {v}' for v in README_HLS_JS_VERSION_RE.findall(text) if v != version})
    if stale:
        fail(f'{README} names {", ".join(stale)}, but vendor/ has {name}: update it')


def build_hls_js(manifest):
    """The root hls.js file: a banner with the upstream LICENSE (HACS ships only *.js files, so a LICENSE file
    would never reach users), then the vendored build without its sourceMappingURL comment (no .map is shipped;
    the comment would only cost a 404 in devtools)."""
    entry = manifest[HLS_JS_VENDOR]
    with open(os.path.join(VENDOR_DIR, HLS_JS_LICENSE), 'r', encoding='utf-8') as f:
        license_text = f.read().strip('\n')
    if '*/' in license_text:
        fail(f'vendor/{HLS_JS_LICENSE} contains */, which would end the banner comment')
    with open(os.path.join(VENDOR_DIR, HLS_JS_VENDOR), 'rb') as f:
        code = SOURCE_MAP_RE.sub(b'\n', f.read())
    lines = [
        f'/*! hls.js {entry["version"]} | {entry["license"]} | {HLS_JS_URL}',
        f' * License: {HLS_JS_URL}/blob/v{entry["version"]}/LICENSE',
        ' *',
        *[(' * ' + line).rstrip() for line in license_text.split('\n')],
        ' *',
        f' * {vendor_source(entry)}, {entry["path"]}, unmodified except for the removed sourceMappingURL comment.',
        ' * GENERATED FILE - do not edit by hand. Loaded by speakeasy-card.js; written by its scripts/build.py.',
        ' */',
        '',
    ]
    return '\n'.join(lines).encode('utf-8') + code


def root_scripts():
    """The *.js files in the repository root: HACS downloads each of them."""
    return sorted(name for name in os.listdir(ROOT_DIR)
                  if name.endswith('.js') and os.path.isfile(os.path.join(ROOT_DIR, name)))


# Upstream code that the overrides in src/video-rtc-ext.js rely on.
# If a snippet is gone after scripts/vendor.py update, upstream changed that spot:
# review the matching override (it may no longer be needed).
UPSTREAM_CONTRACT = {
    'vendor/video-rtc.js': [
        # onmse() is pinned whole: VideoRTCExt.onmse() wraps the 'mse' handler it registers, so any change to it
        # must be carried over by hand. The wrapper reads that handler from this.onmessage right after
        # super.onmse() (upstream registers it there, not once the MediaSource opens) and hands it every message:
        # - a codec the browser refuses goes to upstream's `fail`, which closes the socket it captured (a reconnect
        #   that gets the same answer, for good). For that one synchronous call the card shadows close() on that
        #   socket (this.ws: the captured one) with its own, which notes the refusal, and takes MSE out on the open
        #   socket (fallBackFromMse('codec')). It works only while the refusal reaches `fail` as a synchronous throw
        #   of VideoMSE.addSourceBuffer() (pinned below) and `fail` closes the captured socket synchronously (else
        #   the refusal loops again), and while nothing else in the handler or in VideoMSE.addSourceBuffer() closes
        #   it (the card would take such a close for a refusal: MSE out where upstream reconnects). Should go2rtc
        #   offer a hook for its MSE errors, the shadow can go
        # - watchMseMedia() starts MEDIA_START_TIMEOUT on that answer. fallBackFromMse() clears mseCodecs, which the
        #   handler sets before the SourceBuffer exists and which only ranks MSE against WebRTC in onpcvideo() (an
        #   MSE out must not win over a connection that plays), and nulls this.ondata: upstream's MSE stops once
        #   this.ondata is not its own handler (isCurrent, in the SourceBuffer's 'error' and 'updateend' listeners,
        #   both pinned below), and its socket listener skips binary data without one
        '    onmse() {\n'
        '        const ws = this.ws;\n'
        '        const active = () => this.ws === ws && ws.readyState === WebSocket.OPEN;\n'
        '        const fail = e => {\n'
        '            if (!active()) return;\n'
        '            console.warn(e);\n'
        '            ws.close();\n'
        '        };\n'
        '        const mse = new VideoMSE(this.video, {\n'
        '            isActive: active,\n'
        '            isCurrent: handler => this.ondata === handler,\n'
        "            onOpen: () => this.send({type: 'mse', value: this.codecs(VideoMSE.isTypeSupported)}),\n"
        '            onError: fail,\n'
        '        });\n'
        '\n'
        '        this.play();\n'
        "        this.mseCodecs = '';\n"
        '\n'
        "        this.onmessage['mse'] = msg => {\n"
        '            // The server replies with the negotiated MP4 MIME type and codecs.\n'
        "            if (msg.type !== 'mse' || !active() || !mse.isOpen) return;\n"
        '\n'
        '            this.mseCodecs = msg.value;\n'
        '\n'
        '            try {\n'
        '                mse.addSourceBuffer(msg.value);\n'
        '                this.ondata = mse.appendBuffer;\n'
        '            } catch (e) {\n'
        '                fail(e);\n'
        '            }\n'
        '        };\n'
        '    }\n',
        # VideoMSE.addSourceBuffer(), the handler's call (onmse() above), through its 'error' listener: the card's
        # shadow of close() relies on a codec the browser refuses throwing out of it synchronously (no catch of its
        # own around MediaSource.addSourceBuffer()), on nothing in it calling onError (`fail`) while the handler
        # runs, and on its 'error' listener checking isCurrent: once fallBackFromMse() nulls this.ondata, an append
        # still in flight that fails must not close the socket the mjpeg fallback goes on using. Any change to it
        # must be carried over by hand
        '    addSourceBuffer(mimeType) {\n'
        '        const sb = this.mediaSource.addSourceBuffer(mimeType);\n'
        '        // In segments mode, MSE uses timestamps from the fMP4 fragments.\n'
        "        sb.mode = 'segments';\n"
        '        this.sourceBuffer = sb;\n'
        '\n'
        "        // Safari's native controls show a live label for an unbounded stream.\n"
        '        if (this.webkit) this.mediaSource.duration = Infinity;\n'
        '\n'
        '        // Asynchronous parser errors also require a fresh MSE session.\n'
        "        sb.addEventListener('error', () => {\n"
        '            // The MediaSource may already be closed after a parser error.\n'
        '            if (this.isActive() && this.isCurrent(this.appendBuffer)) {\n'
        "                this.onError('MSE SourceBuffer error');\n"
        '            }\n'
        '        });\n',
        "            if (this.mseCodecs.includes('hvc1.')) msePriority += 0x230;\n"
        "            if (this.mseCodecs.includes('avc1.')) msePriority += 0x210;\n"
        "            if (this.mseCodecs.includes('mp4a.')) msePriority += 0x101;\n",
        '            } else if (this.ondata) {\n'
        '                this.ondata(ev.data);\n'
        '            }\n',
        # why the card has no guard on upstream's SourceBuffer: its 'updateend' listener returns while the
        # MediaSource is not open, before it reads `sb.buffered`, which throws once the SourceBuffer is removed with
        # its MediaSource (the element took another source, or Chrome closed it on a media error). Should this check
        # go, or isOpen mean anything else, the card needs a guard of its own there
        '            if (!this.isActive() || !this.isOpen || sb.updating || !this.isCurrent(this.appendBuffer))'
        ' return;\n',
        "        return this.mediaSource.readyState === 'open';\n",
        # ...and the mjpeg fallback for MSE (startMjpegFallback('mse')) follows upstream's gate: MSE is the first
        # mode onopen() starts whenever it starts at all
        "            modes.push('mse');\n"
        '            this.onmse();\n',
        # oninit(): upstream's listener is suppressed via visibilityCheck = false. bindObservers() installs its
        # own, which starts the stream on a return only while `visible` (not for an element out of view, or
        # created in a hidden tab with the IntersectionObserver's first report still to come), so the whole block
        # is pinned: any change to it must be carried over by hand
        "        if ('hidden' in document && this.visibilityCheck) {\n"
        "            document.addEventListener('visibilitychange', () => {\n"
        '                if (document.hidden) {\n'
        '                    this.disconnectedCallback();\n'
        '                } else if (this.isConnected) {\n'
        '                    this.connectedCallback();\n'
        '                }\n'
        '            });\n'
        '        }\n',
        # oninit(): upstream's IntersectionObserver is suppressed via visibilityThreshold = 0;
        # bindObservers() installs a copy of it, so the whole block is pinned: any change to it
        # must be carried over by hand
        "        if ('IntersectionObserver' in window && this.visibilityThreshold) {\n"
        '            const observer = new IntersectionObserver(entries => {\n'
        '                entries.forEach(entry => {\n'
        '                    if (!entry.isIntersecting) {\n'
        '                        this.disconnectedCallback();\n'
        '                    } else if (this.isConnected) {\n'
        '                        this.connectedCallback();\n'
        '                    }\n'
        '                });\n'
        '            }, {threshold: this.visibilityThreshold});\n'
        '            observer.observe(this);\n'
        '        }\n',
        # connectedCallback() is replaced entirely (same steps; its seek to the live edge
        # moved to resumePlayhead(), and both it and its play() are skipped for a user's pause; an element that is
        # not `visible` (a hidden tab, out of view, the IntersectionObserver's first report still to come) neither
        # plays nor connects), so the whole upstream body is pinned: any change to it must be carried over by hand
        '    connectedCallback() {\n'
        '        if (this.disconnectTID) {\n'
        '            clearTimeout(this.disconnectTID);\n'
        '            this.disconnectTID = 0;\n'
        '        }\n'
        '\n'
        '        // because video autopause on disconnected from DOM\n'
        '        if (this.video) {\n'
        '            const seek = this.video.seekable;\n'
        '            if (seek.length > 0) {\n'
        '                this.video.currentTime = seek.end(seek.length - 1);\n'
        '            }\n'
        '            this.play();\n'
        '        } else {\n'
        '            this.oninit();\n'
        '        }\n'
        '\n'
        '        this.onconnect();\n'
        '    }\n',
        # play() is replaced entirely (it mutes only on NotAllowedError as upstream does; on top of it nothing plays
        # while the user has paused: userPaused, also before the muted retry; a refused muted retry is recorded:
        # autoplayRefused; an AbortError of the first play() is not logged, its other refusals go to console.debug,
        # while the muted retry logs every refusal through console.warn as upstream does), so the whole upstream
        # body is pinned, its comment lines included: any change to it must be carried over by hand
        '    play() {\n'
        '        this.video.play().catch(er => {\n'
        '            // The HTML spec requires NotAllowedError when autoplay is blocked.\n'
        '            // Some browsers (e.g. older Safari versions) may return AbortError,\n'
        '            // which can also indicate interrupted playback or a source change.\n'
        "            if (!this.video.muted && er.name === 'NotAllowedError') {\n"
        '                this.video.muted = true;\n'
        '                this.video.play().catch(er => {\n'
        '                    console.warn(er);\n'
        '                });\n'
        '            } else {\n'
        '                console.warn(er);\n'
        '            }\n'
        '        });\n'
        '    }\n',
        # a user's pause holds through reconnects only because upstream starts playback through
        # this.play() (the gate in VideoRTCExt.play()): onmse() right after `new VideoMSE(...)` (pinned whole above),
        # whose constructor attaches the MediaSource (a play() before that would be aborted by the load, and the
        # override does not log an AbortError of its first play()), onpcvideo() when WebRTC wins (onhls() is pinned
        # whole below);
        # PLAY_CALLS checks that upstream starts it nowhere else
        '                this.video.srcObject = stream;\n'
        '                this.play();\n',
        # disconnectedCallback() is replaced entirely, the timers are the same
        # (and a removed `background` element is stopped too, which upstream skips)
        'this.disconnectTID = setTimeout(() => {',
        'this.reconnectTID = setTimeout(() => {',
        # the card's playIntended takes onmjpeg() / onmp4() for go2rtc's poster modes (frames drawn into the
        # poster, the <video> never plays), chosen in onopen() or, for mjpeg, on a later error of the first mode.
        # Both are replaced entirely (same steps without `this.video.controls = false`: the element's own controls
        # are the card's `ui` choice), so the whole upstream bodies are pinned: any change to them must be carried
        # over by hand
        '    onmjpeg() {\n'
        '        this.ondata = data => {\n'
        '            this.video.controls = false;\n'
        "            this.video.poster = 'data:image/jpeg;base64,' + VideoRTC.btoa(data);\n"
        '        };\n'
        '\n'
        "        this.send({type: 'mjpeg'});\n"
        '    }\n',
        '    onmp4() {\n'
        '        /** @type {HTMLCanvasElement} **/\n'
        "        const canvas = document.createElement('canvas');\n"
        '        /** @type {CanvasRenderingContext2D} */\n'
        '        let context;\n'
        '\n'
        '        /** @type {HTMLVideoElement} */\n'
        "        const video2 = document.createElement('video');\n"
        '        video2.autoplay = true;\n'
        '        video2.playsInline = true;\n'
        '        video2.muted = true;\n'
        '\n'
        "        video2.addEventListener('loadeddata', () => {\n"
        '            if (!context) {\n'
        '                canvas.width = video2.videoWidth;\n'
        '                canvas.height = video2.videoHeight;\n'
        "                context = canvas.getContext('2d');\n"
        '            }\n'
        '\n'
        '            context.drawImage(video2, 0, 0, canvas.width, canvas.height);\n'
        '\n'
        '            this.video.controls = false;\n'
        "            this.video.poster = canvas.toDataURL('image/jpeg');\n"
        '        });\n'
        '\n'
        '        this.ondata = data => {\n'
        "            video2.src = 'data:video/mp4;base64,' + VideoRTC.btoa(data);\n"
        '        };\n'
        '\n'
        "        this.send({type: 'mp4', value: this.codecs(type => this.video.canPlayType(type))});\n"
        '    }\n',
        '            this.onmp4();\n',
        # ...mp4 only where neither MSE nor HLS was chosen: go2rtc v1.7.0 and later answer the mp4 request with a
        # message of type `mse`, as they answer MSE's (before v1.7.0, of type `mp4`), so SpeakeasyCard.answerBadge()
        # takes an `mse` answer on a socket that asked for mp4 for mp4's, and VideoRTCExt.onmp4() arms its first-frame
        # wait on it (watchPosterMedia()). Should upstream ask one socket for both, the two answers could no longer be
        # told apart
        "        } else if (this.mode.includes('mp4')) {\n"
        "            modes.push('mp4');\n",
        '                    this.onmjpeg();\n',
        '                this.onmjpeg();\n',
        # codecs(): the card's onmp4() and onhls() copies call upstream's, with the video's canPlayType wrapped in an
        # arrow as upstream's onmp4() does (a bare method throws there: Illegal invocation; check_codecs_calls())
        '    codecs(isSupported) {\n',
        # createOffer() is replaced entirely; upstream requests the microphone here
        'async createOffer(pc) {',
        'this.createOffer(pc).then(offer => {',
        # onpcvideo(): when MSE wins, upstream closes the pc and clears this.pc
        'onpcvideo(video2) {',
        # VideoRTCExt.watchPeerMedia(): upstream hands a connected peer connection to the video only on the first
        # 'loadeddata' of its tracks (onpcvideo()), which leaves pcState CONNECTING until then; played it is OPEN
        # (pinned below), lost to MSE it is dropped. One still CONNECTING MEDIA_START_TIMEOUT after 'connected'
        # brought no frame; VideoRTCExt.receivesMedia() reads the same filter: without such a track the connection
        # never plays (watchPeerMedia() does not wait on it, onclose() drops it beside MSE/HLS/mp4/mjpeg). The
        # listener acts only for this.pc: VideoRTCExt.onwebrtc()'s own listener, bound after it, tells upstream's
        # drop of the connection by this.pc no longer being it (endDroppedTalk(), fallBackFromWebRTC()), and a
        # connection dropped before its first frame never plays
        '            if (this.pc !== pc) return;\n'
        "            if (pc.connectionState === 'connected') {\n"
        '                const tracks = pc.getTransceivers()\n'
        "                    .filter(tr => tr.currentDirection === 'recvonly') // skip inactive\n"
        '                    .map(tr => tr.receiver.track);\n'
        '                /** @type {HTMLVideoElement} */\n'
        "                const video2 = document.createElement('video');\n"
        "                video2.addEventListener('loadeddata', () => {\n"
        '                    if (this.pc === pc) this.onpcvideo(video2);\n'
        '                    else video2.srcObject = null;\n'
        '                }, {once: true});\n'
        '                video2.srcObject = new MediaStream(tracks);\n',
        # ...and stops its senders' tracks, a talk's among them, with no 'ended' event: VideoRTCExt.onpcvideo() ends
        # that talk (endDroppedTalk(): the microphone released, a pause the talk put off applied). Where go2rtc's
        # socket was lost before that frame and upstream's reconnect has fired (onclose(), pinned below: wsState
        # CONNECTING, this.ws null, reconnectTID cleared) and found the connection there, it connects anew: nothing
        # else would
        '            } else {\n'
        '                this.pcState = WebSocket.CLOSED;\n'
        '                if (this.pc) {\n'
        '                    this.pc.getSenders().forEach(sender => {\n'
        '                        if (sender.track) sender.track.stop();\n'
        '                    });\n'
        '                    this.pc.close();\n'
        '                    this.pc = null;\n'
        '                }\n'
        '            }\n',
        # onpcvideo(): when WebRTC wins, upstream closes go2rtc's WebSocket and clears this.ws. VideoRTCExt.onwebrtc()'s
        # connectionstatechange listener and its ICE_START_TIMEOUT check tell a WebRTC that played (and is lost later:
        # upstream's reconnect) from one that failed before it played (fallBackFromWebRTC(), onwebrtcfail(): a final
        # error) only by that socket being gone, and VideoRTCExt.onclose() counts on a connecting pc playing without it.
        # VideoRTCExt.onpcvideo() tells the win by pcState OPEN and clears mjpegNext then
        '            if (rtcPriority >= msePriority) {\n'
        '                this.video.playbackRate = 1;\n'
        '                this.video.srcObject = stream;\n'
        '                this.play();\n'
        '\n'
        '                this.pcState = WebSocket.OPEN;\n'
        '\n'
        '                this.wsState = WebSocket.CLOSED;\n'
        '                if (this.ws) {\n'
        '                    this.ws.close();\n'
        '                    this.ws = null;\n'
        '                }\n'
        '            } else {\n',
        # VideoRTCExt.onwebrtc() (onwebrtcfail): a peer connection that fails or is lost is dropped here (this.pc =
        # null; the only place upstream drops one from its own listener) and closed before our listener runs, and the
        # onconnect() that follows does nothing while go2rtc's WebSocket stays open: before it played, WebRTC is out
        # of the attempt, which the card counts as it does go2rtc's 'webrtc/offer' error. Its senders' tracks are
        # stopped first, a talk's among them, with no 'ended' event: our listener ends that talk, before play or
        # after (endDroppedTalk(): the microphone released, a pause the talk put off applied)
        "            } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {\n"
        '                // release the microphone, a new one is requested on reconnect\n'
        '                pc.getSenders().forEach(sender => {\n'
        '                    if (sender.track) sender.track.stop();\n'
        '                });\n'
        '                pc.close(); // stop next events\n'
        '\n'
        '                this.pcState = WebSocket.CLOSED;\n'
        '                this.pc = null;\n'
        '\n'
        '                this.onconnect();\n'
        '            }\n',
        # onhls() is replaced entirely (same steps; the playback moved to playHlsPlaylist(), the base
        # URL to hlsBaseURL(), which keeps upstream's result but cuts at the `/ws` path segment, not at
        # the first '/ws' of the string), so the whole upstream body is pinned: any change to it must be
        # carried over by hand
        '    onhls() {\n'
        "        this.onmessage['hls'] = msg => {\n"
        "            if (msg.type !== 'hls') return;\n"
        '\n'
        "            const url = 'http' + this.wsURL.substring(2, this.wsURL.indexOf('/ws')) + '/hls/';\n"
        "            const playlist = msg.value.replace('hls/', url);\n"
        "            this.video.src = 'data:application/vnd.apple.mpegurl;base64,' + btoa(playlist);\n"
        '            this.play();\n'
        '        };\n'
        '\n'
        "        this.send({type: 'hls', value: this.codecs(type => this.video.canPlayType(type))});\n"
        '    }\n',
        # onopen(): go2rtc HLS is chosen only where the browser claims native HLS (Chromium 14x+
        # too); the card plays it through HlsPlayer, which still falls back to hls.js there.
        # VideoRTCExt.onopen() makes canPlayType claim it for this call where the browser has no
        # HLS of its own (Firefox) and MSE is not chosen, which the mse branch before it decides
        "if (this.mode.includes('mse') && ('MediaSource' in window || 'ManagedMediaSource' in window)) {",
        "} else if (this.mode.includes('hls') && this.video.canPlayType('application/vnd.apple.mpegurl')) {",
        # ...and returns it among the modes it started: SpeakeasyCard counts it as trying (`_pendingModes`) until the
        # HLS player's final error takes it out (endGo2rtcHls), which starts the mjpeg fallback where HLS came first
        # (VideoRTCExt.fallBackFromHls()) or closes a connect with no other mode left
        "            modes.push('hls');\n"
        '            this.onhls();\n',
        # onconnect() is replaced entirely (same steps; an element out of the DOM connects while its video plays
        # on in picture-in-picture: playsDetached), so the whole upstream body is pinned: any change to it must be
        # carried over by hand. Its guards drop the events of a socket that is no longer this.ws, which the card's
        # own closes rely on (renewGo2rtcHls, closeFailedConnect: the reconnect's socket is not orphaned by a late
        # 'close' of the old one)
        '    onconnect() {\n'
        "        if (!this.isConnected || !this.wsURL || this.ws || this.pc) return false;\n"
        '\n'
        '        // CLOSED or CONNECTING => CONNECTING\n'
        '        this.wsState = WebSocket.CONNECTING;\n'
        '\n'
        '        this.connectTS = Date.now();\n'
        '\n'
        '        const ws = this.ws = new WebSocket(this.wsURL);\n'
        "        ws.binaryType = 'arraybuffer';\n"
        "        ws.addEventListener('open', () => {\n"
        '            if (this.ws === ws) this.onopen();\n'
        '        });\n'
        "        ws.addEventListener('close', () => {\n"
        '            if (this.ws === ws) this.onclose();\n'
        '        });\n'
        '\n'
        '        return true;\n'
        '    }\n',
        # onclose() is pinned whole, comments included: VideoRTCExt.onclose() calls it with pcState shown as OPEN
        # for a connection it keeps, so any change to it must be carried over by hand:
        # - it drops every peer connection yet to play and stops its senders' tracks (a talk's microphone).
        #   VideoRTCExt.onclose() drops one whose ICE has not started first, keeping the microphone for the
        #   reconnect's offer, and shows upstream pcState OPEN for this one call where the connection connects or is
        #   connected: it may play or carry a talk on without the socket (SpeakeasyCard's holdForReconnect,
        #   awaitingReconnect, connectNow, bindMediaError and renewGo2rtcHls count on that). It works only while
        #   upstream reads pcState here alone, before it clears this.ws, and acts on nothing else of the connection:
        #   should that change, a connecting WebRTC dies with every socket again, and a talk with it
        # - it reconnects: the card closes the WebSocket itself to get a new go2rtc HLS playlist (renewGo2rtcHls),
        #   relying on VideoRTCExt.onconnect()'s 'close' listener (pinned above with the body it replaces) and on
        #   this reconnect. VideoRTCExt.onclose() drops a peer connection that never started (connectionState 'new')
        #   first, as onconnect()'s `this.pc` gate (pinned above) would refuse it, and so one with nothing to receive
        #   (only the microphone matched) where the socket carried the picture beside it (socketCarriesStream: MSE,
        #   HLS, mp4, mjpeg), which would never end and so block that picture's reconnect for good; one it keeps
        #   (connecting or connected) still blocks it, and connects anew itself when it ends without playing
        #   (watchPeerMedia(), which also drops one kept for a talk once that socket is lost).
        #   SpeakeasyCard.onclose() holds the element when this returns true (holdForReconnect), and connectNow()
        #   replaces this timer: it clears reconnectTID and calls onconnect() itself, so the timer must do no more
        #   than that. The element is left as it was (its MSE source stalls), which is why the card pauses it
        '    onclose() {\n'
        '        if (this.wsState === WebSocket.CLOSED) return false;\n'
        '\n'
        '        // A pending peer connection can no longer receive signaling.\n'
        '        if (this.pc && this.pcState !== WebSocket.OPEN) {\n'
        '            const pc = this.pc;\n'
        '            this.pc = null;\n'
        '            this.pcState = WebSocket.CLOSED;\n'
        '            pc.getSenders().forEach(sender => {\n'
        '                if (sender.track) sender.track.stop();\n'
        '            });\n'
        '            pc.close();\n'
        '        }\n'
        '\n'
        '        // CONNECTING, OPEN => CONNECTING\n'
        '        this.wsState = WebSocket.CONNECTING;\n'
        '        this.ws = null;\n'
        '\n'
        '        // reconnect no more than once every X seconds\n'
        '        const delay = Math.max(this.RECONNECT_TIMEOUT - (Date.now() - this.connectTS), 0);\n'
        '\n'
        '        this.reconnectTID = setTimeout(() => {\n'
        '            this.reconnectTID = 0;\n'
        '            this.onconnect();\n'
        '        }, delay);\n'
        '\n'
        '        return true;\n'
        '    }\n',
        # oninit(): any media 'error' closes the WebSocket (a reconnect). The card keeps Chromium's
        # native HLS off go2rtc's playlist because of it. SpeakeasyCard.bindMediaError() shows such an error of
        # go2rtc's MSE source as final, counting on this close and on onclose()'s reconnect that follows it
        # (closeFailedConnect() leaves that socket unmarked). The reconnect it starts on the browser's own HLS error
        # is cancelled by SpeakeasyCard.endGo2rtcHls() where that was the last engine and the playlist never played,
        # unless `mode` has mjpeg: VideoRTCExt.fallBackFromHls() then keeps it, and it asks for mjpeg alone (mjpegNext).
        # VideoMSE's own errors close the socket themselves (onmse()'s `fail`, pinned above), before a media 'error'
        # or without one
        'if (this.ws) this.ws.close(); // run reconnect for broken MSE stream',
        # onopen() returns the modes it started; an empty list means it asked go2rtc for nothing
        # (VideoRTCExt.onopen() then closes the socket and calls onnomode()). The mjpeg fallback is
        # pushed only when nothing else was chosen, so a mode list with mjpeg never comes back empty
        '        const modes = [];\n',
        "            } else {\n"
        "                modes.push('mjpeg');\n"
        '                this.onmjpeg();\n'
        '            }\n'
        '        }\n'
        '\n'
        '        return modes;\n'
        '    }\n',
        # ondisconnect() is pinned whole: VideoRTCExt.stopTransport() and closePeerConnection() repeat its steps but
        # the last two, to close go2rtc's connection for a user's pause or a connect that failed for good and keep
        # the paused frame, so any change to it must be carried over by hand. It marks the socket CLOSED before
        # closing it, so onclose() starts no reconnect (its check is pinned above with onclose()'s drop of a pending
        # peer connection; after VideoRTCExt.onopen() found no mode, after stopTransport(); VideoRTCExt.onconnect()'s
        # 'close' guard drops it too: this.ws is null by then). It ends by taking the element's source away: a
        # teardown leaves it paused without a 'pause' event, with no source and no media error (the load that
        # `srcObject = null` runs finds nothing to select: NETWORK_EMPTY, at first NETWORK_NO_SOURCE), which the
        # card's play button reads as a stream about to play (playIntended): whatever connects next plays it.
        # SpeakeasyCard.bindMediaError() and replaceFailedSource() skip an element with no source
        '    ondisconnect() {\n'
        '        this.wsState = WebSocket.CLOSED;\n'
        '        if (this.ws) {\n'
        '            this.ws.close();\n'
        '            this.ws = null;\n'
        '        }\n'
        '\n'
        '        this.pcState = WebSocket.CLOSED;\n'
        '        if (this.pc) {\n'
        '            this.pc.getSenders().forEach(sender => {\n'
        '                if (sender.track) sender.track.stop();\n'
        '            });\n'
        '            this.pc.close();\n'
        '            this.pc = null;\n'
        '        }\n'
        '\n'
        "        this.video.removeAttribute('src');\n"
        '        this.video.srcObject = null;\n'
        '    }\n',
        # why a user's pause closes go2rtc's connection (stopForPause()) instead of only pausing the element: MSE
        # leaves a paused video where it is but goes on downloading into it and trims the buffer to about 30 s
        # behind the live edge, so the paused position goes; mjpeg and mp4 replace the poster with every frame.
        # Should upstream stop downloading for a paused video, the stop may no longer be needed
        '        const cutoff = Math.max(end - 30, Math.min(end, video.currentTime) - 15);\n',
        '        this.mediaSource.setLiveSeekableRange(start, end);\n'
        '        if (video.paused || video.seeking) return;\n',
        # VideoRTCExt.bindLiveCatchUp() moves a video that plays again to the live edge only when it trails it by
        # more than MSE_RESUME_SLACK, and leaves a smaller gap to this catch-up at 1.1x (Chromium, Firefox; WebKit
        # seeks only past 5 s). Should the threshold rise above the slack or the catch-up go, such a video stays
        # behind for good
        '        const gap = end - video.currentTime;\n',
        '        if (gap > 2) {\n'
        '            video.playbackRate = 1.1;\n',
        "            this.video.poster = 'data:image/jpeg;base64,' + VideoRTC.btoa(data);\n",
        "            this.video.poster = canvas.toDataURL('image/jpeg');\n",
        # every message goes to every handler: the card's own ('stream', SpeakeasyCard.onopen) sees go2rtc's
        # 'error', whose badge ends the attempt (streamFailed: play then tries again). The same loop runs that
        # handler after the 'mse' handler on an answer whose codecs the browser refused, and its 'MSE' badge would
        # cover the final error: VideoRTCExt.onmse() takes MSE out in a microtask, once the loop is done
        '                for (const mode in this.onmessage) {\n'
        '                    this.onmessage[mode](msg);\n'
        '                }\n',
        # that error ends the attempt only once no mode is left trying (SpeakeasyCard.noteModeError mirrors
        # these): WebRTC gives up only on its offer's error, and the mjpeg fallback starts on an error of the
        # first mode onopen() started
        "                    if (!msg.value.includes('webrtc/offer')) return;\n",
        "                    if (msg.type !== 'error' || msg.value.indexOf(modes[0]) !== 0) return;\n",
        # VideoRTCExt.onwebrtc() wraps upstream's 'webrtc' handler, which closes the peer connection on its offer's
        # error but keeps it as this.pc (onconnect() then connects nothing; any other error leaves it as it is, so a
        # connect that failed for good drops it too: SpeakeasyCard.closeFailedConnect(),
        # VideoRTCExt.closePeerConnection()), and starts the mjpeg fallback on a
        # connection that fails by itself: upstream starts WebRTC after MSE / HLS / mp4, so it is the first mode only
        # when it is the only one, and the fallback's handler is the one onopen() registers
        "        this.onmessage['webrtc'] = msg => {\n",
        "                case 'error':\n"
        "                    if (!msg.value.includes('webrtc/offer')) return;\n"
        '                    pc.close();\n',
        "        if (this.mode.includes('webrtc') && 'RTCPeerConnection' in window) {\n"
        "            modes.push('webrtc');\n",
        # VideoRTCExt.onwebrtc() reads the new connection from this.pc right after super.onwebrtc(), and onclose()
        # tells one yet to play by pcState CONNECTING: both are set in onwebrtc() itself, not once the offer is ready
        # (in createOffer()'s promise this.pc would still be null there). The offer goes out only while its
        # connection is still this.pc and the socket open: one dropped while createOffer() re-attached a talk's
        # track sends nothing
        '        this.createOffer(pc).then(offer => {\n'
        "            if (this.pc === pc && this.ws && this.ws.readyState === WebSocket.OPEN) {\n"
        "                this.send({type: 'webrtc/offer', value: offer.sdp});\n"
        '            }\n'
        '        });\n'
        '\n'
        '        this.pcState = WebSocket.CONNECTING;\n'
        '        this.pc = pc;\n'
        '    }\n',
        # ...and starts ICE_START_TIMEOUT on go2rtc's answer, which this handler applies to the connection (go2rtc's
        # candidates too, except UDP ones under `webrtc/tcp`: a connection left without any stays 'new')
        "                case 'webrtc/answer':\n"
        "                    pc.setRemoteDescription({type: 'answer', sdp: msg.value}).catch(er => {\n",
        "                    if (this.mode.includes('webrtc/tcp') && msg.value.includes(' udp ')) return;\n",
        "                this.onmessage['mjpeg'] = msg => {\n",
        # VideoRTCExt.fallBackFromHls() starts that fallback for go2rtc's HLS failing in the browser, which go2rtc
        # does not report, through the same handler (startMjpegFallback()); where upstream has closed the socket
        # meanwhile it reads that socket's handler: onopen() replaces the map only for the next socket. The reconnect
        # then runs onopen() with `mode` 'mjpeg' (VideoRTCExt.onopen(), mjpegNext), and upstream starts mjpeg alone
        '        this.ondata = null;\n'
        '        this.onmessage = {};\n',
        "        if (this.mode.includes('mjpeg')) {\n"
        '            if (modes.length) {\n',
        # the card's auth/sign_path retry backs off up to upstream's reconnect delay
        # (scheduleSignRetry); renamed, the delay would be NaN, which setTimeout treats as 0: a busy loop
        'this.RECONNECT_TIMEOUT = ',
    ],
}


def check_upstream_contract():
    """The upstream snippets from UPSTREAM_CONTRACT are still present."""
    for name, snippets in UPSTREAM_CONTRACT.items():
        with open(os.path.join(ROOT_DIR, name), 'r', encoding='utf-8') as f:
            code = f.read()
        for snippet in snippets:
            if snippet not in code:
                fail(f'{name} no longer contains {snippet!r}; review src/video-rtc-ext.js overrides')


# A DOM method handed to VideoRTC.codecs() bare, as `codecs(this.video.canPlayType)` or through a local
# (`codecs(video.canPlayType)`): codecs() calls it without its element, which throws (TypeError: Illegal invocation),
# so the request asks go2rtc for nothing and the modes after it never start. Wrap it as upstream's onmp4() does:
# `codecs(type => this.video.canPlayType(type))`.
CODECS_UNBOUND_RE = re.compile(r'\bcodecs\(\s*[\w$.?]*\bcanPlayType\s*\)')


def codecs_call_problems(code):
    """Lines of `code` that hand codecs() the video's canPlayType unbound, one entry each; empty when none."""
    return [f'line {code.count(chr(10), 0, m.start()) + 1}: {m.group(0)}' for m in CODECS_UNBOUND_RE.finditer(code)]


def check_codecs_calls():
    """No source of the bundle hands codecs() the video's canPlayType unbound (see CODECS_UNBOUND_RE)."""
    for name in SOURCES:
        with open(os.path.join(ROOT_DIR, name), 'r', encoding='utf-8') as f:
            problems = codecs_call_problems(f.read())
        if problems:
            fail(f'{name} hands codecs() the video\'s canPlayType unbound, which throws (Illegal invocation):\n  '
                 + '\n  '.join(problems) + '\nWrap it: codecs(type => this.video.canPlayType(type)) (in vendor/: an '
                 'override in src/video-rtc-ext.js).')


# Every place the bundle's sources may start playback, per file and by the class member each sits in (the outermost
# class's; `<top level>` outside a class body). scripts/play-sites.mjs finds them with a JavaScript parser (acorn,
# vendor/acorn.mjs), so comments, strings, templates and regular expressions are read as the browser reads them:
# each member named `play` (`video.play`, `video?.play`, `video['play']`, `super.play`, HlsPlayer's `this.#play`, a
# call or a reference), `play` taken out by destructuring (`const {play} = video`, a parameter `{play}`), a computed
# name (it may be 'play') called or taken out (`video[name]()`, `(0, video[name])()`, `Reflect.apply(video[name], …)`,
# `const {[name]: start} = video`), `autoplay` as a name or, in any letter case, a word in a string, template or
# regular expression (a property, an attribute in markup, a permission policy), and `.play(` in a string (code run
# from markup). A user's pause holds only because
# each of them goes through VideoRTCExt.play(), which does nothing while userPaused is set, or sits in a method the
# card replaces, or starts something other than the card's <video>. UPSTREAM_CONTRACT only sees snippets that went
# missing, not a new play() next to them: a site added, moved or removed (upstream, or in src/) fails the build
# (check_play_calls()). A SOURCES file without an entry may start playback nowhere. Review the site, then update
# this list (for vendor/, also the list in VideoRTCExt.play()'s JSDoc). Not seen: a name built at run time and passed
# as a string (`Reflect.get(video, 'pl' + 'ay')`, `setAttribute('auto' + 'play', '')`), a computed member stored or
# passed on first and called later (`const start = video[name]; start()`: that needs data flow, and counting every
# such read would list plain lookups like `STRINGS[lang]` as sites) and code run from a string (`new Function`;
# `eval(` fails verify()).
PLAY_CALLS = {
    'vendor/video-rtc.js': [
        # play() itself: replaced by VideoRTCExt.play(), the gate (its body is pinned in UPSTREAM_CONTRACT)
        ('play', 'this.video.play'),
        ('play', 'this.video.play'),
        # connectedCallback(): replaced; it skips play() for a user's pause and while the element is not `visible`
        ('connectedCallback', 'this.play'),
        # onmse() after attaching the MediaSource, onpcvideo() when WebRTC wins: through the gate
        ('onmse', 'this.play'),
        ('onpcvideo', 'this.play'),
        # onhls(): replaced; playHlsPlaylist() plays through this.play(), HlsPlayer through its play callback
        ('onhls', 'this.play'),
        # onmp4(): replaced (VideoRTCExt.onmp4(), same steps); a detached helper video that decodes the mp4 chunks
        # into this.video.poster; it never plays this.video, and the user's pause stops its chunks with the socket
        # (stopForPause())
        ('onmp4', 'autoplay'),
        # onopen(): hands go2rtc's messages to the handlers of the modes (this.onmessage[mode](msg)); none plays
        ('onopen', 'this.onmessage[]'),
        # VideoMSE (a class of its own) starts no playback: it sets the video's source, playbackRate and currentTime
    ],
    'src/video-rtc-ext.js': [
        # onmp4(): upstream's, replaced (same steps): the same detached helper video, never this.video
        ('onmp4', 'autoplay'),
        # the gate itself, and its muted retry
        ('play', 'this.video.play'),
        ('play', 'this.video.play'),
        # the user's play, after it clears userPaused
        ('playByUser', 'this.play'),
        # a return to view, unless the user paused or the element is not `visible` (hidden tab, out of view)
        ('connectedCallback', 'this.play'),
        # go2rtc's HLS the browser's own way (upstream's onhls())
        ('playHlsPlaylist', 'this.play'),
    ],
    'src/speakeasy-card.js': [
        # the card's play(): nothing after a final error or while a restart waits, else the gate
        ('play', 'super.play'),
        # the rest through it: Chrome's pause on unmuting, leaving iOS fullscreen, a closed picture-in-picture
        # window, HlsPlayer's play callback, WebRTC winning over go2rtc's HLS
        ('applyMuted', 'this.play'),
        ('bindNativeFullscreen', 'this.play'),
        ('bindPictureInPicture', 'this.play'),
        ('startHlsPlayer', 'this.play'),
        ('onpcvideo', 'this.play'),
    ],
    'src/hls-player.js': [
        # the card's play callback (startHlsPlayer(): the card's play(), through the gate), kept in #play and
        # called when an attempt may play: not while the user has paused (#playUnlessPaused()), and on hls.js's
        # recovery from a media error
        ('constructor', '.play'),
        ('constructor', 'this.#play'),
        ('#playUnlessPaused', 'this.#play'),
        ('#playHlsJs', 'this.#play'),
    ],
    'src/iframe-embed.js': [
        # the provider frame's permission policy: its own player, never the card's <video> (no pause to keep)
        ('show', 'autoplay'),
    ],
}
PLAY_SITES_JS = os.path.join(ROOT_DIR, 'scripts', 'play-sites.mjs')


def node_path():
    """The node executable: the play-site check and the syntax check run with it."""
    node = shutil.which('node')
    if not node:
        fail('node not found: the build parses the sources with it (PLAY_CALLS) and checks the bundle; install Node.js')
    return node


def play_sites_of(sources):
    """{name: [(method, site, line), ...]} for {name: code}, from scripts/play-sites.mjs (see PLAY_CALLS).
    Fails when a source does not parse."""
    result = subprocess.run([node_path(), PLAY_SITES_JS], input=json.dumps(sources), capture_output=True,
                            text=True, encoding='utf-8')
    if result.returncode != 0:
        fail('the play-site check could not read the sources:\n' + result.stderr.rstrip())
    return {name: [tuple(site) for site in sites] for name, sites in json.loads(result.stdout).items()}


def play_sites(code, name='<code>'):
    """(method, site, line) for each play site in one source (see PLAY_CALLS)."""
    return play_sites_of({name: code})[name]


def site_problems(sites, expected_sites):
    """How `sites` differ from `expected_sites`, one line each; empty when they match."""
    found = Counter((method, site) for method, site, _ in sites)
    expected = Counter(expected_sites)
    problems = []
    for method, site in sorted(found - expected):
        lines = ', '.join(str(n) for m, s, n in sites if (m, s) == (method, site))
        if site in ('this.play', 'super.play'):
            how = 'goes through VideoRTCExt.play()'
        elif site.endswith('[]'):
            how = 'a computed name, called or taken out: check it cannot be play()'
        elif site == 'this.#play':
            how = "HlsPlayer's play callback: check that playing there is right for a paused stream"
        else:
            how = 'bypasses VideoRTCExt.play()'
        problems.append(f'new: {site} in {method}() (line {lines}): {how}')
    for method, site in sorted(expected - found):
        problems.append(f'gone: {site} in {method}() (moved or removed)')
    return problems


def play_call_problems(code, expected_sites):
    """How the play sites in `code` differ from `expected_sites`, one line each; empty when they match."""
    return site_problems(play_sites(code), expected_sites)


def check_play_calls():
    """The bundle's sources start playback only where PLAY_CALLS says (see there)."""
    unknown = sorted(set(PLAY_CALLS) - set(SOURCES))
    if unknown:
        fail(f'PLAY_CALLS in scripts/build.py names files that are not in SOURCES: {", ".join(unknown)}')
    sources = {}
    for name in SOURCES:
        with open(os.path.join(ROOT_DIR, name), 'r', encoding='utf-8') as f:
            sources[name] = f.read()
    for name, sites in play_sites_of(sources).items():
        problems = site_problems(sites, PLAY_CALLS.get(name, []))
        if problems:
            fail(f"{name} starts playback where PLAY_CALLS in scripts/build.py does not expect it; the user's "
                 'pause (VideoRTCExt.play(), userPaused) may no longer hold:\n  ' + '\n  '.join(problems) + '\n'
                 'A direct video.play() or autoplay must go through this.play() (in vendor/: an override in '
                 'src/video-rtc-ext.js); a new this.play() is gated already: check that playing there is right for '
                 'a paused or failed stream. Then update PLAY_CALLS (for vendor/, also the list in '
                 "VideoRTCExt.play()'s JSDoc).")


def build():
    parts = [HEADER]
    for name in SOURCES:
        path = os.path.join(ROOT_DIR, name)
        if not os.path.isfile(path):
            fail(f'source file not found: {path}')
        with open(path, 'r', encoding='utf-8') as f:
            code = f.read()
        parts.append(f'\n// === {os.path.basename(name)} ===\n')
        parts.append(strip_module_syntax(name, code))
    return ''.join(parts)


def verify(bundle):
    """Bundle invariants: our element is registered, the upstream one is not."""
    required = [
        'class VideoRTC extends HTMLElement',
        'class DigitalPTZ',
        'class VideoRTCExt extends VideoRTC',
        'class SpeakeasyCard extends VideoRTCExt',
        "customElements.define('speakeasy-card', SpeakeasyCard);",
    ]
    for snippet in required:
        if snippet not in bundle:
            fail(f'bundle is missing expected code: {snippet!r}')
    forbidden = [
        "customElements.define('webrtc-camera'",  # would clash with the upstream card
        'eval(',
    ]
    for snippet in forbidden:
        if snippet in bundle:
            fail(f'bundle contains forbidden code: {snippet!r}')


def syntax_check(bundle):
    """Syntax check with `node --check`."""
    node = node_path()
    with tempfile.NamedTemporaryFile('w', suffix='.js', encoding='utf-8', delete=False) as tmp:
        tmp.write(bundle)
        tmp_path = tmp.name
    try:
        result = subprocess.run([node, '--check', tmp_path], capture_output=True, text=True)
    finally:
        os.unlink(tmp_path)
    if result.returncode != 0:
        fail('syntax check failed:\n' + result.stderr)


def main(argv):
    check_only = '--check' in argv

    manifest = check_vendor()
    check_upstream_contract()
    check_codecs_calls()
    check_play_calls()
    hls_name = hls_js_name(manifest)
    check_hls_js_name(hls_name)
    check_readme_hls_js(hls_name, manifest[HLS_JS_VENDOR]['version'])
    bundle = build()
    verify(bundle)
    syntax_check(bundle)
    hls_js = build_hls_js(manifest)
    expected = sorted([os.path.basename(OUTPUT), hls_name])
    hls_path = os.path.join(ROOT_DIR, hls_name)

    if check_only:
        if not os.path.isfile(OUTPUT):
            fail(f'{os.path.relpath(OUTPUT, ROOT_DIR)} does not exist; run scripts/build.py')
        with open(OUTPUT, 'r', encoding='utf-8') as f:
            current = f.read()
        if current != bundle:
            fail(f'{os.path.relpath(OUTPUT, ROOT_DIR)} is out of date; run scripts/build.py and commit the result')
        if not os.path.isfile(hls_path):
            fail(f'{hls_name} does not exist; run scripts/build.py and commit the result')
        with open(hls_path, 'rb') as f:
            if f.read() != hls_js:
                fail(f'{hls_name} is out of date; run scripts/build.py and commit the result')
        extra = [name for name in root_scripts() if name not in expected]
        if extra:
            fail(f'unexpected *.js in the repository root (HACS would install it): {", ".join(extra)}')
        print(f'OK: {" and ".join(expected)} are up to date')
        return

    with open(OUTPUT, 'w', encoding='utf-8') as f:
        f.write(bundle)
    print(f'Generated {os.path.relpath(OUTPUT, ROOT_DIR)} ({len(bundle.splitlines())} lines)')
    with open(hls_path, 'wb') as f:
        f.write(hls_js)
    print(f'Generated {hls_name} ({len(hls_js)} bytes)')
    for name in root_scripts():
        if name in expected:
            continue
        if re.fullmatch(r'hls\.light-.*\.min\.js', name):
            os.remove(os.path.join(ROOT_DIR, name))  # the file of a previous hls.js version
            print(f'Removed {name}')
        else:
            print(f'WARNING: unexpected *.js in the repository root (HACS would install it): {name}')


if __name__ == '__main__':
    main(sys.argv[1:])
