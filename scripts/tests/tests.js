/**
 * Browser tests of the card, run by run.py in stand.html (helpers and instruments are defined there).
 * Each test: {run: async t => {...}, options}. t.ok(label, condition, info) records a check; `options` reach
 * run.py: `lang` (the page's Home Assistant language), `hlsjs: 'missing'` (the hls.js file next to the bundle
 * answers 404 until the test calls setHlsJs('ok')), `insecure` (the page runs on a host name that is not a secure
 * context, like Home Assistant on plain http in a LAN), `webkit` (Chrome says it is not Chromium, as Safari would).
 */

const Card = customElements.get('speakeasy-card');
// the order every `hls` stream reported its statuses in, per card: `state:engine`
const onHlsStatus = Card.prototype.onHlsStatus;
Card.prototype.onHlsStatus = function (status) {
    (this.statusLog = this.statusLog || []).push(`${status.state}:${status.engine}`);
    return onHlsStatus.call(this, status);
};

const FRAME = 'https://frame.test/embed/1';
// the `<video>` tools a provider frame cannot serve (VIDEO_TOOLS in the card)
const VIDEO_TOOLS = ['play', 'volume', 'screenshot', 'info', 'pip', 'fullscreen'];

const q = (card, selector) => card.querySelector(selector);   // the card's querySelector looks into its shadow root
const badge = card => q(card, '.mode').innerText;
const statusText = card => q(card, '.status').innerText;
const tool = (card, action) => q(card, `.controls [data-action="${action}"]`);
const frames = card => card.shadowRoot.querySelectorAll('iframe').length + document.querySelectorAll('iframe').length;
const statsOpen = card => !q(card, '.stats-overlay').classList.contains('hidden');
const playIcon = card => q(card, '.play ha-icon').icon;
/** How many times the cards asked Home Assistant to sign go2rtc's address. */
const signs = () => stand.calls.filter(msg => msg.type === 'auth/sign_path').length;
// the badge follows the player's 'playing' event, which a poll of the clock may see a moment before it is handled
const badgeBecomes = (card, text) => until(() => badge(card) === text, 3000);

/**
 * The video plays with this engine, its clock has moved, and the card has had the player's 'playing' for the
 * current attempt. The element alone is not enough: a live stream starts near its live position, so the clock is
 * past 0.2 s with the first frame, and a poll may see that frame before the 'playing' event is handled. Until then
 * the attempt has not played for the player (HlsPlayer's `attempt.played`), and a fatal hls.js error is a failed
 * start (the final error) instead of the recovery or restart the test means.
 */
const playsWith = (card, engine) => card.hlsPlayer && card.hlsPlayer.engine === engine
    && card.video.readyState >= 2 && !card.video.paused && card.video.currentTime > 0.2
    && (card.statusLog || []).at(-1) === `playing:${engine}`;

/**
 * Whether the clock keeps moving: real frames, not a stuck element. Measured from a moment the element plays
 * with data, not from the call: hls.js's media recovery and a restart reload the element (the clock goes to 0)
 * and then seek to the live position, which moves the clock with no frame yet (readyState HAVE_METADATA); a pause
 * there finds nothing for HlsPlayer.suspend() to keep, and the card stops the player.
 */
const advancing = async card => {
    const video = card.video;
    let start = null;
    return until(() => {
        if (video.paused || video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
            start = null;
            return false;
        }
        // a reload or a seek back since the last poll: measure afresh
        if (start === null || video.currentTime < start) start = video.currentTime;
        return video.currentTime > start + 0.5;
    }, 5000);
};

/** Click the stream switcher's button, as a user would. */
const switchTo = (t, card, index) => {
    const button = q(card, `.controls [data-action="stream"][data-index="${index}"]`);
    if (!t.ok(`stream button ${index} exists`, button)) card.selectStream(index);
    else button.click();
};

/** Click the icon inside a tool button: what a pointer on a disabled button may still deliver. */
const clickIcon = (card, action) => {
    tool(card, action).querySelector('ha-icon').dispatchEvent(new MouseEvent('click', {bubbles: true, composed: true}));
};

const check = (t, label, actual, expected) => t.ok(label, JSON.stringify(actual) === JSON.stringify(expected),
    {actual, expected});

/** Paths of the `auth/sign_path` requests for a frame from the server (a snapshot's, or a go2rtc `poster`). */
const posterSigns = () => stand.calls.filter(msg => msg.type === 'auth/sign_path' && msg.path.includes('poster='))
    .map(msg => msg.path);
/** Path and query of every fetch() of the WebRTC Camera integration's address that has been answered. */
const posterFetches = () => performance.getEntriesByType('resource')
    .filter(entry => entry.initiatorType === 'fetch')
    .map(entry => new URL(entry.name))
    .filter(url => url.pathname === '/api/webrtc/ws')
    .map(url => url.pathname + url.search);
/**
 * Watch the cards' fetch() of the WebRTC Camera integration's address from now on: what Resource Timing cannot
 * show, the request's options. Returns `list`, each request as {path, cache, signal, answered} (`signal` the
 * AbortSignal it was given, or null; `answered` set once the response's headers came, its body maybe not yet), and
 * `restore()`, which puts fetch() back.
 */
const watchPosterFetches = () => {
    const list = [];
    const original = window.fetch;
    window.fetch = (resource, init) => {
        const url = new URL(String(resource), location.href);
        const response = original.call(window, resource, init);
        if (url.pathname !== '/api/webrtc/ws') return response;
        const request = {path: url.pathname + url.search, cache: init && init.cache,
            signal: (init && init.signal) || null, answered: false};
        list.push(request);
        return response.then(answer => {
            request.answered = true;
            return answer;
        });
    };
    return {list, restore: () => { window.fetch = original; }};
};
/** The name of a snapshot file. */
const SNAPSHOT_NAME = /^snapshot_\d{8}T\d{6}\.jpeg$/;
/** The blue of the stand's frame from the server (run.py's snapshot fixture), through JPEG. */
const isBlue = pixel => !!pixel && pixel[0] < 60 && pixel[1] < 60 && pixel[2] > 180 && pixel[3] === 255;

/**
 * What a download saved: the file name, the Blob's type, whether its bytes start as a JPEG (FF D8), and the
 * picture's size and centre pixel (null where the browser cannot decode it). Null for a download with no Blob.
 */
const savedFile = async download => {
    if (!download || !download.blob) return null;
    const blob = download.blob;
    const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    let bitmap = null;
    try {
        bitmap = await createImageBitmap(blob);
    } catch (e) {
        // not a picture the browser can decode
    }
    let pixel = null;
    if (bitmap) {
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext('2d');
        context.drawImage(bitmap, 0, 0);
        pixel = [...context.getImageData(bitmap.width >> 1, bitmap.height >> 1, 1, 1).data];
    }
    return {name: download.name, type: blob.type, jpeg: head[0] === 0xFF && head[1] === 0xD8,
        size: bitmap ? `${bitmap.width}x${bitmap.height}` : null, pixel};
};
/** A saved file is the stand's frame from the server, as a snapshot file. */
const isServerFrame = file => !!file && file.jpeg && file.type === 'image/jpeg' && file.size === '160x120'
    && isBlue(file.pixel) && SNAPSHOT_NAME.test(file.name);

/** The centre pixel the video shows now, as [r, g, b, a]: all zero when it draws nothing. */
const centrePixel = video => {
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 2;
    canvas.height = video.videoHeight || 2;
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return [...context.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data];
};
/** The red of redCanvas(), through a lossy codec. */
const isRed = pixel => pixel[0] > 180 && pixel[1] < 80 && pixel[2] < 80 && pixel[3] === 255;

/** A canvas that paints itself red 25 times a second (its capture sends a frame only on a change); stop() ends it. */
const redCanvas = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 48;
    const context = canvas.getContext('2d');
    context.fillStyle = '#f00';
    const paint = setInterval(() => context.fillRect(0, 0, canvas.width, canvas.height), 40);
    const track = canvas.captureStream(25).getVideoTracks()[0];
    return {track, stop: () => {
        clearInterval(paint);
        track.stop();
    }};
};

/**
 * go2rtc's side of the card's last WebRTC offer, in the page: a real peer connection answers it over the stand's
 * socket and sends redCanvas(), so the card shows frames from a real (loopback) connection, and closing the card's
 * side ends their track as with go2rtc. Returns a function that closes the peer.
 * @param {WebSocket} socket the stand's socket the offer went over
 * @param {{talk: boolean, from: Promise}} [options] talk: take the card's microphone channel (a camera with a
 *     backchannel); from: the frames start only once it settles (a picture that comes long after the connection)
 */
const answerOffer = async (socket, {talk = false, from = null} = {}) => {
    const at = wsLog.findLastIndex(msg => msg.type === 'webrtc/offer');
    const painter = redCanvas();
    const peer = new RTCPeerConnection();
    await peer.setRemoteDescription({type: 'offer', sdp: wsLog[at].value});
    for (const transceiver of peer.getTransceivers()) {
        if (transceiver.receiver.track.kind === 'video') {
            transceiver.direction = 'sendonly';
            // a sender without a track sends nothing: the card's track stays silent till then
            if (from) from.then(() => transceiver.sender.replaceTrack(painter.track)).catch(() => {});
            else await transceiver.sender.replaceTrack(painter.track);
        } else {
            // receiving takes the microphone's sendonly channel; the card's recvonly audio ends up inactive
            transceiver.direction = talk ? 'recvonly' : 'inactive';
        }
    }
    // the peer's candidates go after the answer, as go2rtc sends them
    const early = [];
    let answered = false;
    peer.addEventListener('icecandidate', ev => {
        if (!ev.candidate) return;
        const msg = {type: 'webrtc/candidate', value: ev.candidate.candidate};
        if (answered) socket.reply(msg);
        else early.push(msg);
    });
    await peer.setLocalDescription();
    socket.reply({type: 'webrtc/answer', value: peer.localDescription.sdp});
    answered = true;
    early.forEach(msg => socket.reply(msg));
    // the card's candidates, sent over the socket since its offer
    let next = at + 1;
    const forward = setInterval(() => {
        for (; next < wsLog.length; next++) {
            const msg = wsLog[next];
            if (msg.type === 'webrtc/candidate' && msg.value) {
                peer.addIceCandidate({candidate: msg.value, sdpMid: '0'}).catch(() => {});
            }
        }
    }, 20);
    return () => {
        clearInterval(forward);
        peer.close();
        painter.stop();
    };
};

/**
 * What the browser does when ICE finds no path to go2rtc: the card's last offer is answered by an in-page peer whose
 * own candidates are left out, and the only candidate sent is an address nobody answers at (TEST-NET-1), then the end
 * of candidates. Chrome gives up after about 15 s: 'failed', which upstream's listener sees (and closes the
 * connection, so later listeners read 'closed').
 * @param {WebSocket} socket the stand's socket the offer went over
 */
const answerUnreachable = async socket => {
    const offer = wsLog.findLast(msg => msg.type === 'webrtc/offer');
    const peer = new RTCPeerConnection();
    await peer.setRemoteDescription({type: 'offer', sdp: offer.value});
    await peer.setLocalDescription();
    const sdp = peer.localDescription.sdp.split('\r\n')
        .filter(line => !line.startsWith('a=candidate') && !line.startsWith('a=end-of-candidates')).join('\r\n');
    peer.close();
    socket.reply({type: 'webrtc/answer', value: sdp});
    socket.reply({type: 'webrtc/candidate', value: 'candidate:1 1 udp 2130706431 192.0.2.1 50000 typ host'});
    socket.reply({type: 'webrtc/candidate', value: ''});
};

/**
 * go2rtc's answer to the card's last offer with no candidate the card could use (all of them UDP under
 * `webrtc/tcp`, which upstream drops): ICE has nothing to try, and connectionState stays 'new' with no event.
 * @param {WebSocket} socket the stand's socket the offer went over
 */
const answerWithoutCandidates = async socket => {
    const offer = wsLog.findLast(msg => msg.type === 'webrtc/offer');
    const peer = new RTCPeerConnection();
    await peer.setRemoteDescription({type: 'offer', sdp: offer.value});
    await peer.setLocalDescription();
    const sdp = peer.localDescription.sdp.split('\r\n')
        .filter(line => !line.startsWith('a=candidate') && !line.startsWith('a=end-of-candidates')).join('\r\n');
    peer.close();
    socket.reply({type: 'webrtc/answer', value: sdp});
};

/**
 * go2rtc's answer to the card's last offer from a real in-page peer that connects but never sends a frame (a source
 * that sends nothing): its video goes `direction` ('sendonly' without a track: a silent track; 'inactive': refused),
 * its audio as Chrome answers it (a sendonly microphone channel is taken, a recvonly audio refused). Returns a
 * function that closes the peer.
 * @param {WebSocket} socket the stand's socket the offer went over
 * @param {string} [direction] the answer's direction of the video channel
 */
const answerSilent = async (socket, direction = 'sendonly') => {
    const at = wsLog.findLastIndex(msg => msg.type === 'webrtc/offer');
    const peer = new RTCPeerConnection();
    await peer.setRemoteDescription({type: 'offer', sdp: wsLog[at].value});
    for (const transceiver of peer.getTransceivers()) {
        if (transceiver.receiver.track.kind === 'video') transceiver.direction = direction;
    }
    // the peer's candidates go after the answer, as go2rtc sends them
    const early = [];
    let answered = false;
    peer.addEventListener('icecandidate', ev => {
        if (!ev.candidate) return;
        const msg = {type: 'webrtc/candidate', value: ev.candidate.candidate};
        if (answered) socket.reply(msg);
        else early.push(msg);
    });
    await peer.setLocalDescription();
    socket.reply({type: 'webrtc/answer', value: peer.localDescription.sdp});
    answered = true;
    early.forEach(msg => socket.reply(msg));
    // the card's candidates, sent over the socket since its offer
    let next = at + 1;
    const forward = setInterval(() => {
        for (; next < wsLog.length; next++) {
            const msg = wsLog[next];
            if (msg.type === 'webrtc/candidate' && msg.value) {
                peer.addIceCandidate({candidate: msg.value, sdpMid: '0'}).catch(() => {});
            }
        }
    }, 20);
    return () => {
        clearInterval(forward);
        peer.close();
    };
};

/** A peer connection in `state` as upstream's listener sees it, faked: the browser's own takes seconds. */
const peerState = (pc, state) => {
    Object.defineProperty(pc, 'connectionState', {configurable: true, value: state});
    pc.dispatchEvent(new Event('connectionstatechange'));
};

/**
 * The picture-in-picture window's play button: the user's play on the element itself (the card may be out of the
 * DOM). The stand cannot open a real window; the gesture lasts past the 'play' event, which comes in a task of its own.
 */
const playInWindow = card => {
    Object.defineProperty(navigator, 'userActivation', {configurable: true, value: {isActive: true}});
    HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
    setTimeout(() => delete navigator.userActivation, 300);
};

/** How many requests of this type the cards sent go2rtc. */
const asked = type => wsLog.filter(msg => msg.type === type).length;

/**
 * `ms` of redCanvas() recorded as WebM (VP8), in MediaRecorder's chunks of a quarter second: go2rtc's MSE data for
 * the stand.
 */
const redWebm = async (ms = 2000) => {
    const painter = redCanvas();
    const recorder = new MediaRecorder(new MediaStream([painter.track]), {mimeType: 'video/webm; codecs="vp8"'});
    const chunks = [];
    recorder.addEventListener('dataavailable', ev => chunks.push(ev.data));
    const stopped = new Promise(resolve => recorder.addEventListener('stop', resolve));
    recorder.start(250);
    await sleep(ms);
    recorder.stop();
    await stopped;
    painter.stop();
    return Promise.all(chunks.map(chunk => chunk.arrayBuffer()));
};

/**
 * Half a second of redCanvas() recorded as one MP4 file (H.264): a chunk of go2rtc's `mp4` mode for the stand, which
 * upstream's onmp4() decodes in a helper video and draws into the poster. Null where MediaRecorder cannot write MP4.
 */
const redMp4 = async () => {
    const type = 'video/mp4; codecs="avc1.42E01E"';
    if (!MediaRecorder.isTypeSupported(type)) return null;
    const painter = redCanvas();
    const recorder = new MediaRecorder(new MediaStream([painter.track]), {mimeType: type});
    const chunks = [];
    recorder.addEventListener('dataavailable', ev => chunks.push(ev.data));
    const stopped = new Promise(resolve => recorder.addEventListener('stop', resolve));
    recorder.start();
    await sleep(500);
    recorder.stop();
    await stopped;
    painter.stop();
    return new Blob(chunks).arrayBuffer();
};

/** go2rtc's binary message (an mjpeg frame, an mp4 chunk) on the card's socket. */
const sendData = (card, data) => card.ws.dispatchEvent(new MessageEvent('message', {data: data.slice(0)}));

/** The frame the card froze into the video's poster as the stream's source went: its centre pixel, or null. */
const frozenPixel = async card => {
    const poster = card.video.getAttribute('poster') || '';
    if (!poster.startsWith('data:image/jpeg')) return null;
    const image = new Image();
    image.src = poster;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return [...context.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data];
};

window.TESTS = {
    'hls: native engine plays': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'native', muted: true});
            t.ok('plays natively', await until(() => playsWith(card, 'native')), card.statusLog);
            t.ok('clock advances', await advancing(card));
            check(t, 'statuses', card.statusLog.slice(0, 2), ['loading:native', 'playing:native']);
            t.ok('badge NATIVE HLS', await badgeBecomes(card, 'NATIVE HLS'), badge(card));
            t.ok('host attribute hls', card.hasAttribute('hls'));
            t.ok('src is the playlist', card.video.src.includes('/fixtures/live/'), card.video.src);
            t.ok('hls.js never loaded', !hlsjs.loaded);
            t.ok('same-origin native: screenshot enabled', tool(card, 'screenshot').disabled === false);
        },
    },

    'hls: default order keeps native when it shows a picture (watchdog quiet)': {
        run: async t => {
            const card = make({hls: live(), muted: true});
            t.ok('plays natively', await until(() => playsWith(card, 'native')), card.statusLog);
            await sleep(9500);   // past NATIVE_HLS_TIMEOUT (8 s) after playback started
            t.ok('still native after the watchdog', playsWith(card, 'native'), card.statusLog);
            t.ok('no other engine tried', !card.statusLog.some(s => !s.endsWith(':native')), card.statusLog);
            t.ok('hls.js never loaded', !hlsjs.loaded);
        },
    },

    'hls: hls.js engine plays': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('clock advances', await advancing(card));
            check(t, 'statuses', card.statusLog.slice(0, 2), ['loading:hlsjs', 'playing:hlsjs']);
            t.ok('badge HLS.JS', await badgeBecomes(card, 'HLS.JS'), badge(card));
            t.ok('MSE source', card.video.src.startsWith('blob:'), card.video.src);
            t.ok('one hls.js instance', hlsjs.created === 1 && hlsjs.live.size === 1, hlsjs.created);
            // the relative import() resolves next to the bundle (the page is in scripts/tests/), once
            const requests = hlsJsRequests();
            t.ok('hls.js file loaded once, from next to the bundle',
                requests.length === 1 && /^\/hls\.light-\d+\.\d+\.\d+\.min\.js$/.test(requests[0]), requests);
            t.ok('screenshot enabled', tool(card, 'screenshot').disabled === false);
            downloads.length = 0;
            tool(card, 'screenshot').click();
            t.ok('screenshot saved', await until(() => downloads.length === 1, 3000), downloads);
            const file = await savedFile(downloads[0]);
            t.ok('screenshot: the frame as a JPEG file at the stream\'s resolution', file && file.jpeg
                && file.type === 'image/jpeg' && file.size === '320x180' && SNAPSHOT_NAME.test(file.name), file);
            t.ok('screenshot: nothing asked from the server', posterSigns().length === 0, posterSigns());
            card.toggleStats(true);
            await card.updateStats();
            t.ok('stats name the engine', q(card, '.stats-overlay').innerText.startsWith('HLS.JS'),
                q(card, '.stats-overlay').innerText);
        },
    },

    'hls: native error falls back to hls.js': {
        run: async t => {
            const card = make({hls: live('native-refuse'), muted: true});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            check(t, 'statuses', card.statusLog.slice(0, 3), ['loading:native', 'loading:hlsjs', 'playing:hlsjs']);
            t.ok('no error shown', !card.statusLog.some(s => s.startsWith('error')), card.statusLog);
            t.ok('badge HLS.JS', await badgeBecomes(card, 'HLS.JS'), badge(card));
            t.ok('clock advances', await advancing(card));
        },
    },

    'hls: native without data falls back after the watchdog': {
        run: async t => {
            const card = make({hls: live('native-stall'), muted: true});
            const started = Date.now();
            t.ok('native tried first', await until(() => card.statusLog && card.statusLog[0] === 'loading:native'));
            t.ok('hls.js takes over', await until(() => card.hlsPlayer.engine === 'hlsjs', 30000), card.statusLog);
            const waited = Date.now() - started;
            t.ok('after NATIVE_HLS_STARTUP (20 s), not before', waited >= 19500 && waited < 24000, waited);
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('no error shown', !card.statusLog.some(s => s.startsWith('error')), card.statusLog);
        },
    },

    'hls: native with data but no progress falls back after the watchdog': {
        run: async t => {
            const card = make({hls: live(), muted: true});
            // a decoder that gets data and shows nothing: rate 0 keeps the clock still while the video plays
            let dataAt = 0;
            card.video.addEventListener('loadeddata', () => {
                dataAt = Date.now();
                card.video.playbackRate = 0;
            }, {once: true});
            t.ok('native gets data', await until(() => dataAt > 0), card.statusLog);
            t.ok('hls.js takes over', await until(() => card.hlsPlayer.engine === 'hlsjs', 15000), card.statusLog);
            const waited = Date.now() - dataAt;
            t.ok('after NATIVE_HLS_TIMEOUT (8 s) of having data, not before', waited >= 7500 && waited < 11000, waited);
            // the engine switch reloads the element, which puts the rate back to 1
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('no error shown', !card.statusLog.some(s => s.startsWith('error')), card.statusLog);
        },
    },

    'hls: native whose first segment is slow is not dropped': {
        run: async t => {
            const card = make({hls: live('native-slow'), muted: true});
            const started = Date.now();
            t.ok('plays natively', await until(() => playsWith(card, 'native'), 20000), card.statusLog);
            t.ok('after the slow segment (10 s)', Date.now() - started >= 9000, Date.now() - started);
            t.ok('no other engine tried', !card.statusLog.some(s => !s.endsWith(':native')), card.statusLog);
            t.ok('hls.js never loaded', !hlsjs.loaded);
        },
    },

    'hls: native recording keeps its position on a quick return': {
        run: async t => {
            const card = make({hls: `/fixtures/vod/vod-${Date.now()}/index.m3u8`, hls_engine: 'native', muted: true});
            t.ok('plays natively', await until(() => playsWith(card, 'native') && card.video.currentTime > 1.5),
                card.statusLog);
            const position = card.video.currentTime;
            setHidden(true);
            await sleep(100);
            setHidden(false);   // within DISCONNECT_TIMEOUT: connectedCallback, no reconnect
            await sleep(300);
            t.ok('no jump to the end', !card.video.ended && card.video.currentTime < position + 1.5,
                [position, card.video.currentTime, card.video.duration]);
            t.ok('clock advances', await advancing(card));
        },
    },

    'hls: without MSE a native error is shown, and hls.js is not downloaded': {
        run: async t => {
            // iPhones before iOS 17.1: native HLS, no MediaSource / ManagedMediaSource
            const saved = [window.MediaSource, window.ManagedMediaSource];
            window.MediaSource = undefined;
            window.ManagedMediaSource = undefined;
            try {
                const card = make({hls: live('native-refuse'), muted: true});
                t.ok('error shown', await until(() => badge(card) === 'error'), [badge(card), card.statusLog]);
                check(t, 'only native tried', card.statusLog, ['loading:native', 'error:null']);
                t.ok('the native error, not "unsupported"', statusText(card).startsWith('HLS error'), statusText(card));
                t.ok('hls.js not requested', !hlsjs.loaded && hlsJsRequests().length === 0, hlsJsRequests());
            } finally {
                [window.MediaSource, window.ManagedMediaSource] = saved;
            }
        },
    },

    'hls: final error is shown and translated (en -> ru)': {
        options: {lang: 'en'},
        run: async t => {
            const card = make({hls: '/fixtures/missing/index.m3u8', muted: true});
            t.ok('error shown', await until(() => badge(card) === 'error'), [badge(card), card.statusLog]);
            check(t, 'every engine tried', card.statusLog, ['loading:native', 'loading:hlsjs', 'error:null']);
            t.ok('English text, hls.js detail kept', statusText(card) === 'HLS error: manifestLoadError',
                statusText(card));
            t.ok('player still owns the card', card.hlsActive && card.hlsPlayer.engine === null);
            t.ok('screenshot disabled after the final error', tool(card, 'screenshot').disabled === true);
            card.hass = makeHass('ru');
            t.ok('badge follows the language', badge(card) === 'ошибка', badge(card));
            t.ok('text follows the language', statusText(card) === 'Ошибка HLS: manifestLoadError', statusText(card));
        },
    },

    'hls: hls.js that does not load shows its error (ru -> en), a reconnect retries': {
        options: {lang: 'ru', hlsjs: 'missing'},
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('error shown', await until(() => badge(card) === 'ошибка'), [badge(card), card.statusLog]);
            // the browser's own message comes after the translated text: it names the URL that failed
            const detail = /^: Failed to fetch dynamically imported module: .*\/hls\.light-[^/]*\.min\.js$/;
            const shows = text => statusText(card).startsWith(text) && detail.test(statusText(card).slice(text.length));
            t.ok('Russian text, browser detail', shows('Не удалось загрузить hls.js'), statusText(card));
            card.hass = makeHass('en');
            t.ok('English text, browser detail', shows('hls.js did not load'), statusText(card));
            t.ok('no Error: prefix', !/Error:/.test(statusText(card)), statusText(card));
            t.ok('no hls.js', !hlsjs.loaded);
            // the file appears; a reconnect (here: another playlist) asks under another URL, which older browsers
            // need (they remember a failed import() of a URL; current Chrome would ask again anyway)
            await setHlsJs('ok');
            card.setConfig({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('a reconnect plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            const requests = hlsJsRequests();
            t.ok('asked again under another URL', requests.length === 2 && requests[1] === requests[0] + '?retry=1',
                requests);
        },
    },

    'hls: no CORS on another origin is explained': {
        run: async t => {
            const card = make({hls: live('cors', OTHER), hls_engine: 'hlsjs', muted: true});
            t.ok('error shown', await until(() => badge(card) === 'error'), card.statusLog);
            t.ok('CORS advice', statusText(card).startsWith('Stream blocked for this page'), statusText(card));
            t.ok('hls.js detail kept', statusText(card).endsWith(': manifestLoadError'), statusText(card));
        },
    },

    'switching go2rtc -> hls -> iframe -> hls -> go2rtc leaves nothing behind': {
        run: async t => {
            const card = make({streams: [{url: 'cam'}, {hls: live(), hls_engine: 'hlsjs'}, {iframe: FRAME}], muted: true});
            t.ok('go2rtc: socket open', await until(() => openSockets() === 1 && card.wsState === WebSocket.OPEN));
            await sleep(300);
            const base = {video: listeners(card.video), message: listeners(window, 'message')};
            const baseTypes = listenerTypes(card.video);

            switchTo(t, card, 1);
            t.ok('hls: plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('hls: go2rtc socket closed', openSockets() === 0 && !card.ws && !card.pc);
            t.ok('hls: attribute hls only', card.hasAttribute('hls') && !card.hasAttribute('iframe'));
            t.ok('hls: one hls.js instance', hlsjs.live.size === 1, hlsjs.live.size);
            t.ok('hls: no frame', frames(card) === 0);
            const hls = {video: listeners(card.video), types: listenerTypes(card.video)};

            switchTo(t, card, 2);
            t.ok('iframe: frame shown', await until(() => frames(card) === 1 && card.iframeEmbed.active));
            t.ok('iframe: hls.js destroyed', hlsjs.live.size === 0, hlsjs.live.size);
            t.ok('iframe: player stopped', !card.hlsActive);
            t.ok('iframe: attribute iframe only', card.hasAttribute('iframe') && !card.hasAttribute('hls'));
            t.ok('iframe: video has no source', !card.video.getAttribute('src') && !card.video.srcObject,
                card.video.getAttribute('src'));
            check(t, 'iframe: video listeners back to go2rtc', listenerTypes(card.video), baseTypes);
            t.ok('iframe: one message listener', listeners(window, 'message') === base.message + 1,
                [listeners(window, 'message'), base.message]);
            t.ok('iframe: frame address', card.shadowRoot.querySelector('iframe').src === FRAME);

            switchTo(t, card, 1);
            t.ok('hls again: plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('hls again: frame gone', frames(card) === 0 && !card.iframeEmbed.active);
            t.ok('hls again: attribute hls only', card.hasAttribute('hls') && !card.hasAttribute('iframe'));
            t.ok('hls again: one live hls.js of two created', hlsjs.live.size === 1 && hlsjs.created === 2,
                [hlsjs.live.size, hlsjs.created]);
            check(t, 'hls again: same video listeners as the first time', listenerTypes(card.video), hls.types);
            t.ok('hls again: message listener removed', listeners(window, 'message') === base.message);

            switchTo(t, card, 0);
            t.ok('go2rtc again: socket open', await until(() => openSockets() === 1));
            t.ok('go2rtc again: hls.js destroyed', hlsjs.live.size === 0);
            t.ok('go2rtc again: no attributes', !card.hasAttribute('hls') && !card.hasAttribute('iframe'));
            check(t, 'go2rtc again: video listeners as at the start', listenerTypes(card.video), baseTypes);
            t.ok('go2rtc again: total video listeners', listeners(card.video) === base.video);
        },
    },

    'removed card stops hls / iframe / go2rtc after DISCONNECT_TIMEOUT': {
        run: async t => {
            const stage = document.getElementById('stage');
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('hls: plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('stats timer running', !!card._statsInterval);
            t.ok('observers bound', !!card.intersectionObserver && !!card.visibilityHandler);
            card.DISCONNECT_TIMEOUT = 300;
            card.remove();
            await sleep(100);
            t.ok('hls: still on before the timeout', card.hlsActive && hlsjs.live.size === 1);
            await sleep(500);
            t.ok('hls: stopped', !card.hlsActive && hlsjs.live.size === 0, [card.hlsActive, hlsjs.live.size]);
            t.ok('hls: video source dropped', !card.video.getAttribute('src'));
            t.ok('hls: attribute cleared', !card.hasAttribute('hls'));
            t.ok('observers unbound', !card.intersectionObserver && !card.visibilityHandler);
            t.ok('stats timer stopped', !card._statsInterval);
            stage.appendChild(card);
            t.ok('re-attached: plays again', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('re-attached: observers back', !!card.intersectionObserver && !!card.visibilityHandler);
            t.ok('re-attached: stats back', !!card._statsInterval);
            card.remove();

            const messages = listeners(window, 'message');
            const framed = make({iframe: FRAME});
            t.ok('iframe: frame shown', await until(() => frames(framed) === 1));
            t.ok('iframe: message listener added', listeners(window, 'message') === messages + 1);
            framed.DISCONNECT_TIMEOUT = 300;
            framed.remove();
            await sleep(600);
            t.ok('iframe: frame removed', frames(framed) === 0 && !framed.iframeEmbed.active);
            t.ok('iframe: attribute cleared', !framed.hasAttribute('iframe'));
            t.ok('iframe: message listener removed', listeners(window, 'message') === messages);
            t.ok('iframe: observers unbound', !framed.intersectionObserver && !framed.visibilityHandler);

            const go2rtc = make({url: 'cam'});
            t.ok('go2rtc: socket open', await until(() => openSockets() === 1));
            go2rtc.DISCONNECT_TIMEOUT = 300;
            go2rtc.remove();
            await sleep(600);
            t.ok('go2rtc: socket closed', openSockets() === 0 && !go2rtc.ws && !go2rtc.pc);
            t.ok('go2rtc: observers unbound', !go2rtc.intersectionObserver && !go2rtc.visibilityHandler);
        },
    },

    'hidden page stops the stream after the timeout and resumes on return': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            card.DISCONNECT_TIMEOUT = 300;

            setHidden(true);
            await sleep(100);
            setHidden(false);
            await sleep(500);
            t.ok('a short blip keeps the stream', card.hlsActive && hlsjs.created === 1 && hlsjs.live.size === 1,
                [hlsjs.created, hlsjs.live.size]);

            setHidden(true);
            await sleep(100);
            t.ok('still on before the timeout', card.hlsActive);
            await sleep(500);
            t.ok('stopped while hidden', !card.hlsActive && hlsjs.live.size === 0);
            t.ok('observers kept (the card is still on the page)', !!card.visibilityHandler);
            setHidden(false);
            t.ok('resumes on return', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('with a new hls.js instance', hlsjs.created === 2 && hlsjs.live.size === 1);
            card.remove();

            const framed = make({iframe: FRAME});
            // its first report would run connectedCallback and cancel the timer armed by the hidden page
            t.ok('iframe: shown and in view', await until(() => frames(framed) === 1 && framed.intersecting));
            framed.DISCONNECT_TIMEOUT = 300;
            setHidden(true);
            await sleep(600);
            t.ok('iframe: removed while hidden', frames(framed) === 0);
            setHidden(false);
            t.ok('iframe: back on return', await until(() => frames(framed) === 1));
        },
    },

    'a card created in a hidden tab starts only when the tab shows': {
        run: async t => {
            setHidden(true);
            const go2rtc = make({url: 'rtsp://cam/1', mode: 'mse', muted: true});
            const noObserver = make({url: 'rtsp://cam/2', mode: 'mse', muted: true, intersection: 0});
            const hls = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            const framed = make({iframe: FRAME});
            const background = make({hls: live(), hls_engine: 'hlsjs', muted: true, background: true});
            t.ok('background: plays in the hidden tab', await until(() => playsWith(background, 'hlsjs')),
                background.statusLog);
            // past the IntersectionObserver's first report, which the stand delivers in a "hidden" tab too
            await sleep(700);
            t.ok('hidden: nothing signed', signs() === 0, signs());
            t.ok('hidden: no socket', sockets.length === 0, sockets.length);
            t.ok('hidden: no hls.js but the background card\'s', hlsjs.created === 1 && !hls.hlsActive,
                [hlsjs.created, hls.hlsActive]);
            t.ok('hidden: no frame', frames(framed) === 0, frames(framed));
            for (const card of [go2rtc, noObserver, hls, framed, background]) card.DISCONNECT_TIMEOUT = 300;

            setHidden(false);
            t.ok('shown: both go2rtc cards connect', await until(() => openSockets() === 2), sockets.length);
            t.ok('shown: hls plays', await until(() => playsWith(hls, 'hlsjs')), hls.statusLog);
            t.ok('shown: frame', await until(() => frames(framed) === 1));

            // hidden again: the usual stop, as for a card created in a visible tab
            setHidden(true);
            await sleep(700);
            t.ok('hidden again: sockets closed', openSockets() === 0, openSockets());
            t.ok('hidden again: hls stopped, background plays on', !hls.hlsActive && background.hlsActive
                && hlsjs.live.size === 1, [hls.hlsActive, background.hlsActive, hlsjs.live.size]);
            t.ok('hidden again: frame removed', frames(framed) === 0);
        },
    },

    'a card re-attached in a hidden tab does not cancel the hidden stop or start a stopped stream': {
        run: async t => {
            const stage = document.getElementById('stage');
            const other = document.createElement('div');
            document.body.appendChild(other);
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            card.DISCONNECT_TIMEOUT = 300;

            // a re-parent (masonry columns) while the hidden tab's stop is pending
            setHidden(true);
            await sleep(100);
            other.appendChild(card);
            await sleep(600);
            t.ok('moved while hidden: stopped all the same', !card.hlsActive && hlsjs.live.size === 0,
                [card.hlsActive, hlsjs.live.size]);

            // and once stopped: moving it back starts nothing out of sight
            stage.appendChild(card);
            await sleep(600);
            t.ok('moved back while hidden: nothing started', !card.hlsActive && hlsjs.created === 1,
                [card.hlsActive, hlsjs.created]);
            setHidden(false);
            t.ok('shown: plays again', await until(() => playsWith(card, 'hlsjs')), card.statusLog);

            // picture-in-picture: the window is on screen, so a move in a hidden tab keeps it playing
            card.video.dispatchEvent(new Event('enterpictureinpicture'));
            setHidden(true);
            other.appendChild(card);
            await sleep(600);
            t.ok('picture-in-picture: moved while hidden, still playing', card.hlsActive && hlsjs.live.size === 1);
            card.video.dispatchEvent(new Event('leavepictureinpicture'));
            await sleep(600);
            t.ok('window closed in the hidden tab: stopped', !card.hlsActive);
        },
    },

    'showing the tab does not start a card that is out of view': {
        run: async t => {
            const stage = document.getElementById('stage');
            stage.style.marginTop = '5000px';
            setHidden(true);
            const card = make({url: 'rtsp://cam/1', mode: 'mse', muted: true});
            card.DISCONNECT_TIMEOUT = 300;
            t.ok('out of view reported', await until(() => card.intersectionObserver && !card.intersecting
                && card.disconnectTID, 3000));
            setHidden(false);
            await sleep(700);
            t.ok('created hidden, shown out of view: nothing connected', sockets.length === 0 && signs() === 0,
                [sockets.length, signs()]);
            stage.style.marginTop = '0px';
            t.ok('scrolled into view: connects', await until(() => openSockets() === 1), sockets.length);

            // a card the observer stopped out of view stays stopped through a hidden tab
            stage.style.marginTop = '5000px';
            await sleep(800);
            t.ok('scrolled out: stopped', openSockets() === 0, openSockets());
            const before = sockets.length;
            setHidden(true);
            await sleep(100);
            setHidden(false);
            await sleep(500);
            t.ok('tab shown again out of view: nothing connected', sockets.length === before,
                [sockets.length, before]);
        },
    },

    'a card created in a hidden tab waits for the IntersectionObserver\'s first report once shown': {
        run: async t => {
            // Chrome runs the observers with the rendering, which a hidden tab skips: the first report may come
            // only after the tab shows. The stand's observer reports when the test says so
            const observers = [];
            const Real = window.IntersectionObserver;
            window.IntersectionObserver = class {
                constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
                observe(target) { this.targets.push(target); }
                unobserve() {}
                disconnect() { this.targets = []; }
                report(isIntersecting) {
                    this.callback(this.targets.map(target => ({target, isIntersecting})), this);
                }
            };
            try {
                setHidden(true);
                const card = make({url: 'rtsp://cam/1', mode: 'mse', muted: true});
                await sleep(300);
                t.ok('hidden: nothing signed', signs() === 0, signs());
                setHidden(false);
                await sleep(300);
                t.ok('shown, no report yet: nothing signed', signs() === 0, signs());
                t.ok('one observer', observers.length === 1, observers.length);
                observers[0].report(true);
                t.ok('reported in view: connects', await until(() => openSockets() === 1), sockets.length);
                t.ok('once', signs() === 1, signs());
                card.remove();
            } finally {
                window.IntersectionObserver = Real;
            }
        },
    },

    'a card created out of view connects only once it is scrolled into view': {
        run: async t => {
            const stage = document.getElementById('stage');
            stage.style.marginTop = '5000px';
            const go2rtc = make({url: 'rtsp://cam/1', mode: 'mse', muted: true});
            const hls = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            const framed = make({iframe: FRAME});
            const noObserver = make({url: 'rtsp://cam/2', mode: 'mse', muted: true, intersection: 0});
            const background = make({hls: live(), hls_engine: 'hlsjs', muted: true, background: true});
            // the default DISCONNECT_TIMEOUT (5 s): a connect out of view would still be there for the checks below
            t.ok('out of view reported', await until(() => [go2rtc, hls, framed].every(card =>
                card.intersectionObserver && !card.intersecting), 3000));
            t.ok('no observer: connects at once', await until(() => !!noObserver.ws), sockets.length);
            t.ok('background: plays out of view', await until(() => playsWith(background, 'hlsjs')),
                background.statusLog);
            await sleep(300);
            t.ok('out of view: only the card without an observer signed', signs() === 1, signs());
            t.ok('out of view: one socket ever', sockets.length === 1, sockets.length);
            t.ok('out of view: no hls.js but the background card\'s', hlsjs.created === 1 && !hls.hlsActive,
                [hlsjs.created, hls.hlsActive]);
            t.ok('out of view: no frame', frames(framed) === 0, frames(framed));

            stage.style.marginTop = '0px';
            t.ok('scrolled into view: go2rtc connects', await until(() => openSockets() === 2), sockets.length);
            t.ok('scrolled into view: hls plays', await until(() => playsWith(hls, 'hlsjs')), hls.statusLog);
            t.ok('scrolled into view: frame', await until(() => frames(framed) === 1));
            await sleep(600);
            t.ok('in view: nothing stopped', openSockets() === 2 && hls.hlsActive && frames(framed) === 1,
                [openSockets(), hls.hlsActive, frames(framed)]);
        },
    },

    'a card waits for the IntersectionObserver\'s first report before it connects': {
        run: async t => {
            const observers = [];
            const Real = window.IntersectionObserver;
            window.IntersectionObserver = class {
                constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
                observe(target) { this.targets.push(target); }
                unobserve() {}
                disconnect() { this.targets = []; }
                report(isIntersecting) {
                    this.callback(this.targets.map(target => ({target, isIntersecting})), this);
                }
            };
            try {
                const card = make({url: 'rtsp://cam/1', mode: 'mse', muted: true});
                card.DISCONNECT_TIMEOUT = 300;
                await sleep(300);
                t.ok('no report yet: nothing signed', signs() === 0 && sockets.length === 0,
                    [signs(), sockets.length]);
                observers[0].report(false);
                await sleep(600);
                t.ok('reported out of view: nothing signed', signs() === 0 && sockets.length === 0,
                    [signs(), sockets.length]);
                observers[0].report(true);
                t.ok('reported in view: connects', await until(() => openSockets() === 1), sockets.length);
                await sleep(600);
                t.ok('in view: keeps streaming', openSockets() === 1 && signs() === 1, [openSockets(), signs()]);
            } finally {
                window.IntersectionObserver = Real;
            }
        },
    },

    'a card stopped out of view and re-attached out of view starts nothing': {
        run: async t => {
            const stage = document.getElementById('stage');
            const other = document.createElement('div');
            other.style.width = '600px';
            document.body.appendChild(other);
            const card = make({url: 'rtsp://cam/1', mode: 'mse', muted: true});
            card.DISCONNECT_TIMEOUT = 300;
            t.ok('in view: connects', await until(() => openSockets() === 1), sockets.length);
            stage.style.marginTop = '5000px';
            t.ok('scrolled out: stopped', await until(() => openSockets() === 0, 3000), openSockets());
            const before = sockets.length;

            // a re-parent (masonry columns), out of view as before: no threshold crossing reports it
            other.appendChild(card);
            await sleep(700);
            t.ok('re-parented out of view: nothing connected', sockets.length === before && openSockets() === 0,
                [sockets.length, before, openSockets()]);

            // removed long enough to unbind the observers, then back out of view: a new observer's first report
            card.remove();
            await sleep(600);
            t.ok('removed: observers unbound', !card.intersectionObserver);
            stage.appendChild(card);
            await sleep(700);
            t.ok('re-attached out of view: nothing signed', sockets.length === before && signs() === 1,
                [sockets.length, before, signs()]);
            stage.style.marginTop = '0px';
            t.ok('scrolled into view: connects', await until(() => openSockets() === 1), sockets.length);
        },
    },

    'a card waiting to come into view shows no spinner; in view the load shows it': {
        run: async t => {
            const stage = document.getElementById('stage');
            // partly in view, below the default intersection (0.75): out of view for the card
            stage.style.marginTop = (window.innerHeight - 100) + 'px';
            const card = make({url: 'rtsp://cam/1', mode: 'mse', muted: true});
            t.ok('reported below the threshold', await until(() => card.intersectionObserver && !card.intersecting
                && card.disconnectTID, 3000));
            t.ok('waiting: nothing signed', signs() === 0, signs());
            t.ok('waiting: no spinner', q(card, '.spinner').hidden);
            stage.style.marginTop = '0px';
            t.ok('in view: loads under the spinner', await until(() => openSockets() === 1
                && !q(card, '.spinner').hidden, 3000), [openSockets(), q(card, '.spinner').hidden]);
        },
    },

    'live setConfig on a hidden card starts the new source only on return': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            setHidden(true);   // arms the disconnect timer (5 s): the stream plays on until it fires
            await sleep(100);
            t.ok('still on before the timeout', card.hlsActive);
            const next = live('next');
            card.setConfig({hls: next, hls_engine: 'hlsjs', muted: true});
            await sleep(600);   // past reconnect()'s delayed connect
            t.ok('old source stopped', hlsjs.live.size === 0, hlsjs.live.size);
            t.ok('new source not started out of sight', !card.hlsActive, card.statusLog);
            setHidden(false);
            t.ok('new source plays on return', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('from the new playlist', hlsjs.live.size === 1 && [...hlsjs.live][0].url.includes('/next-'),
                [...hlsjs.live].map(h => h.url));
        },
    },

    'record button: any view of a card with a go2rtc stream, none without': {
        run: async t => {
            stand.recorder = true;
            const record = card => tool(card, 'record');
            const known = card => until(() => card._recordInfo !== undefined && card._recordings !== undefined);

            const mixed = make({streams: [{hls: live(), hls_engine: 'hlsjs'}, {url: 'cam'}], muted: true});
            t.ok('hls view: record visible', await until(() => !record(mixed).hidden));
            t.ok('hls view: record enabled', record(mixed).disabled === false);
            record(mixed).click();
            const start = await until(() => stand.calls.find(m => m.type === 'speakeasy/record/start'))
                && stand.calls.find(m => m.type === 'speakeasy/record/start');
            check(t, 'hls view: records the go2rtc stream', start && start.source, {url: 'cam'});
            mixed.remove();

            const framed = make({streams: [{iframe: FRAME}, {url: 'cam2'}]});
            t.ok('iframe view: record visible', await until(() => !record(framed).hidden));
            t.ok('iframe view: record enabled', record(framed).disabled === false);
            framed.remove();

            const none = make({streams: [{hls: live()}, {iframe: FRAME}], muted: true});
            await known(none);
            await sleep(300);
            t.ok('no go2rtc stream: no record button', record(none).hidden === true);
            none.remove();

            const recordUrl = make({hls: live(), record_url: 'rtsp://camera.test/stream', muted: true});
            t.ok('record_url: record visible', await until(() => !record(recordUrl).hidden));
        },
    },

    'record download: Stop saves the file through <a download> in a browser and in the companion apps alike': {
        run: async t => {
            stand.recorder = true;
            const record = card => tool(card, 'record');
            const card = make({url: 'cam', muted: true});
            t.ok('record visible', await until(() => !record(card).hidden));
            // the Speakeasy integration's start and stop, and Home Assistant's media source; `resolvable` false
            // makes resolve_media fail
            let n = 0;
            let resolvable = true;
            const file = id => `cam_${id}.mp4`;
            const folder = 'media-source://media_source/local/recordings/cam/';
            const hass = card.hass;
            const callWS = hass.callWS;
            hass.callWS = msg => {
                if (msg.type === 'speakeasy/record/start') {
                    stand.calls.push(msg);
                    return Promise.resolve({id: `rec${++n}`, source: msg.source, name: 'cam',
                        started_at: new Date().toISOString(), status: 'recording'});
                }
                if (msg.type === 'speakeasy/record/stop') {
                    stand.calls.push(msg);
                    return Promise.resolve({id: msg.recording_id, reason: 'user', filename: file(msg.recording_id),
                        media_content_id: folder + file(msg.recording_id)});
                }
                if (msg.type === 'media_source/resolve_media') {
                    stand.calls.push(msg);
                    if (!resolvable) return Promise.reject({code: 'unknown_media_source', message: 'gone'});
                    const path = msg.media_content_id.slice(folder.length);
                    return Promise.resolve({url: `/media/local/recordings/cam/${path}?authSig=rec`,
                        mime_type: 'video/mp4'});
                }
                return callWS(msg);
            };
            const recordOnce = async label => {
                record(card).click();
                t.ok(`${label}: recording`, await until(() => record(card).dataset.state === 'recording', 3000),
                    record(card).dataset.state);
                record(card).click();
            };
            const saved = id => ({href: `${location.origin}/media/local/recordings/cam/${file(id)}?authSig=rec`,
                name: file(id), blob: null, attached: true});
            const download = i => downloads[i] && {href: downloads[i].href, name: downloads[i].name,
                blob: downloads[i].blob, attached: downloads[i].attached};

            // a browser
            await recordOnce('browser');
            t.ok('browser: saved', await until(() => downloads.length === 1, 3000), [downloads, notices]);
            check(t, 'browser: the address Home Assistant resolved, not fetched into a blob, the link in the document',
                download(0), saved('rec1'));
            const resolve = stand.calls.filter(msg => msg.type === 'media_source/resolve_media');
            t.ok('browser: resolved for an hour', resolve.length === 1 && resolve[0].expires === 3600
                && resolve[0].media_content_id === folder + file('rec1'), resolve);
            t.ok('browser: no notice', notices.length === 0, notices);

            // Home Assistant's Android app (`externalApp`) and its iOS app (`webkit.messageHandlers.externalBus`):
            // the same download, which their web views save; no toast with an "Open" that would save nothing
            window.externalApp = {externalBus() {}};
            await recordOnce('android');
            t.ok('android: saved', await until(() => downloads.length === 2, 3000), [downloads, notices]);
            check(t, 'android: the same download', download(1), saved('rec2'));
            t.ok('android: no notice', notices.length === 0, notices);
            delete window.externalApp;
            window.webkit = {messageHandlers: {externalBus: {postMessage() {}}}};
            await recordOnce('ios');
            t.ok('ios: saved', await until(() => downloads.length === 3, 3000), [downloads, notices]);
            check(t, 'ios: the same download', download(2), saved('rec3'));
            t.ok('ios: no notice', notices.length === 0, notices);

            // no address for it: where the file is, and nothing to click
            resolvable = false;
            await recordOnce('unresolved');
            t.ok('unresolved: where the file is', await until(() => notices.length === 1, 3000), notices);
            check(t, 'unresolved: the notice', notices, [card.t('recordSaved') + file('rec4') + '. '
                + card.t('recordWhere') + 'recordings/cam']);
            t.ok('unresolved: nothing saved', downloads.length === 3, downloads);
            delete window.webkit;
        },
    },

    'talk only on streams that can carry a microphone': {
        run: async t => {
            const card = make({
                streams: [{url: 'cam'}, {hls: live(), hls_engine: 'hlsjs'}, {iframe: FRAME}, {url: 'cam', mode: 'mse'}],
                media: 'video,audio,microphone',
                muted: true,
            });
            const talk = () => q(card, '.talk');
            t.ok('go2rtc webrtc: talk shown', talk().hidden === false);
            switchTo(t, card, 1);
            t.ok('hls: talk hidden', talk().hidden === true);
            switchTo(t, card, 2);
            t.ok('iframe: talk hidden', talk().hidden === true);
            switchTo(t, card, 3);
            t.ok('go2rtc without webrtc: talk hidden', talk().hidden === true);
            switchTo(t, card, 0);
            t.ok('go2rtc webrtc again: talk shown', talk().hidden === false);
        },
    },

    'tools a stream cannot serve are really disabled': {
        run: async t => {
            // `server`: no frame from the server either (see the snapshot tests), so Snapshot is dimmed with the rest
            const card = make({streams: [{iframe: FRAME}, {url: 'cam'}], server: 'http://go2rtc.test:1984',
                muted: true});
            t.ok('frame shown', await until(() => frames(card) === 1));
            for (const action of VIDEO_TOOLS) {
                const button = tool(card, action);
                if (!button) continue;   // a tool the browser cannot offer is removed
                t.ok(`iframe: ${action} disabled`, button.disabled === true);
                button.focus();
                t.ok(`iframe: ${action} cannot take focus`, card.shadowRoot.activeElement !== button);
            }
            t.ok('iframe: reconnect enabled', tool(card, 'reconnect').disabled === false);
            const paused = card.video.paused;
            downloads.length = 0;
            clickIcon(card, 'info');
            clickIcon(card, 'play');
            clickIcon(card, 'screenshot');
            clickIcon(card, 'fullscreen');
            tool(card, 'info').click();
            t.ok('iframe: info click ignored', !statsOpen(card));
            t.ok('iframe: play click ignored', card.video.paused === paused);
            await sleep(300);
            t.ok('iframe: screenshot click ignored', downloads.length === 0 && posterSigns().length === 0,
                [downloads, posterSigns()]);
            t.ok('iframe: fullscreen click ignored', !document.fullscreenElement);
            switchTo(t, card, 1);
            await until(() => !card.iframeEmbed.active);
            t.ok('go2rtc: tools enabled again', VIDEO_TOOLS.every(a => !tool(card, a) || tool(card, a).disabled === false),
                VIDEO_TOOLS.map(a => tool(card, a) && tool(card, a).disabled));
            card.remove();

            // the browser's own HLS from another origin taints the canvas: no snapshot, and the click does nothing
            const foreign = make({hls: live('foreign', OTHER), hls_engine: 'native', muted: true});
            t.ok('foreign native: plays', await until(() => playsWith(foreign, 'native')), foreign.statusLog);
            t.ok('foreign native: screenshot disabled', tool(foreign, 'screenshot').disabled === true);
            downloads.length = 0;
            clickIcon(foreign, 'screenshot');
            await sleep(300);
            t.ok('foreign native: screenshot click ignored', downloads.length === 0, downloads);
            t.ok('foreign native: other tools enabled', tool(foreign, 'info').disabled === false);
        },
    },

    'config validation': {
        run: async t => {
            const error = config => {
                try {
                    document.createElement('speakeasy-card').setConfig(config);
                    return null;
                } catch (e) {
                    return e.message;
                }
            };
            const rejects = (label, config, pattern) => {
                const message = error(config);
                t.ok(`rejects ${label}`, message && pattern.test(message), message);
            };
            rejects('iframe + hls', {iframe: FRAME, hls: '/local/cam.m3u8'}, /^`iframe` cannot be combined/);
            rejects('iframe + url in a stream', {streams: [{url: 'cam'}, {iframe: FRAME, url: 'cam'}]},
                /^streams\[1\]: `iframe` cannot be combined/);
            rejects('hls + entity', {hls: '/local/cam.m3u8', entity: 'camera.porch'}, /^`hls` cannot be combined/);
            rejects('http iframe', {iframe: 'http://frame.test/embed'}, /^`iframe` must be an https:\/\/ URL/);
            rejects('javascript: iframe', {streams: [{iframe: 'javascript:alert(1)'}]},
                /^streams\[0\]: `iframe` must be an https:\/\/ URL/);
            rejects('iframe as a list', {iframe: [FRAME]}, /^`iframe` must be an https:\/\/ URL/);
            rejects('ftp hls', {hls: 'ftp://camera.test/cam.m3u8'}, /^`hls` must be an http\(s\) URL/);
            rejects('bad hls_engine', {hls: '/local/cam.m3u8', hls_engine: 'flash'},
                /^`hls_engine` must be native or hlsjs, or a list of them/);
            rejects('bad hls_engine in a list', {streams: [{hls: '/local/cam.m3u8', hls_engine: ['native', 'x']}]},
                /^streams\[0\]: `hls_engine` must be/);
            rejects('empty hls_engine list', {hls: '/local/cam.m3u8', hls_engine: []}, /`hls_engine` must be/);

            const accepts = (label, config) => t.ok(`accepts ${label}`, error(config) === null, error(config));
            accepts('a relative hls path', {hls: '/local/cam.m3u8'});
            accepts('an https hls with an engine list', {hls: 'https://camera.test/cam.m3u8', hls_engine: ['hlsjs', 'native']});
            accepts('an https iframe', {iframe: FRAME});
            accepts('one source per stream', {streams: [{url: 'cam'}, {hls: './cam.m3u8'}, {iframe: FRAME}]});
        },
    },

    'setConfig on a live card switches sources and keeps an unchanged one': {
        run: async t => {
            const card = make({url: 'cam', muted: true});
            t.ok('go2rtc: socket open', await until(() => openSockets() === 1));
            const hls = live();

            card.setConfig({hls, hls_engine: 'hlsjs', muted: true});
            t.ok('to hls: plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('to hls: socket closed', openSockets() === 0);
            t.ok('to hls: badge HLS.JS', await badgeBecomes(card, 'HLS.JS'), badge(card));

            const statuses = card.statusLog.length;
            card.setConfig({hls, hls_engine: 'hlsjs', muted: true, title: 'Porch'});
            await sleep(700);
            t.ok('title only: same hls.js instance', hlsjs.created === 1 && hlsjs.live.size === 1, hlsjs.created);
            t.ok('title only: no new attempt', !card.statusLog.slice(statuses).some(s => s.startsWith('loading')),
                card.statusLog.slice(statuses));
            t.ok('title only: still playing', await advancing(card));
            t.ok('title only: badge kept', await badgeBecomes(card, 'HLS.JS'), badge(card));

            card.setConfig({hls, hls_engine: 'native', muted: true});
            t.ok('engine changed: plays natively', await until(() => playsWith(card, 'native')), card.statusLog);
            t.ok('engine changed: hls.js destroyed', hlsjs.live.size === 0);

            card.setConfig({iframe: FRAME});
            t.ok('to iframe: frame shown', await until(() => frames(card) === 1));
            t.ok('to iframe: player stopped', !card.hlsActive && !card.hasAttribute('hls'));

            card.setConfig({url: 'cam2', muted: true});
            t.ok('to go2rtc: socket open', await until(() => openSockets() === 1));
            t.ok('to go2rtc: the new stream', sockets[sockets.length - 1].url.includes('url=cam2'),
                sockets[sockets.length - 1].url);
            t.ok('to go2rtc: frame gone', frames(card) === 0 && !card.hasAttribute('iframe'));
        },
    },

    'go2rtc mode hls plays through hls.js in Chromium': {
        run: async t => {
            const key = `go2rtc-${Date.now()}`;
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/${key}/index.m3u8`;
            const card = make({url: 'cam', mode: 'hls', muted: true});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('native skipped for the data: playlist', !card.statusLog.includes('loading:native'), card.statusLog);
            t.ok('go2rtc badge HLS', await badgeBecomes(card, 'HLS'), badge(card));
            t.ok('socket stays open', openSockets() === 1);
            t.ok('no hls host attribute', !card.hasAttribute('hls'));
            card.DISCONNECT_TIMEOUT = 300;
            card.remove();
            await sleep(600);
            t.ok('removed: player stopped', !card.hlsActive && hlsjs.live.size === 0);
            t.ok('removed: socket closed', openSockets() === 0);
        },
    },

    'go2rtc mode hls outside Chromium: after a native failure hls.js survives the reconnect': {
        options: {webkit: true},
        run: async t => {
            t.ok('the card takes this for Safari', !navigator.userAgentData && navigator.vendor !== 'Google Inc.');
            const key = `go2rtc-${Date.now()}`;
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/${key}/index.m3u8`;
            const card = make({url: 'cam', mode: 'hls', muted: true});
            card.RECONNECT_TIMEOUT = 1500;
            // Chrome's own HLS refuses the data: playlist: an error, as from a stream Safari cannot play natively
            t.ok('native tried first', await until(() => card.statusLog && card.statusLog[0] === 'loading:native'),
                card.statusLog);
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            // the native error closed the WebSocket: upstream reconnects and go2rtc sends a new playlist
            t.ok('upstream reconnects once', await until(() => sockets.length === 2, 5000), sockets.length);
            await sleep(4000);   // more than RECONNECT_TIMEOUT: a second native failure would reconnect again
            t.ok('no further reconnect', sockets.length === 2 && openSockets() === 1, sockets.length);
            t.ok('native tried only for the first playlist',
                card.statusLog.filter(s => s === 'loading:native').length === 1, card.statusLog);
            t.ok('plays with hls.js after the reconnect', playsWith(card, 'hlsjs') && await advancing(card),
                card.statusLog);
            t.ok('no error shown', !card.statusLog.some(s => s.startsWith('error')), card.statusLog);
        },
    },

    'picture-in-picture keeps playing through a live setConfig inside a shadow root': {
        run: async t => {
            // every card in Home Assistant sits in shadow roots: document.pictureInPictureElement names their host
            const host = document.createElement('div');
            document.getElementById('stage').appendChild(host);
            const card = document.createElement('speakeasy-card');
            const config = {hls: live(), hls_engine: 'hlsjs', muted: true};
            card.setConfig(config);
            card.hass = makeHass(lang);
            host.attachShadow({mode: 'open'}).appendChild(card);
            card.hass = makeHass(lang);
            t.ok('plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            card.DISCONNECT_TIMEOUT = 300;
            const pipIcon = () => q(card, '.pictureinpicture ha-icon').icon;
            // the browser's own events: a page cannot open a real window without a user gesture
            card.video.dispatchEvent(new Event('enterpictureinpicture'));
            card.setConfig({...config, title: 'edited'});
            t.ok('edit: background kept', card.background === true);
            t.ok('edit: exit icon kept', pipIcon() === 'mdi:rectangle', pipIcon());
            setHidden(true);
            await sleep(800);
            t.ok('hidden tab: still playing in the window', card.hlsActive && hlsjs.live.size === 1);
            card.video.dispatchEvent(new Event('leavepictureinpicture'));
            t.ok('window closed: background off', card.background === false);
            await sleep(800);
            t.ok('window closed in a hidden tab: stopped', !card.hlsActive);
            setHidden(false);
            t.ok('resumes on return', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
        },
    },

    'an edit that drops the intersection check cancels a pending stop': {
        run: async t => {
            const config = {hls: live(), hls_engine: 'hlsjs', muted: true};
            const card = make(config);
            t.ok('plays in view', await until(() => playsWith(card, 'hlsjs') && card.intersecting), card.statusLog);
            card.DISCONNECT_TIMEOUT = 800;
            document.getElementById('stage').style.marginTop = '5000px';
            t.ok('scrolled out: stop pending', await until(() => !card.intersecting && card.disconnectTID, 3000));
            card.setConfig({...config, intersection: 0});
            await sleep(1200);
            t.ok('still playing after the timeout', card.hlsActive && hlsjs.live.size === 1);
            t.ok('clock advances', await advancing(card));
        },
    },

    'rutube autoplay starts the player again after the card is moved': {
        run: async t => {
            const commands = [];
            window.addEventListener('message', ev => {
                if (ev.origin !== 'https://rutube.ru') return;
                const msg = JSON.parse(ev.data);
                if (msg.type === 'stand:command') commands.push(msg.data.command);
            });
            const plays = () => commands.filter(c => c === 'player:play').length;
            const card = make({iframe: 'https://rutube.ru/play/embed/abc'});
            t.ok('muted play sent', await until(() => plays() === 1), commands);
            await sleep(500);
            check(t, 'once', commands, ['player:mute', 'player:play']);
            // a masonry re-layout moves the card within one task: the frame reloads with a stopped player
            const column = document.createElement('div');
            document.body.appendChild(column);
            column.appendChild(card);
            t.ok('the reloaded player is started too', await until(() => plays() === 2), commands);
            await sleep(500);
            check(t, 'once more', commands, ['player:mute', 'player:play', 'player:mute', 'player:play']);
        },
    },

    'fullscreen and picture-in-picture can be left after switching to an iframe': {
        run: async t => {
            const card = make({streams: [{url: 'cam'}, {iframe: FRAME}], muted: true});
            t.ok('go2rtc: socket open', await until(() => openSockets() === 1));
            t.ok('not fullscreen', card.inFullscreen === false);
            // a page enters no real fullscreen or window without a user gesture: the card is told it is in both
            let fullscreen = true;
            Object.defineProperty(card, 'inFullscreen', {configurable: true, get: () => fullscreen});
            card.video.dispatchEvent(new Event('enterpictureinpicture'));
            switchTo(t, card, 1);
            t.ok('frame shown', await until(() => frames(card) === 1));
            t.ok('fullscreen (exit) enabled', tool(card, 'fullscreen').disabled === false);
            t.ok('picture-in-picture (exit) enabled', tool(card, 'pip').disabled === false);
            t.ok('play disabled', tool(card, 'play').disabled === true);
            fullscreen = false;
            card.dispatchEvent(new Event('fullscreenchange'));
            t.ok('fullscreen over: disabled', tool(card, 'fullscreen').disabled === true);
            card.video.dispatchEvent(new Event('leavepictureinpicture'));
            t.ok('picture-in-picture over: disabled', tool(card, 'pip').disabled === true);
        },
    },

    'saved zoom and panel state belong to the card, by its first stream': {
        run: async t => {
            const a = live('a');
            const b = live('b');
            const one = make({hls: a, hls_engine: 'hlsjs', muted: true, toggles: ['switch.one']});
            const two = make({hls: b, hls_engine: 'hlsjs', muted: true, toggles: ['switch.two']});
            const mixed = make({streams: [{hls: b, hls_engine: 'hlsjs'}, {url: 'cam'}], muted: true});
            const go2rtc = make({url: 'cam', muted: true});
            const entity = make({entity: 'camera.porch', muted: true});
            const zoomKey = card => card._digitalPTZ.options.persist_key;
            check(t, 'zoom keys', [one, two, go2rtc, entity].map(zoomKey), [a, b, 'cam', 'camera.porch']);
            check(t, 'a mixed card keys by its first stream', zoomKey(mixed), b);
            switchTo(t, mixed, 1);
            await until(() => mixed.config.url === 'cam');
            mixed.setConfig({streams: [{hls: b, hls_engine: 'hlsjs'}, {url: 'cam'}], muted: true, title: 'edited'});
            check(t, 'and keeps it on another stream', zoomKey(mixed), b);
            q(one, '.panel-toggle').click();
            check(t, 'panel state under the first stream', localStorage.getItem('speakeasy-card:panel:' + a), '1');
            check(t, 'other cards untouched', localStorage.getItem('speakeasy-card:panel:' + b), null);
        },
    },

    'talk: panel with only Talk in it goes away where Talk does': {
        run: async t => {
            const streams = [{url: 'door'}, {hls: live(), hls_engine: 'hlsjs'}];
            const card = make({talk: 'panel', media: 'video,audio,microphone', streams, muted: true});
            const toggle = c => q(c, '.panel-toggle');
            t.ok('go2rtc: socket open', await until(() => openSockets() === 1));
            t.ok('go2rtc webrtc: toggle and panel shown', !toggle(card).hidden && !q(card, '.panel').hidden);
            switchTo(t, card, 1);
            t.ok('hls: plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('hls: toggle hidden', toggle(card).hidden === true);
            t.ok('hls: panel hidden', q(card, '.panel').hidden === true);
            switchTo(t, card, 0);
            t.ok('back on go2rtc: toggle shown', await until(() => !toggle(card).hidden && !q(card, '.panel').hidden));
            card.remove();

            const mse = make({talk: 'panel', media: 'video,audio,microphone', url: 'door', mode: 'mse', muted: true});
            t.ok('mode mse: no toggle', toggle(mse).hidden === true);
            mse.remove();

            const more = make({talk: 'panel', media: 'video,audio,microphone', toggles: ['switch.porch'], streams,
                muted: true});
            switchTo(t, more, 1);
            t.ok('with toggles: plays hls', await until(() => more.hlsActive));
            t.ok('with toggles: toggle kept', toggle(more).hidden === false);
        },
    },

    'hls: an error while the user\'s pause stopped hls.js loads nothing; play starts afresh': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            // playing: hls.js's media recovery plays on (spends this attempt's recovery)
            fatal('mediaError', 'bufferAppendError');
            t.ok('playing + media error: plays on', await advancing(card), card.statusLog);

            // paused by the user: hls.js stopped loading, and a network error neither restarts nor renews it
            tool(card, 'play').click();
            t.ok('paused by the play button', card.video.paused);
            t.ok('paused: hls.js stopped loading', card.hlsPlayer.suspended);
            fatal('networkError', 'levelLoadError');
            await sleep(1500);
            t.ok('network error: no new hls.js', hlsjs.created === 1 && hlsjs.live.size === 0,
                [hlsjs.created, hlsjs.live.size]);
            t.ok('network error: still paused', card.video.paused, card.statusLog);
            t.ok('network error: the engine\'s badge, not Loading', await badgeBecomes(card, 'HLS.JS'), badge(card));
            tool(card, 'play').click();
            t.ok('the user\'s play: plays, a new hls.js', await advancing(card) && hlsjs.created === 2,
                [card.statusLog, hlsjs.created]);

            // paused again: a media error does not recover the stopped attempt, and the badge stays
            tool(card, 'play').click();
            const statuses = card.statusLog.length;
            fatal('mediaError', 'bufferAppendError');
            await sleep(1500);
            t.ok('media error: still paused', card.video.paused);
            t.ok('media error: no loading status', card.statusLog.length === statuses, card.statusLog.slice(statuses));
            t.ok('media error: badge kept', badge(card) === 'HLS.JS', badge(card));
            tool(card, 'play').click();
            t.ok('the user\'s play: plays after the recovery', await advancing(card), card.statusLog);
        },
    },

    'hls: the next engine after a native error keeps the user\'s pause and stops loading': {
        run: async t => {
            const card = make({hls: live(), muted: true});
            t.ok('plays natively', await until(() => playsWith(card, 'native')), card.statusLog);
            tool(card, 'play').click();
            // a media error of the browser's own HLS while paused (a live playlist that went away)
            card.video.dispatchEvent(new Event('error'));
            t.ok('hls.js takes over', await until(() => hlsjs.created === 1), card.statusLog);
            await sleep(1500);
            t.ok('still paused', card.video.paused, card.statusLog);
            t.ok('the next engine\'s badge, not Loading', await badgeBecomes(card, 'HLS.JS'), badge(card));
            // the browser's own HLS cannot stop loading without dropping the picture; hls.js can, once loaded
            t.ok('hls.js loaded paused: stopped loading', await until(() => card.hlsPlayer.suspended), card.statusLog);
            tool(card, 'play').click();
            // play starts the stream afresh, as Reload stream does: the engines in their order again
            t.ok('the user\'s play: plays', await until(() => !card.video.paused) && await advancing(card),
                card.statusLog);
            card.remove();

            // playing: the next engine plays on
            const other = make({hls: live(), muted: true});
            t.ok('playing: plays natively', await until(() => playsWith(other, 'native')), other.statusLog);
            other.video.dispatchEvent(new Event('error'));
            t.ok('playing: hls.js plays on', await until(() => playsWith(other, 'hlsjs')), other.statusLog);
        },
    },

    'go2rtc mode hls: the user\'s pause closes the socket and stops hls.js, with no renewal; play gets a new playlist': {
        run: async t => {
            const key = `go2rtc-${Date.now()}`;
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/${key}/index.m3u8`;
            const card = make({url: 'cam', mode: 'hls', muted: true});
            card.RECONNECT_TIMEOUT = 500;
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            tool(card, 'play').click();
            t.ok('paused: go2rtc\'s socket closed', openSockets() === 0 && card.ws === null, openSockets());
            t.ok('paused: hls.js stopped loading, the frame kept',
                card.hlsPlayer.suspended && card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
            // go2rtc drops the paused session: the playlist fails, and nothing restarts or renews it
            fatal('networkError', 'levelLoadError');
            await sleep(1500);
            t.ok('network error: no restart, no renewal', sockets.length === 1 && hlsjs.created === 1,
                [sockets.length, hlsjs.created]);
            t.ok('still paused', card.video.paused, card.statusLog);
            t.ok('go2rtc\'s badge, not Loading', await badgeBecomes(card, 'HLS'), badge(card));
            tool(card, 'play').click();
            t.ok('the user\'s play: a new socket', await until(() => sockets.length === 2 && openSockets() === 1),
                sockets.length);
            t.ok('the user\'s play: the new playlist plays', await until(() => hlsjs.created === 2)
                && await advancing(card), card.statusLog);
        },
    },

    'go2rtc mode hls: a WebSocket closed by go2rtc after the user\'s pause reconnects only on play': {
        run: async t => {
            const key = `go2rtc-${Date.now()}`;
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/${key}/index.m3u8`;
            const card = make({url: 'cam', mode: 'hls', muted: true});
            card.RECONNECT_TIMEOUT = 500;
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            tool(card, 'play').click();
            t.ok('paused by the play button', card.video.paused);
            // the pause closed the socket itself: a late close from go2rtc's side (a go2rtc or Home Assistant
            // restart) finds nothing to reconnect
            sockets[0].close();
            await sleep(1500);
            t.ok('no reconnect while paused', sockets.length === 1 && openSockets() === 0 && hlsjs.created === 1,
                [sockets.length, openSockets(), hlsjs.created]);
            t.ok('still paused', card.video.paused, card.statusLog);
            t.ok('go2rtc\'s badge, not Loading', await badgeBecomes(card, 'HLS'), badge(card));
            tool(card, 'play').click();
            t.ok('the user\'s play: a new socket and playlist', await until(() => sockets.length === 2
                && openSockets() === 1 && hlsjs.created === 2), [sockets.length, hlsjs.created]);
            t.ok('the user\'s play: plays', await advancing(card), card.statusLog);

            // playing: the new playlist plays on
            sockets[1].close();
            t.ok('playing: reconnected', await until(() => sockets.length === 3 && openSockets() === 1, 5000),
                sockets.length);
            t.ok('playing: the new playlist plays', await until(() => hlsjs.created === 3 && playsWith(card, 'hlsjs'))
                && await advancing(card), card.statusLog);
        },
    },

    'hls: a pause by the browser does not outlive a recovery, a restart or a new go2rtc playlist': {
        run: async t => {
            // background: true plays on in a hidden tab, where the browser may pause the video (Chrome on Android)
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true, background: true});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            setHidden(true);
            card.video.pause();
            await sleep(200);
            t.ok('paused by the browser, not by the user', card.video.paused && !card.userPaused);
            fatal('mediaError', 'bufferAppendError');
            t.ok('media error: the recovery plays', await advancing(card), card.statusLog);
            card.video.pause();
            await sleep(200);
            fatal('networkError', 'levelLoadError');
            t.ok('network error: hls.js restarted', await until(() => hlsjs.created === 2 && hlsjs.live.size === 1),
                hlsjs.created);
            t.ok('network error: the restart plays', await until(() => playsWith(card, 'hlsjs'))
                && await advancing(card), card.statusLog);
            setHidden(false);
            card.DISCONNECT_TIMEOUT = 100;
            card.remove();
            t.ok('removed: stopped', await until(() => hlsjs.live.size === 0, 2000), hlsjs.live.size);

            // go2rtc's HLS: the playlist go2rtc sends after its side closed the socket
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`;
            const go2rtc = make({url: 'cam', mode: 'hls', muted: true, background: true});
            go2rtc.RECONNECT_TIMEOUT = 500;
            t.ok('go2rtc: plays with hls.js', await until(() => playsWith(go2rtc, 'hlsjs')), go2rtc.statusLog);
            setHidden(true);
            go2rtc.video.pause();
            await sleep(200);
            t.ok('go2rtc: paused by the browser', go2rtc.video.paused && !go2rtc.userPaused);
            const created = hlsjs.created;
            const opened = sockets.length;
            sockets[opened - 1].close();
            t.ok('go2rtc: reconnected', await until(() => sockets.length === opened + 1 && openSockets() === 1,
                5000), sockets.length);
            t.ok('go2rtc: the new playlist plays', await until(() => hlsjs.created === created + 1
                && playsWith(go2rtc, 'hlsjs')) && await advancing(go2rtc), go2rtc.statusLog);
            setHidden(false);
        },
    },

    'live setConfig: muted follows the config both ways, the volume button otherwise': {
        run: async t => {
            const hls = live();
            const card = make({hls, hls_engine: 'hlsjs', muted: true});
            t.ok('plays muted', await until(() => playsWith(card, 'hlsjs')) && card.video.muted, card.statusLog);
            card.setConfig({hls, hls_engine: 'hlsjs', muted: false});
            await sleep(300);
            t.ok('muted: false -> sound on', card.video.muted === false);
            t.ok('volume icon follows', q(card, '.volume ha-icon').icon === 'mdi:volume-high',
                q(card, '.volume ha-icon').icon);
            t.ok('still playing', await advancing(card));

            tool(card, 'volume').click();
            t.ok('volume button mutes', card.video.muted === true);
            card.setConfig({hls, hls_engine: 'hlsjs', muted: false, title: 'Porch'});
            t.ok('title only: the volume button\'s choice kept', card.video.muted === true);

            card.setConfig({hls, hls_engine: 'hlsjs', muted: false});
            tool(card, 'volume').click();
            t.ok('volume button unmutes', card.video.muted === false);
            card.setConfig({hls, hls_engine: 'hlsjs', muted: true});
            t.ok('muted: true -> muted', card.video.muted === true);
            tool(card, 'volume').click();
            card.setConfig({hls, hls_engine: 'hlsjs', muted: true, title: 'Porch'});
            t.ok('muted: true, title only: the volume button\'s sound kept', card.video.muted === false);
            t.ok('same stream throughout', hlsjs.created === 1, hlsjs.created);
        },
    },

    'iframe: named frame without a referrer, no PTZ buttons over it': {
        run: async t => {
            const frame = c => c.shadowRoot.querySelector('iframe');
            const ptz = {service: 'ptz.move', data_left: {dir: 'left'}, data_right: {dir: 'right'}};
            const card = make({title: 'Porch', streams: [{iframe: FRAME, name: 'VK'}, {url: 'cam'}], ptz, muted: true});
            t.ok('frame shown', await until(() => frames(card) === 1));
            check(t, 'title: the card title', frame(card).title, 'Porch');
            check(t, 'no referrer', frame(card).referrerPolicy, 'no-referrer');
            // YouTube plays only with a referrer (error 153): it alone gets the origin, also in a reused frame
            let referer = null;
            const onReferer = ev => { if (ev.data?.stand === 'referer') referer = ev.data.value; };
            window.addEventListener('message', onReferer);
            card.setConfig({title: 'Porch', streams: [{iframe: 'https://www.youtube-nocookie.com/embed/x', name: 'YT'},
                {url: 'cam'}], ptz, muted: true});
            t.ok('youtube: frame shown', await until(() => frames(card) === 1 && frame(card).src.includes('youtube')));
            check(t, 'youtube: origin only', frame(card).referrerPolicy, 'strict-origin-when-cross-origin');
            t.ok('youtube: got the origin, no path', await until(() => referer !== null));
            check(t, 'youtube: Referer', referer, location.origin + '/');
            window.removeEventListener('message', onReferer);
            card.setConfig({title: 'Porch', streams: [{iframe: FRAME, name: 'VK'}, {url: 'cam'}], ptz, muted: true});
            t.ok('back to VK', await until(() => frames(card) === 1 && frame(card).src === FRAME));
            check(t, 'VK again: no referrer', frame(card).referrerPolicy, 'no-referrer');
            t.ok('PTZ buttons hidden over the frame', getComputedStyle(q(card, '.ptz')).display === 'none');
            switchTo(t, card, 1);
            t.ok('go2rtc: frame gone', await until(() => frames(card) === 0));
            t.ok('go2rtc: PTZ buttons shown', getComputedStyle(q(card, '.ptz')).display !== 'none');
            card.remove();

            const named = make({streams: [{iframe: FRAME, name: 'VK'}]});
            t.ok('no title: frame shown', await until(() => frames(named) === 1));
            check(t, 'no title: the stream name', frame(named).title, 'VK');
            named.remove();

            const bare = make({iframe: FRAME});
            t.ok('neither: frame shown', await until(() => frames(bare) === 1));
            check(t, 'neither: en label', frame(bare).title, 'Video player');
            bare.hass = makeHass('ru');
            check(t, 'neither: follows the language', frame(bare).title, 'Видеоплеер');
        },
    },

    'spinner: drawn with ha-spinner or ha-circular-progress, never over a paused video or a frame': {
        run: async t => {
            const shown = c => getComputedStyle(q(c, '.spinner')).display !== 'none';
            const card = make({streams: [{hls: live(), hls_engine: 'hlsjs'}, {iframe: FRAME}], muted: true});
            // the load starts with the IntersectionObserver's first report: none before it
            t.ok('waiting to come into view: hidden', !shown(card) && !card.hlsActive);
            // caught as it happens: on the stand the load can be shorter than a poll of until()
            let shownWhileLoading = false;
            const loading = new MutationObserver(() => { if (shown(card)) shownWhileLoading = true; });
            loading.observe(q(card, '.spinner'), {attributeFilter: ['hidden']});
            t.ok('while loading: shown', await until(() => shownWhileLoading, 3000));
            loading.disconnect();
            // the stand defines only ha-circular-progress, like an older Home Assistant
            t.ok('older HA: ha-circular-progress drawn, indeterminate',
                getComputedStyle(q(card, '.spinner ha-circular-progress')).display !== 'none'
                && q(card, '.spinner ha-circular-progress').hasAttribute('indeterminate'));
            customElements.define('ha-spinner', class extends HTMLElement {});
            t.ok('ha-spinner defined later: the old one goes',
                getComputedStyle(q(card, '.spinner ha-circular-progress')).display === 'none');
            t.ok('plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('playing: hidden', !shown(card));
            tool(card, 'play').click();
            card.video.dispatchEvent(new Event('waiting'));   // a stall reported for a paused video
            t.ok('paused: hidden', !shown(card));
            // the user's play starts the stream the pause stopped afresh: shown while it loads, which on the stand
            // can be shorter than a poll of until(), so every change of the spinner is checked as it happens
            let shownAgain = false;
            const watch = new MutationObserver(records => {
                // a record with an old value is the `hidden` attribute going: shown, even if hidden again since
                if (records.some(record => record.oldValue !== null)) shownAgain = true;
            });
            watch.observe(q(card, '.spinner'), {attributeFilter: ['hidden'], attributeOldValue: true});
            tool(card, 'play').click();
            if (shown(card)) shownAgain = true;
            t.ok('the user\'s play: shown while the stream starts again', await until(() => shownAgain, 3000));
            watch.disconnect();
            t.ok('plays again: hidden', await until(() => !shown(card) && !card.video.paused, 3000)
                && await advancing(card));
            card.video.dispatchEvent(new Event('waiting'));
            t.ok('stall while playing: shown', shown(card));
            card.video.dispatchEvent(new Event('playing'));   // the browser's end of the stall
            t.ok('plays on: hidden', !shown(card));

            switchTo(t, card, 1);
            t.ok('frame shown', await until(() => frames(card) === 1));
            card.video.dispatchEvent(new Event('waiting'));
            t.ok('over a frame: hidden', !shown(card));
            card.remove();

            const failing = make({hls: '/fixtures/none/index.m3u8', hls_engine: 'hlsjs', muted: true});
            t.ok('final error', await until(() => badge(failing) === 'error'), failing.statusLog);
            t.ok('after the final error: hidden', !shown(failing));
            failing.play();   // upstream's return to view plays the emptied video, which then waits for nothing
            failing.video.dispatchEvent(new Event('waiting'));
            t.ok('return to view after the error: hidden', !shown(failing));
            failing.remove();
        },
    },

    'spinner: none over a first frame the browser refused to autoplay': {
        run: async t => {
            const shown = c => getComputedStyle(q(c, '.spinner')).display !== 'none';
            // Firefox's "Block Audio and Video", iOS Low Power Mode: even a muted play() is refused, the video
            // never leaves the paused state and fires no 'pause'
            const play = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function () {
                return Promise.reject(new DOMException('autoplay refused', 'NotAllowedError'));
            };
            let card;
            try {
                card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
                t.ok('first frame loaded', await until(() => card.video.readyState >= 2, 15000), card.video.readyState);
                await sleep(500);
                t.ok('paused', card.video.paused);
                t.ok('an autoplay refusal is no user\'s pause', !card.userPaused);
                t.ok('spinner hidden', !shown(card), [badge(card), card.video.readyState]);
                t.ok('the engine\'s badge, not Loading', await badgeBecomes(card, 'HLS.JS'), badge(card));
            } finally {
                HTMLMediaElement.prototype.play = play;
            }
            tool(card, 'play').click();
            t.ok('the user\'s play: plays', await advancing(card), card.statusLog);
        },
    },

    'background: true spares a hidden card, not a removed one (unless in picture-in-picture)': {
        run: async t => {
            const stage = document.getElementById('stage');
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true, background: true});
            t.ok('plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            card.DISCONNECT_TIMEOUT = 300;
            setHidden(true);
            await sleep(600);
            t.ok('hidden tab: still streaming', card.hlsActive && hlsjs.live.size === 1);
            setHidden(false);
            card.remove();
            await sleep(100);
            t.ok('removed: still on before the timeout', card.hlsActive && hlsjs.live.size === 1);
            await sleep(500);
            t.ok('removed: stopped', !card.hlsActive && hlsjs.live.size === 0, [card.hlsActive, hlsjs.live.size]);
            t.ok('removed: suspended', !card._statsInterval);
            stage.appendChild(card);
            t.ok('re-attached: plays again', await until(() => playsWith(card, 'hlsjs')), card.statusLog);

            // the browser's own events: a page cannot open a real window without a user gesture
            card.video.dispatchEvent(new Event('enterpictureinpicture'));
            card.remove();
            await sleep(600);
            t.ok('removed in picture-in-picture: still streaming', card.hlsActive && hlsjs.live.size === 1);
            card.video.dispatchEvent(new Event('leavepictureinpicture'));
            await sleep(100);
            t.ok('window closed: still on before the timeout', card.hlsActive);
            await sleep(500);
            t.ok('window closed: stopped', !card.hlsActive && hlsjs.live.size === 0);

            const framed = make({iframe: FRAME, background: true});
            t.ok('iframe: frame shown', await until(() => frames(framed) === 1));
            framed.DISCONNECT_TIMEOUT = 300;
            framed.remove();
            await sleep(600);
            t.ok('iframe: frame removed', frames(framed) === 0 && !framed.iframeEmbed.active);

            const go2rtc = make({url: 'cam', background: true});
            t.ok('go2rtc: socket open', await until(() => openSockets() === 1));
            go2rtc.DISCONNECT_TIMEOUT = 300;
            go2rtc.remove();
            await sleep(600);
            t.ok('go2rtc: socket closed', openSockets() === 0 && !go2rtc.ws && !go2rtc.pc);
        },
    },

    'go2rtc mode hls without native HLS (as in Firefox) plays through hls.js': {
        options: {webkit: true},
        run: async t => {
            // Chrome without its own HLS; hvc1 is "playable" only for the element, not for MediaSource
            const canPlayType = HTMLMediaElement.prototype.canPlayType;
            HTMLMediaElement.prototype.canPlayType = function (type) {
                if (/mpegurl/i.test(type)) return '';
                return type.includes('hvc1') ? 'probably' : canPlayType.call(this, type);
            };
            const isTypeSupported = MediaSource.isTypeSupported;
            MediaSource.isTypeSupported = type => !type.includes('hvc1') && isTypeSupported.call(MediaSource, type);
            try {
                const key = `go2rtc-${Date.now()}`;
                hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/${key}/index.m3u8`;
                const card = make({url: 'cam', mode: 'hls', muted: true});
                t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
                t.ok('no native attempt', !(card.statusLog || []).includes('loading:native'), card.statusLog);
                const offer = wsLog.find(msg => msg.type === 'hls');
                t.ok('codecs are what MediaSource takes', !!offer && offer.value.includes('avc1.640029')
                    && !offer.value.includes('hvc1'), offer);
                t.ok('the element claims no HLS again', !card.video.canPlayType('application/vnd.apple.mpegurl')
                    && !Object.prototype.hasOwnProperty.call(card.video, 'canPlayType'));
                t.ok('go2rtc badge HLS', await badgeBecomes(card, 'HLS'), badge(card));
                // only the native engine allowed: see 'go2rtc mode hls with only native and no native HLS'
            } finally {
                HTMLMediaElement.prototype.canPlayType = canPlayType;
                MediaSource.isTypeSupported = isTypeSupported;
            }
        },
    },

    'go2rtc: a late close of the replaced socket leaves the new one alone': {
        run: async t => {
            // MSE: no peer connection, which would keep upstream from reconnecting after a close
            const card = make({url: 'cam', mode: 'mse', muted: true});
            t.ok('socket open', await until(() => card.ws && card.ws.readyState === WebSocket.OPEN));
            const old = card.ws;
            // a slow close handshake: the old socket's 'close' arrives after the new socket opened
            old.close = function () {
                this.readyState = WebSocket.CLOSED;
                setTimeout(() => this.dispatchEvent(new Event('close')), 800);
            };
            card.reconnect();
            t.ok('new socket open', await until(() => card.ws && card.ws !== old
                && card.ws.readyState === WebSocket.OPEN, 3000));
            const fresh = card.ws;
            await sleep(1000);
            t.ok('new socket kept', card.ws === fresh && card.wsState === WebSocket.OPEN,
                [card.ws === fresh, card.wsState]);
            t.ok('no reconnect scheduled', !card.reconnectTID);
            // the current socket's own close still reconnects
            card.RECONNECT_TIMEOUT = 300;
            fresh.close();
            t.ok('its own close reconnects', await until(() => card.ws && card.ws !== fresh
                && card.ws.readyState === WebSocket.OPEN, 3000));
            t.ok('one socket open', openSockets() === 1, openSockets());
        },
    },

    'go2rtc HLS address: the /ws path segment, not a host name starting with ws': {
        run: async t => {
            const key = `go2rtc-${Date.now()}`;
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/${key}/index.m3u8`;
            const card = document.createElement('speakeasy-card');
            card.setConfig({url: 'cam', mode: 'hls', muted: true});
            const hass = {...makeHass(lang), hassUrl: path => 'https://wshome.example.test' + path};
            const playlists = [];
            // the playlist only: nothing is fetched from that host
            card.playHlsPlaylist = src => playlists.push(atob(src.slice(src.indexOf(',') + 1)));
            card.hass = hass;
            document.getElementById('stage').appendChild(card);
            card.hass = hass;
            t.ok('playlist received', await until(() => playlists.length === 1, 3000), card.wsURL);
            t.ok('variant on the host, under /api/webrtc/hls/',
                (playlists[0] || '').includes(`\nhttps://wshome.example.test/api/webrtc/hls/${key}/index.m3u8`),
                playlists[0]);
            card.wsURL = 'ws://wsbox.example.test:1984/api/ws?src=cam';
            check(t, 'go2rtc itself', card.hlsBaseURL(), 'http://wsbox.example.test:1984/api/hls/');
            card.remove();
        },
    },

    // --- a pause the user made holds until the user plays (VideoRTCExt.play(), userPaused)

    'return to view keeps the user\'s pause and loads nothing (hls.js, also once removed; mjpeg)': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            tool(card, 'play').click();
            t.ok('paused by the play button', card.video.paused);
            setHidden(true);
            await sleep(100);
            setHidden(false);
            await sleep(800);
            t.ok('quick return: still paused', card.video.paused, card.statusLog);
            t.ok('quick return: icon play', playIcon(card) === 'mdi:play', playIcon(card));

            // the pause stopped loading already: the disconnect timer finds nothing to stop, the paused frame stays,
            // and the return loads nothing
            card.DISCONNECT_TIMEOUT = 300;
            setHidden(true);
            await sleep(600);
            t.ok('hidden: the paused frame kept', card.hlsPlayer.suspended && hlsjs.live.size === 1
                && card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA, card.statusLog);
            setHidden(false);
            await sleep(1000);
            t.ok('return: nothing loaded', hlsjs.created === 1 && card.hlsPlayer.suspended, hlsjs.created);
            t.ok('return: still paused', card.video.paused, card.statusLog);
            t.ok('return: the engine\'s badge, not Loading', await badgeBecomes(card, 'HLS.JS'), badge(card));
            t.ok('return: icon play', playIcon(card) === 'mdi:play', playIcon(card));

            // removed: the timer frees hls.js and the frame; put back, the card stays stopped and says so
            const stage = card.parentNode;
            card.remove();
            await sleep(600);
            t.ok('removed: hls.js freed', hlsjs.live.size === 0 && !card.hlsActive);
            // the element lost its source with hls.js: the paused frame lives on in the poster, not a black box
            const removedPixel = await frozenPixel(card);
            t.ok('removed: the paused frame kept in the poster', removedPixel && removedPixel[3] === 255
                && card.video.readyState === HTMLMediaElement.HAVE_NOTHING, [removedPixel, card.video.readyState]);
            stage.appendChild(card);
            await sleep(1000);
            t.ok('put back: nothing loaded', hlsjs.created === 1 && card.video.paused, hlsjs.created);
            t.ok('put back: badge Paused, icon play', badge(card) === 'Paused' && playIcon(card) === 'mdi:play',
                [badge(card), playIcon(card)]);
            t.ok('put back: the paused frame still shown', !!await frozenPixel(card));
            tool(card, 'play').click();
            t.ok('the user\'s play: plays from a new hls.js', await advancing(card) && hlsjs.created === 2,
                [card.statusLog, hlsjs.created]);
            t.ok('the user\'s play: the frozen frame gone from the poster', !card.video.getAttribute('poster'),
                (card.video.getAttribute('poster') || '').slice(0, 40));
            card.remove();

            // mjpeg: the frames go to the poster, the element itself only claims to play
            const mjpeg = make({url: 'cam', mode: 'mjpeg', muted: true});
            t.ok('mjpeg: socket open', await until(() => openSockets() === 1, 3000));
            if (mjpeg.video.paused) {
                setHidden(true);
                await sleep(100);
                setHidden(false);
            }
            t.ok('mjpeg: the element claims to play', await until(() => !mjpeg.video.paused, 3000));
            tool(mjpeg, 'play').click();
            t.ok('mjpeg: paused by the play button', mjpeg.video.paused);
            t.ok('mjpeg: the pause closed the socket', openSockets() === 0, openSockets());
            const opened = sockets.length;
            setHidden(true);
            await sleep(100);
            setHidden(false);
            await sleep(500);
            t.ok('mjpeg: still paused after a return', mjpeg.video.paused);
            t.ok('mjpeg: no socket after a return', sockets.length === opened && openSockets() === 0,
                [sockets.length, openSockets()]);
            t.ok('mjpeg: icon play', playIcon(mjpeg) === 'mdi:play', playIcon(mjpeg));
        },
    },

    'go2rtc MSE: the user\'s pause closes the socket and keeps the frame; only play connects again': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.RECONNECT_TIMEOUT = 500;
            const asked = () => wsLog.filter(msg => msg.type === 'mse').length;
            const shown = () => [card.video.readyState, card.video.currentTime, centrePixel(card.video)];
            // onmse() attached a MediaSource and called play(): pending until data comes, yet not paused
            t.ok('MSE asked for, playing', await until(() => openSockets() === 1 && asked() === 1
                && !card.video.paused, 3000), [asked(), card.video.paused]);
            // go2rtc's answer and its data, binary messages over the socket
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            for (const chunk of chunks) sockets[0].dispatchEvent(new MessageEvent('message', {data: chunk}));
            t.ok('MSE: plays the data', await until(() => card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
                && isRed(centrePixel(card.video)), 5000), shown());
            tool(card, 'play').click();
            t.ok('paused by the play button', card.video.paused && playIcon(card) === 'mdi:play', playIcon(card));
            // go2rtc would go on sending, and upstream would trim the paused position away
            t.ok('paused: the socket closed', openSockets() === 0 && card.ws === null, openSockets());
            const position = card.video.currentTime;
            await sleep(500);
            t.ok('paused: the MediaSource and its frame kept, standing still', card.video.src.startsWith('blob:')
                && card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && isRed(centrePixel(card.video))
                && card.video.currentTime === position, [card.video.src, position, shown()]);

            // a late close from go2rtc's side, a media error, a return to view: nothing reconnects
            sockets[0].close();
            card.video.dispatchEvent(new Event('error'));
            setHidden(true);
            await sleep(100);
            setHidden(false);
            await sleep(1200);
            t.ok('no reconnect while paused', sockets.length === 1 && openSockets() === 0 && asked() === 1,
                [sockets.length, asked()]);
            t.ok('still paused, the frame kept', card.video.paused && playIcon(card) === 'mdi:play'
                && isRed(centrePixel(card.video)) && card.video.currentTime === position, [playIcon(card), shown()]);

            tool(card, 'play').click();
            t.ok('the user\'s play: a new socket asks for MSE again', await until(() => sockets.length === 2
                && openSockets() === 1 && asked() === 2, 3000), [sockets.length, asked()]);
            t.ok('the user\'s play: plays, icon pause', await until(() => !card.video.paused
                && playIcon(card) === 'mdi:pause', 1000), playIcon(card));
        },
    },

    'go2rtc MSE: a pause that left the stream running plays again from the live edge, not from where it paused': {
        run: async t => {
            const chunks = await redWebm(11000);
            const card = make({url: 'cam', mode: 'mse', muted: true});
            const video = card.video;
            const seeks = [];
            video.addEventListener('seeking', () => seeks.push(video.currentTime));
            const end = () => video.seekable.length ? video.seekable.end(video.seekable.length - 1) : 0;
            const shown = () => [video.paused, card.userPaused, video.currentTime, end(), openSockets(), seeks];
            const send = part => part.forEach(chunk => sockets[0].dispatchEvent(new MessageEvent('message',
                {data: chunk})));
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), shown());
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            send(chunks.slice(0, 2));
            t.ok('MSE plays its first half second', await until(() => video.readyState >= 2 && !video.paused
                && badge(card) === 'MSE', 5000), shown());
            t.ok('its start seeks nowhere', seeks.length === 0, shown());

            // a pause the browser made (no user gesture): the card does not stop the stream, and go2rtc sends on
            video.pause();
            await sleep(100);
            t.ok('the browser\'s pause: not the user\'s, the socket open', video.paused && !card.userPaused
                && openSockets() === 1 && !!card.ws, shown());
            let position = video.currentTime;
            send(chunks.slice(2, 8));
            t.ok('less than the slack behind: the video stays where it paused', await until(() => end() > position + 1,
                3000) && end() - position < 3 && video.currentTime === position, shown());
            tool(card, 'play').click();
            t.ok('play within the slack: plays', await until(() => !video.paused, 1000), shown());
            // a seek's event is a task of its own
            await sleep(200);
            t.ok('...on from where it paused, no seek', seeks.length === 0, shown());

            await until(() => end() - video.currentTime < 0.3, 3000);
            video.pause();
            await sleep(100);
            position = video.currentTime;
            send(chunks.slice(8, 24));
            t.ok('the data comes on while paused', await until(() => end() - position > 3.5, 3000)
                && video.currentTime === position, shown());
            tool(card, 'play').click();
            // upstream would go on from the paused position at 1.1x, several seconds behind for as long again
            t.ok('play further behind: from the live edge', await until(() => !video.paused
                && end() - video.currentTime < 1, 1500), shown());
            t.ok('one seek, to the end of the seekable range', seeks.length === 1 && seeks[0] > position + 3, shown());

            // a play that is not the card's play button (the picture-in-picture window's, the element's own
            // controls) catches up the same way
            await until(() => end() - video.currentTime < 0.3, 3000);
            video.pause();
            await sleep(100);
            position = video.currentTime;
            send(chunks.slice(24));
            t.ok('paused again, the data comes on', await until(() => end() - position > 3.5, 3000)
                && video.currentTime === position && !card.userPaused, shown());
            playInWindow(card);
            t.ok('the element\'s own play further behind: from the live edge', await until(() => !video.paused
                && end() - video.currentTime < 1, 1500), shown());
            t.ok('one more seek, to the end of the seekable range', seeks.length === 2 && seeks[1] > position + 3,
                shown());
        },
    },

    'the play button while the stream loads: a press pauses, as its icon says, and stops the load': {
        run: async t => {
            // no IntersectionObserver: the card connects as it is attached, so the press below lands while the
            // signed address is still to come (with one, the connect waits for its first report)
            const card = make({url: 'cam', mode: 'mse', muted: true, intersection: 0});
            const asked = () => wsLog.filter(msg => msg.type === 'mse').length;
            const state = () => [card.video.paused, card.userPaused, playIcon(card), card.video.networkState,
                badge(card)];
            // the first load: the element has no source yet, and the connect plays it
            t.ok('first load: icon pause', playIcon(card) === 'mdi:pause', state());
            tool(card, 'play').click();
            t.ok('first load: the user\'s pause, icon play', card.userPaused && playIcon(card) === 'mdi:play',
                state());
            // the connect under way is dropped (a late signed address included), and the badge says why nothing
            // loads
            await sleep(1000);
            t.ok('first load: nothing asked for', sockets.length === 0 && asked() === 0, [sockets.length, asked()]);
            t.ok('first load: badge Paused, no spinner', badge(card) === 'Paused' && q(card, '.spinner').hidden,
                state());
            tool(card, 'play').click();
            t.ok('the user\'s play: MSE asked for', await until(() => openSockets() === 1 && asked() === 1, 3000),
                asked());
            t.ok('the user\'s play: plays, icon pause', await until(() => !card.video.paused
                && playIcon(card) === 'mdi:pause', 1000), state());

            // Reload stream: the teardown pauses the element without a 'pause' event, and the new connect plays it
            tool(card, 'reconnect').click();
            t.ok('reconnecting: paused element, icon pause', card.video.paused && playIcon(card) === 'mdi:pause',
                state());
            tool(card, 'play').click();
            t.ok('reconnecting: the user\'s pause, icon play', card.userPaused && playIcon(card) === 'mdi:play',
                state());
            await sleep(1000);
            t.ok('reconnecting: no connect while paused', sockets.length === 1 && openSockets() === 0
                && asked() === 1, [sockets.length, asked()]);
            t.ok('reconnecting: badge Paused', badge(card) === 'Paused', state());

            // Reload stream on a stream the user paused ends the pause: the icon says it is about to play
            tool(card, 'reconnect').click();
            t.ok('Reload stream on a paused stream: icon pause', !card.userPaused && playIcon(card) === 'mdi:pause',
                state());
            t.ok('Reload stream: plays', await until(() => sockets.length === 2 && asked() === 2
                && !card.video.paused, 3000), state());

            // the wait for a signed address (Home Assistant restarting) after Reload stream
            stand.signFail = 1;
            tool(card, 'reconnect').click();
            t.ok('sign retry: waiting', await until(() => !!card._signRetryTID, 3000));
            t.ok('sign retry: icon pause', playIcon(card) === 'mdi:pause', state());
            tool(card, 'play').click();
            t.ok('sign retry: the user\'s pause, icon play', card.userPaused && playIcon(card) === 'mdi:play',
                state());
            t.ok('sign retry: the retry dropped', !card._signRetryTID);
            await sleep(2000);
            t.ok('sign retry: no connect while paused', sockets.length === 2 && asked() === 2,
                [sockets.length, asked()]);
            t.ok('sign retry: badge Paused', badge(card) === 'Paused', state());
            tool(card, 'play').click();
            t.ok('the user\'s play: connects and plays', await until(() => sockets.length === 3 && asked() === 3
                && !card.video.paused && playIcon(card) === 'mdi:pause', 3000), state());
        },
    },

    'WebRTC: the user\'s pause closes the peer connection and keeps the last frame; play connects anew': {
        run: async t => {
            const card = make({url: 'cam', muted: true});
            const offers = () => wsLog.filter(msg => msg.type === 'webrtc/offer').length;
            const shown = () => [card.pc && card.pc.connectionState, card.video.readyState, centrePixel(card.video)];
            t.ok('offer sent', await until(() => !!card.pc && openSockets() === 1 && offers() === 1, 3000));
            // a real peer answers: upstream itself hands the card its video once connected
            let closePeer = await answerOffer(sockets[0]);
            try {
                t.ok('WebRTC: plays the peer\'s frames', await until(() => card.video.srcObject instanceof MediaStream
                    && !card.video.paused && isRed(centrePixel(card.video)), 8000), shown());
                const old = card.pc;
                const stream = card.video.srcObject;
                const [track] = stream.getVideoTracks();
                const offered = offers();
                tool(card, 'play').click();
                t.ok('paused by the play button', card.video.paused);
                t.ok('paused: the peer connection and the socket closed', card.pc === null
                    && old.signalingState === 'closed' && openSockets() === 0, [old.signalingState, openSockets()]);
                // closing the connection ended the track the video shows: its last frame stays all the same
                await sleep(500);
                t.ok('paused: the track ended, its last frame kept', track.readyState === 'ended'
                    && card.video.srcObject === stream && isRed(centrePixel(card.video)), [track.readyState, shown()]);

                // a failure reported for the closed connection (upstream ignores one that is no longer this.pc,
                // the card ends no talk it does not carry): nothing connects
                Object.defineProperty(old, 'connectionState', {configurable: true, value: 'failed'});
                old.dispatchEvent(new Event('connectionstatechange'));
                await sleep(500);
                t.ok('no reconnect while paused', card.pc === null && sockets.length === 1, sockets.length);
                t.ok('still paused, badge RTC, the frame kept', card.video.paused && badge(card) === 'RTC'
                    && isRed(centrePixel(card.video)), [badge(card), shown()]);

                tool(card, 'play').click();
                t.ok('the user\'s play: a new peer connection offered', await until(() => card.pc && card.pc !== old
                    && sockets.length === 2 && offers() > offered, 3000), [sockets.length, offers()]);
                closePeer();
                closePeer = await answerOffer(sockets[1]);
                t.ok('the user\'s play: plays the new connection\'s frames', await until(() => card.video.srcObject
                    !== stream && !card.video.paused && isRed(centrePixel(card.video)), 8000), shown());
            } finally {
                closePeer();
            }
        },
    },

    'mjpeg: the user\'s pause stops the frames; play starts them again': {
        run: async t => {
            // go2rtc's side: a frame every 100 ms on every open socket, as long as it stays open
            let n = 0;
            const feed = setInterval(() => {
                for (const ws of sockets) {
                    if (ws.readyState !== 1) continue;
                    const frame = new Uint8Array([0xff, 0xd8, n++ & 0xff, 0xff, 0xd9]).buffer;
                    ws.dispatchEvent(new MessageEvent('message', {data: frame}));
                }
            }, 100);
            try {
                const card = make({url: 'cam', mode: 'mjpeg', muted: true});
                const changes = async ms => {
                    const first = card.video.poster;
                    await sleep(ms);
                    return card.video.poster !== first;
                };
                t.ok('frames arrive', await until(() => card.video.poster.startsWith('data:image/jpeg'), 3000)
                    && await changes(500));
                tool(card, 'play').click();
                t.ok('paused: the socket closed', card.userPaused && openSockets() === 0, openSockets());
                t.ok('paused: the frame stays', !await changes(1000) && card.video.poster.startsWith('data:image/jpeg'));
                tool(card, 'play').click();
                t.ok('the user\'s play: a new socket', await until(() => sockets.length === 2 && openSockets() === 1,
                    3000), sockets.length);
                t.ok('the user\'s play: frames again', await until(() => wsLog.filter(m => m.type === 'mjpeg')
                    .length === 2, 3000) && await changes(500));
            } finally {
                clearInterval(feed);
            }
        },
    },

    'hls.js: the user\'s pause stops the downloads; play starts from the live edge': {
        run: async t => {
            const url = live();
            const key = url.split('/').slice(-2)[0];
            const loads = () => performance.getEntriesByType('resource').filter(e => e.name.includes(key)).length;
            const card = make({hls: url, hls_engine: 'hlsjs', muted: true});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            tool(card, 'play').click();
            await sleep(200);
            const before = loads();
            // the fixture's segments last a second: a paused live stream would fetch playlists and segments on
            await sleep(3000);
            t.ok('paused: nothing downloaded', loads() === before, loads() - before);
            t.ok('paused: the frame kept', card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
            tool(card, 'play').click();
            t.ok('the user\'s play: plays', await until(() => !card.video.paused) && await advancing(card),
                card.statusLog);
            const edge = card.hlsPlayer.liveSyncPosition;
            t.ok('the user\'s play: at the live edge, not where it paused', edge !== null
                && Math.abs(card.video.currentTime - edge) < 3, [card.video.currentTime, edge]);
        },
    },

    'hls.js recording: the user\'s pause keeps the player; play goes on from where it paused': {
        run: async t => {
            const card = make({hls: `/fixtures/vod/vod-${Date.now()}/index.m3u8`, hls_engine: 'hlsjs', muted: true});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs') && card.video.currentTime > 1.5),
                card.statusLog);
            t.ok('a recording', card.hlsPlayer.recording);
            tool(card, 'play').click();
            const position = card.video.currentTime;
            await sleep(1000);
            // a new start would begin the recording again from its start
            t.ok('paused: the player kept', card.video.paused && card.userPaused && !card.hlsPlayer.suspended
                && !card._pauseStopped && hlsjs.created === 1, [card.hlsPlayer.suspended, hlsjs.created]);
            tool(card, 'play').click();
            t.ok('the user\'s play: plays on, the same player', await until(() => !card.video.paused)
                && await advancing(card) && hlsjs.created === 1, [card.statusLog, hlsjs.created]);
            t.ok('the user\'s play: from where it paused', card.video.currentTime >= position
                && card.video.currentTime < position + 2.5, [position, card.video.currentTime]);
        },
    },

    'native HLS: the user\'s pause keeps the source; play catches up with live': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'native', muted: true});
            t.ok('plays natively', await until(() => playsWith(card, 'native')) && await advancing(card),
                card.statusLog);
            t.ok('live, not a recording', !card.hlsPlayer.recording);
            tool(card, 'play').click();
            const position = card.video.currentTime;
            // the browser's own HLS cannot stop loading without dropping its source, and the frame with it
            t.ok('paused: the source kept', card.video.paused && card.userPaused && !card._pauseStopped
                && card.video.src.includes('/fixtures/live/'), card.video.src);
            // the fixture's segments last a second: live moves on meanwhile
            await sleep(4000);
            // Chrome's own HLS reports no seekable range for live and moves on by itself; Safari's has one, and
            // only the catch-up (upstream's jump to its end) leaves the paused position there
            let catchUps = 0;
            card.resumePlayhead = function () {
                catchUps++;
                return Object.getPrototypeOf(this).resumePlayhead.call(this);
            };
            tool(card, 'play').click();
            t.ok('the user\'s play: plays', await until(() => !card.video.paused) && await advancing(card),
                card.statusLog);
            t.ok('the user\'s play: catches up with live, once', catchUps === 1, catchUps);
            t.ok('the user\'s play: near live, not where it paused', card.video.currentTime > position + 2,
                [position, card.video.currentTime]);
        },
    },

    'native HLS outside Chromium: the user\'s pause drops the source and keeps its frame, as far as it can': {
        options: {webkit: true},
        run: async t => {
            t.ok('the card takes this for Safari', !navigator.userAgentData && navigator.vendor !== 'Google Inc.');
            const url = live();
            const key = url.split('/').slice(-2)[0];
            const loads = () => performance.getEntriesByType('resource').filter(e => e.name.includes(key)).length;
            const card = make({hls: url, hls_engine: 'native', muted: true});
            const state = () => [card.video.paused, card.userPaused, card._pauseStopped, card.hlsActive,
                card.video.networkState, badge(card), playIcon(card)];
            t.ok('plays natively', await until(() => playsWith(card, 'native')) && await advancing(card),
                card.statusLog);
            t.ok('its loads are seen', loads() > 0, loads());
            tool(card, 'play').click();
            // Safari's own HLS goes on loading a paused live stream: the source goes, its frame stays in the poster
            const pixel = await frozenPixel(card);
            t.ok('paused: the source dropped', card.video.paused && card.userPaused && card._pauseStopped
                && !card.hlsActive && !card.video.getAttribute('src')
                && card.video.networkState === HTMLMediaElement.NETWORK_EMPTY, state());
            t.ok('paused: the frame kept in the poster', pixel && pixel[3] === 255, pixel);
            const loaded = loads();
            await sleep(2500);
            t.ok('paused: nothing loads', loads() === loaded && !card.hlsActive, [loaded, loads()]);
            t.ok('paused: icon play', card.video.paused && playIcon(card) === 'mdi:play', state());
            tool(card, 'play').click();
            t.ok('the user\'s play: plays the stream again', await until(() => playsWith(card, 'native'))
                && await advancing(card), [card.statusLog, state()]);
            t.ok('the user\'s play: the frozen frame gone from the poster', !card.video.getAttribute('poster'),
                (card.video.getAttribute('poster') || '').slice(0, 40));
            card.remove();

            // the exceptions: with ui: false the video's own controls need the source to play again
            const bare = make({hls: live(), hls_engine: 'native', muted: true, ui: false});
            t.ok('ui: false: plays natively', await until(() => playsWith(bare, 'native')), bare.statusLog);
            Object.defineProperty(navigator, 'userActivation', {configurable: true, value: {isActive: true}});
            try {
                bare.video.pause();
                t.ok('ui: false: the user\'s pause', await until(() => bare.userPaused, 1000));
            } finally {
                delete navigator.userActivation;
            }
            t.ok('ui: false: the source kept', bare.hlsActive && !bare._pauseStopped
                && bare.video.src.includes('/fixtures/live/'), bare.video.src);
            bare.remove();

            // another origin's playlist taints the video: no frame to keep, so the source stays
            const foreign = make({hls: live('foreign', OTHER), hls_engine: 'native', muted: true});
            t.ok('another origin: plays natively', await until(() => playsWith(foreign, 'native')),
                foreign.statusLog);
            tool(foreign, 'play').click();
            t.ok('another origin: paused, the source kept', foreign.video.paused && foreign.userPaused
                && foreign.hlsActive && !foreign._pauseStopped && foreign.video.src.includes('/fixtures/live/')
                && !foreign.video.getAttribute('poster'), foreign.video.src);
        },
    },

    'picture-in-picture: play in the window of a removed card connects the stream its pause stopped': {
        run: async t => {
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.DISCONNECT_TIMEOUT = 300;
            const asked = () => wsLog.filter(msg => msg.type === 'mse').length;
            t.ok('MSE asked for, playing', await until(() => openSockets() === 1 && asked() === 1
                && !card.video.paused, 3000), [asked(), card.video.paused]);
            tool(card, 'play').click();
            t.ok('paused before the window: the socket closed', card.userPaused && openSockets() === 0,
                openSockets());
            // the browser's own event: a page cannot open a real window without a user gesture
            card.video.dispatchEvent(new Event('enterpictureinpicture'));
            card.remove();
            await sleep(600);
            // the window's play button: the user's play, on a card out of the DOM
            Object.defineProperty(navigator, 'userActivation', {configurable: true, value: {isActive: true}});
            try {
                HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
                t.ok('play in the window: a new socket asks for MSE', await until(() => sockets.length === 2
                    && openSockets() === 1 && asked() === 2, 3000), [sockets.length, asked()]);
            } finally {
                delete navigator.userActivation;
            }
            t.ok('plays on, not paused', !card.userPaused && !card.video.paused);
            // closing the window of a removed card stops it
            card.video.dispatchEvent(new Event('leavepictureinpicture'));
            t.ok('window closed: stopped', await until(() => openSockets() === 0, 3000), openSockets());
        },
    },

    'picture-in-picture: play in the window of a removed card restarts it after an error (MSE, WebRTC)': {
        run: async t => {
            const state = card => [badge(card), playIcon(card), card.streamFailed, card.isConnected, sockets.length,
                openSockets(), asked('mse'), asked('webrtc/offer')];
            const mse = make({url: 'cam', mode: 'mse', muted: true});
            mse.DISCONNECT_TIMEOUT = 300;
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state(mse));
            // the browser's own event: a page cannot open a real window without a user gesture
            mse.video.dispatchEvent(new Event('enterpictureinpicture'));
            mse.remove();
            await sleep(600);
            t.ok('removed in the window: still connected', openSockets() === 1, state(mse));
            sockets[0].reply({type: 'error', value: 'mse: streams: stream not found'});
            t.ok('MSE: final', await until(() => mse.streamFailed, 3000), state(mse));
            playInWindow(mse);
            t.ok('MSE: play in the window, a new socket asks for MSE', await until(() => sockets.length === 2
                && openSockets() === 1 && asked('mse') === 2, 3000), state(mse));
            mse.video.dispatchEvent(new Event('leavepictureinpicture'));
            t.ok('MSE: window closed, stopped', await until(() => openSockets() === 0, 3000), state(mse));

            const rtc = make({url: 'cam', mode: 'webrtc', muted: true});
            rtc.DISCONNECT_TIMEOUT = 300;
            t.ok('WebRTC: offer sent', await until(() => openSockets() === 1 && asked('webrtc/offer') === 1, 3000),
                state(rtc));
            rtc.video.dispatchEvent(new Event('enterpictureinpicture'));
            rtc.remove();
            await sleep(600);
            sockets.at(-1).reply({type: 'error', value: 'webrtc/offer: codecs not matched'});
            t.ok('WebRTC: final', await until(() => rtc.streamFailed, 3000), state(rtc));
            playInWindow(rtc);
            t.ok('WebRTC: play in the window, a new socket and offer', await until(() => sockets.length === 4
                && openSockets() === 1 && asked('webrtc/offer') === 2, 3000), state(rtc));
            rtc.video.dispatchEvent(new Event('leavepictureinpicture'));
        },
    },

    'picture-in-picture: play in the window of a removed card restarts hls.js after its final error': {
        options: {hlsjs: 'missing'},
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            card.DISCONNECT_TIMEOUT = 300;
            t.ok('hls.js missing: final', await until(() => card.streamFailed), card.statusLog);
            card.video.dispatchEvent(new Event('enterpictureinpicture'));
            card.remove();
            await sleep(600);
            await setHlsJs('ok');
            playInWindow(card);
            t.ok('play in the window: hls.js plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            card.video.dispatchEvent(new Event('leavepictureinpicture'));
        },
    },

    'picture-in-picture: a removed card in the window keeps asking Home Assistant to sign, and stops once it closes': {
        run: async t => {
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            card.DISCONNECT_TIMEOUT = 300;
            const state = () => [badge(card), statusText(card), signs(), !!card._signRetryTID, sockets.length,
                openSockets()];
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
            card.video.dispatchEvent(new Event('enterpictureinpicture'));
            card.remove();
            // a hidden tab does not stop what the window shows either
            setHidden(true);
            await sleep(600);
            t.ok('removed in the window: still connected', openSockets() === 1, state());
            // Home Assistant restarts: go2rtc's socket closes, upstream connects again, signing fails
            stand.signFail = 1000;
            sockets[0].close();
            t.ok('signing fails', await until(() => !!card._signRetryTID, 3000), state());
            let n = signs();
            await sleep(1200);
            t.ok('removed in the window: asked again with backoff', signs() >= n + 2, state());
            stand.signFail = 0;
            n = signs();
            card.hass.connection.fire('ready');
            t.ok('connection back: asked at once, MSE asked for again', await until(() => openSockets() === 1
                && asked('mse') === 2, 1000) && signs() === n + 1, state());

            // the window closes: the removed card stops, and so does a retry
            stand.signFail = 1000;
            sockets.at(-1).close();
            t.ok('failing again', await until(() => !!card._signRetryTID, 3000), state());
            card.video.dispatchEvent(new Event('leavepictureinpicture'));
            await sleep(600);
            n = signs();
            await sleep(1000);
            t.ok('window closed: no more requests, the retry stopped', signs() === n && !card._signRetryTID
                && card._signFailures === 0, state());
            setHidden(false);
            stand.signFail = 0;
        },
    },

    'talk: a pause while talking keeps the call; ending the talk stops the stream; talk on a stopped stream says so': {
        run: async t => {
            // the microphone: a silent track of the page's own
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            try {
                const card = make({url: 'cam', mode: 'webrtc', media: 'video,audio,microphone', muted: true});
                const notes = [];
                card.notify = message => notes.push(message);
                t.ok('peer connection with a send channel', await until(() => card.pc
                    && card.pc.getTransceivers().some(tr => tr.direction === 'sendonly'), 3000));
                const pc = card.pc;
                Object.defineProperty(pc, 'connectionState', {configurable: true, value: 'connected'});
                await card.toggleMicrophone();
                t.ok('talking', !!card.micTrack, notes);

                tool(card, 'play').click();
                t.ok('paused while talking: the call goes on', card.userPaused && card.pc === pc
                    && openSockets() === 1, [card.pc === pc, openSockets()]);
                await card.toggleMicrophone();
                t.ok('the talk ended: the stream stopped', !card.micTrack && card.pc === null && openSockets() === 0,
                    [!!card.micTrack, openSockets()]);

                await card.toggleMicrophone();
                t.ok('talk on the stopped stream: says to press play', notes.at(-1) === card.t('micPaused')
                    && !card.micTrack, notes);
            } finally {
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'talk: a pause the talk kept going holds through a hidden tab\'s teardown': {
        run: async t => {
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            try {
                const card = make({url: 'cam', mode: 'webrtc', media: 'video,audio,microphone', muted: true});
                const state = () => [card.video.paused, card.userPaused, card._pauseStopped, !!card.micTrack,
                    sockets.length, openSockets(), badge(card), playIcon(card)];
                t.ok('peer connection with a send channel', await until(() => card.pc
                    && card.pc.getTransceivers().some(tr => tr.direction === 'sendonly'), 3000));
                Object.defineProperty(card.pc, 'connectionState', {configurable: true, value: 'connected'});
                await card.toggleMicrophone();
                t.ok('talking', !!card.micTrack, state());
                tool(card, 'play').click();
                t.ok('paused while talking: the call goes on', card.userPaused && !card._pauseStopped
                    && openSockets() === 1, state());

                // the hidden tab's timer ends the call and the stream: the pause the talk spared stays
                card.DISCONNECT_TIMEOUT = 300;
                setHidden(true);
                await sleep(600);
                t.ok('hidden: the call and the stream torn down', !card.micTrack && card.pc === null
                    && openSockets() === 0, state());
                const opened = sockets.length;
                setHidden(false);
                await sleep(1000);
                t.ok('return: nothing connects while paused', sockets.length === opened && openSockets() === 0
                    && card._pauseStopped, state());
                t.ok('return: still paused, badge Paused, icon play', card.video.paused && card.userPaused
                    && badge(card) === 'Paused' && playIcon(card) === 'mdi:play', state());
                tool(card, 'play').click();
                t.ok('the user\'s play: connects again', await until(() => sockets.length === opened + 1
                    && openSockets() === 1 && !!card.pc, 3000), state());
            } finally {
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'picture-in-picture: a pause made before the window survives closing it, one made in it does not': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            tool(card, 'play').click();
            await sleep(100);
            // the browser's own events: a page cannot open a real window without a user gesture
            card.video.dispatchEvent(new Event('enterpictureinpicture'));
            await sleep(100);
            card.video.dispatchEvent(new Event('leavepictureinpicture'));
            await sleep(800);
            t.ok('paused before the window: still paused once it closed', card.video.paused);
            t.ok('paused before the window: loading stays stopped', card.hlsPlayer.suspended && hlsjs.created === 1,
                hlsjs.created);

            tool(card, 'play').click();
            t.ok('the user\'s play: plays, the stream started afresh', await advancing(card) && hlsjs.created === 2,
                hlsjs.created);
            card.video.dispatchEvent(new Event('enterpictureinpicture'));
            await sleep(100);
            // the window's own pause button: a user's pause, which the card cannot tell from the close button's
            Object.defineProperty(navigator, 'userActivation', {configurable: true, value: {isActive: true}});
            try {
                card.video.pause();
                t.ok('paused in the window: taken for the user\'s', await until(() => card.userPaused, 1000));
            } finally {
                delete navigator.userActivation;
            }
            // closing the window decides whether the pause was the user's: loading waits for that
            t.ok('paused in the window: still loading', !card.hlsPlayer.suspended);
            await sleep(100);
            card.video.dispatchEvent(new Event('leavepictureinpicture'));
            t.ok('paused in the window: plays once it closed, the same stream', await advancing(card)
                && hlsjs.created === 2, [card.statusLog, hlsjs.created]);

            // the card's own button while the window is open: the user's beyond doubt. 'Back to tab' does not
            // pause, and the close button finds the video paused already
            card.video.dispatchEvent(new Event('enterpictureinpicture'));
            await sleep(100);
            Object.defineProperty(navigator, 'userActivation', {configurable: true, value: {isActive: true}});
            try {
                tool(card, 'play').click();
                // its 'pause' event, which with the gesture passes isUserPause() too
                await sleep(200);
            } finally {
                delete navigator.userActivation;
            }
            t.ok('card button in the window: paused by the user', card.video.paused && card.userPaused);
            // nothing for the close button to decide: the window holds the paused frame and loads nothing more
            t.ok('card button in the window: loading stopped at once', card.hlsPlayer.suspended);
            card.video.dispatchEvent(new Event('leavepictureinpicture'));
            await sleep(800);
            t.ok('card button in the window: still paused once it closed', card.video.paused && card.userPaused,
                card.statusLog);
            t.ok('card button in the window: loading still stopped once it closed', card.hlsPlayer.suspended
                && hlsjs.created === 2, hlsjs.created);
            tool(card, 'play').click();
            t.ok('the user\'s play: plays, the stream started afresh', await advancing(card) && hlsjs.created === 3,
                hlsjs.created);
        },
    },

    'iOS native fullscreen with ui: false: the pause on leaving it goes, one made before it stays': {
        run: async t => {
            // an iPhone: no element fullscreen, only the video's own; the card checks once, as it starts
            const requestFullscreen = Object.getOwnPropertyDescriptor(Element.prototype, 'requestFullscreen');
            delete Element.prototype.requestFullscreen;
            HTMLVideoElement.prototype.webkitEnterFullscreen = function () {};
            let card;
            try {
                card = make({hls: live(), hls_engine: 'hlsjs', muted: true, ui: false});
            } finally {
                Object.defineProperty(Element.prototype, 'requestFullscreen', requestFullscreen);
                delete HTMLVideoElement.prototype.webkitEnterFullscreen;
            }
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')) && await advancing(card),
                card.statusLog);
            Object.defineProperty(navigator, 'userActivation', {configurable: true, value: {isActive: true}});
            try {
                // iOS pauses the video as its fullscreen ends, and that pause comes with the tap on Done
                card.video.dispatchEvent(new Event('webkitbeginfullscreen'));
                await sleep(100);
                card.video.pause();
                t.ok('the pause on leaving: taken for the user\'s at first', await until(() => card.userPaused, 1000));
                // stopping would blank the picture under the fullscreen player and connect anew on leaving it
                t.ok('the pause on leaving: loading goes on while in fullscreen', !card.hlsPlayer.suspended
                    && !card._pauseStopped);
                card.video.dispatchEvent(new Event('webkitendfullscreen'));
                t.ok('the pause on leaving: dropped, the same stream plays on', await until(() => !card.userPaused,
                    2000) && await advancing(card) && hlsjs.created === 1 && !card.hlsPlayer.suspended,
                    [card.statusLog, hlsjs.created]);

                card.video.pause();
                t.ok('paused before fullscreen: the user\'s, loading stopped', await until(() => card.userPaused, 1000)
                    && card.hlsPlayer.suspended);
                card.video.dispatchEvent(new Event('webkitbeginfullscreen'));
                await sleep(100);
                card.video.dispatchEvent(new Event('webkitendfullscreen'));
                await sleep(1500);
                t.ok('paused before fullscreen: still paused after it', card.video.paused && card.userPaused);
                t.ok('paused before fullscreen: loading stays stopped', card.hlsPlayer.suspended
                    && hlsjs.created === 1, hlsjs.created);
            } finally {
                delete navigator.userActivation;
            }
        },
    },

    'native controls: a pause with a user gesture is kept, a pause by the browser is not': {
        run: async t => {
            const stage = document.getElementById('stage');
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true, ui: false});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            const blip = async () => {
                setHidden(true);
                await sleep(100);
                setHidden(false);
                await sleep(800);
            };
            const activation = isActive => Object.defineProperty(navigator, 'userActivation',
                {configurable: true, value: {isActive}});
            try {
                // the element's own controls: a pause that comes with the user's gesture
                activation(true);
                card.video.pause();
                t.ok('gesture: the user\'s pause', await until(() => card.userPaused, 1000));
                t.ok('gesture: loading stopped, the controls keep their source', card.hlsPlayer.suspended
                    && !!card.video.getAttribute('src'));
                await blip();
                t.ok('gesture: still paused after a return', card.video.paused && hlsjs.created === 1);
                card.video.play().catch(() => {});
                t.ok('the element\'s own play ends the pause', await until(() => !card.userPaused, 1000));
                t.ok('the element\'s own play: the stream started afresh', await until(() => hlsjs.created === 2,
                    2000), hlsjs.created);
                await blip();
                t.ok('the element\'s own play: plays on after a return', await advancing(card));

                // no gesture (audio focus lost, headphones unplugged): the browser's pause
                activation(false);
                card.video.pause();
                await sleep(200);
                t.ok('no gesture: not the user\'s', !card.userPaused);
                await blip();
                t.ok('no gesture: a return plays', await advancing(card));

                // a hidden page (Chrome on Android pauses a background video)
                activation(true);
                setHidden(true);
                card.video.pause();
                await sleep(200);
                t.ok('hidden page: not the user\'s', !card.userPaused);
                setHidden(false);
                t.ok('hidden page: a return plays', await advancing(card));

                // the browser pauses a video removed from the page
                card.remove();
                await sleep(200);
                t.ok('removed: paused, not by the user', card.video.paused && !card.userPaused);
                stage.appendChild(card);
                t.ok('re-attached: plays', await advancing(card));
            } finally {
                delete navigator.userActivation;
            }
        },
    },

    'Reload stream, a stream switch and a new source play a stream the user paused': {
        run: async t => {
            const card = make({streams: [{hls: live(), hls_engine: 'hlsjs'}, {hls: live(), hls_engine: 'hlsjs'}],
                muted: true});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            // the play button toggles: press it only on a playing card, so each step starts from the user's pause
            const pause = label => {
                if (!card.video.paused) tool(card, 'play').click();
                t.ok(`${label}: paused by the user`, card.video.paused && card.userPaused);
            };
            pause('before Reload stream');
            tool(card, 'reconnect').click();
            t.ok('Reload stream: plays', await until(() => playsWith(card, 'hlsjs')) && await advancing(card),
                card.statusLog);
            pause('before the switch');
            switchTo(t, card, 1);
            t.ok('stream switch: plays', await until(() => playsWith(card, 'hlsjs')) && await advancing(card),
                card.statusLog);
            pause('before the new source');
            card.setConfig({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('new source: plays', await until(() => playsWith(card, 'hlsjs')) && await advancing(card),
                card.statusLog);
        },
    },

    'a new source on a card paused out of sight plays on return, though the user had paused the old one': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            tool(card, 'play').click();
            t.ok('paused by the user', card.video.paused && card.userPaused);
            card.DISCONNECT_TIMEOUT = 300;
            setHidden(true);
            await sleep(600);
            t.ok('paused while hidden, loading stopped', card.hlsPlayer.suspended && card.video.paused);
            card.setConfig({hls: live('next'), hls_engine: 'hlsjs', muted: true});
            await sleep(300);
            t.ok('new source not started out of sight', !card.hlsActive, card.statusLog);
            t.ok('the old source\'s pause is gone', !card.userPaused);
            setHidden(false);
            t.ok('new source plays on return', await until(() => playsWith(card, 'hlsjs')) && await advancing(card),
                card.statusLog);
            t.ok('from the new playlist', hlsjs.live.size === 1 && [...hlsjs.live][0].url.includes('/next-'),
                [...hlsjs.live].map(h => h.url));
        },
    },

    'autoplay refused with sound: a pause the user made meanwhile survives the muted retry': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs'});
            t.ok('plays with sound', await until(() => playsWith(card, 'hlsjs')) && !card.video.muted,
                card.statusLog);
            // the element refuses play() a moment later, as Chrome refuses autoplay with sound
            let calls = 0;
            card.video.play = () => {
                calls++;
                return new Promise((resolve, reject) => setTimeout(() => {
                    reject(new DOMException('autoplay with sound', 'NotAllowedError'));
                }, 300));
            };
            try {
                // nothing meanwhile: the retry plays muted
                card.play();
                await sleep(500);
                t.ok('refused: retried muted', card.video.muted && calls === 2, [card.video.muted, calls]);

                // the user pauses while play() is pending: a muted retry would end that pause
                card.video.muted = false;
                calls = 0;
                card.play();
                tool(card, 'play').click();
                t.ok('paused by the user meanwhile', card.userPaused && card.video.paused);
                await sleep(500);
                t.ok('refused after the pause: no muted retry', !card.video.muted && calls === 1,
                    [card.video.muted, calls]);
                t.ok('still paused', card.video.paused && card.userPaused);
            } finally {
                delete card.video.play;
            }
            tool(card, 'play').click();
            t.ok('the user\'s play: plays', await advancing(card), card.statusLog);
        },
    },

    'autoplay refused: the play icon says what a press does before the stream has a source': {
        run: async t => {
            // Firefox's "Block Audio and Video", iOS Low Power Mode: every play() without the user is refused,
            // muted too. The IntersectionObserver's first report calls play() on the element before any source
            const play = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function () {
                return Promise.reject(new DOMException('autoplay refused', 'NotAllowedError'));
            };
            let card, mjpeg;
            try {
                // WebRTC: the stand never answers the offer, so the element gets no source (a slow negotiation)
                card = make({url: 'cam', mode: 'webrtc', muted: true});
                t.ok('no source yet', await until(() => openSockets() === 1, 3000)
                    && card.video.networkState === HTMLMediaElement.NETWORK_EMPTY, card.video.networkState);
                t.ok('refused before a source: icon play', await until(() => playIcon(card) === 'mdi:play', 1000),
                    [playIcon(card), card.video.paused, card.autoplayRefused]);
                t.ok('no user\'s pause', !card.userPaused);

                // mjpeg: the frames go to the poster and need no permission; the element's refusal changes nothing
                mjpeg = make({url: 'cam', mode: 'mjpeg', muted: true});
                t.ok('mjpeg: asked for', await until(() => wsLog.some(msg => msg.type === 'mjpeg'), 3000));
                await sleep(300);
                t.ok('mjpeg: refused element, icon pause', mjpeg.video.paused && playIcon(mjpeg) === 'mdi:pause',
                    [mjpeg.video.paused, playIcon(mjpeg), mjpeg.autoplayRefused]);
                tool(mjpeg, 'play').click();
                t.ok('mjpeg: the press pauses', mjpeg.userPaused && playIcon(mjpeg) === 'mdi:play');
                // the pause stopped the frames: the next press starts them again
                tool(mjpeg, 'play').click();
                t.ok('mjpeg: the next press plays (icon pause)', await until(() => !mjpeg.userPaused
                    && playIcon(mjpeg) === 'mdi:pause', 3000), [mjpeg.userPaused, playIcon(mjpeg)]);
            } finally {
                HTMLMediaElement.prototype.play = play;
            }
            // the user's press means play, as the icon says (with the user's gesture the browser lets it play)
            tool(card, 'play').click();
            t.ok('the press plays: not the user\'s pause', !card.userPaused, card.userPaused);
            t.ok('the press plays: icon pause, refusal gone', await until(() => !card.video.paused
                && playIcon(card) === 'mdi:pause' && !card.autoplayRefused, 1000),
                [card.video.paused, playIcon(card), card.autoplayRefused]);
        },
    },

    'the play icon from the first render': {
        run: async t => {
            // a card created while the browser refuses autoplay and nothing gives it a source yet: the icon is
            // computed by the render, not left at the markup's default
            const card = document.createElement('speakeasy-card');
            card.setConfig({url: 'cam', mode: 'webrtc', muted: true, intersection: 0});
            card.hass = makeHass(lang);
            card.autoplayRefused = true;
            document.getElementById('stage').appendChild(card);
            t.ok('first render: icon play', playIcon(card) === 'mdi:play', playIcon(card));
            const fresh = make({url: 'cam', mode: 'mse', muted: true});
            t.ok('fresh card about to play: icon pause', playIcon(fresh) === 'mdi:pause', playIcon(fresh));
        },
    },

    // --- after the final HLS error, play starts the stream again (hlsFailed)

    'hls: after the final error play shows play and starts the stream again': {
        options: {hlsjs: 'missing'},
        run: async t => {
            const config = {hls: live(), hls_engine: 'hlsjs', muted: true};
            const card = make({...config});
            t.ok('final error', await until(() => badge(card) === 'error'), card.statusLog);
            t.ok('icon play', playIcon(card) === 'mdi:play', [playIcon(card), card.video.paused]);
            card.setConfig({...config});
            t.ok('a live edit keeps the icon', playIcon(card) === 'mdi:play', playIcon(card));
            await setHlsJs('ok');
            const statuses = card.statusLog.length;
            tool(card, 'play').click();
            t.ok('play: plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            check(t, 'play: statuses', card.statusLog.slice(statuses, statuses + 2), ['loading:hlsjs', 'playing:hlsjs']);
            t.ok('clock advances', await advancing(card));
            t.ok('icon pause', playIcon(card) === 'mdi:pause', playIcon(card));
            const requests = hlsJsRequests();
            t.ok('hls.js asked again under another URL', requests.length === 2
                && requests[1] === requests[0] + '?retry=1', requests);
        },
    },

    'hls: a stream that played and then failed for good: play starts it again': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('plays with hls.js', await until(() => (card.statusLog || []).includes('playing:hlsjs'))
                && await advancing(card), card.statusLog);
            fatal('networkError', 'levelLoadError');
            t.ok('restarted', await until(() => hlsjs.created === 2 && hlsjs.live.size === 1), hlsjs.created);
            fatal('networkError', 'levelLoadError');
            t.ok('final error', await until(() => badge(card) === 'error', 5000), card.statusLog);
            // the player's reset is a load(): paused without a 'pause' event
            t.ok('paused, icon play', card.video.paused && playIcon(card) === 'mdi:play',
                [card.video.paused, playIcon(card)]);
            tool(card, 'play').click();
            t.ok('play: a new hls.js plays', await until(() => hlsjs.created === 3 && hlsjs.live.size === 1
                && playsWith(card, 'hlsjs')), [hlsjs.created, card.statusLog]);
            t.ok('badge HLS.JS', await badgeBecomes(card, 'HLS.JS'), badge(card));
            t.ok('icon pause', playIcon(card) === 'mdi:pause', playIcon(card));
        },
    },

    'hls with ui: false: after the final error the badge starts the stream again, so does a play on the video': {
        options: {hlsjs: 'missing'},
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true, ui: false});
            // why the badge: Chrome greys out the video's own play button on an element left without a source
            const sourceless = () => [HTMLMediaElement.NETWORK_EMPTY, HTMLMediaElement.NETWORK_NO_SOURCE]
                .includes(card.video.networkState);
            t.ok('final error', await until(() => (card.statusLog || []).includes('error:null')), card.statusLog);
            // a failure this fast can beat the 'play' of the card's own play(): that late 'play' tries nothing
            // (bindRestartOnPlay)
            await sleep(1000);
            t.ok('final error, settled', card.statusLog[card.statusLog.length - 1] === 'error:null'
                && badge(card) === 'error', [card.statusLog, badge(card)]);
            t.ok('one attempt', hlsJsRequests().length === 1, hlsJsRequests());
            t.ok('no source left', sourceless(), card.video.networkState);
            await setHlsJs('ok');
            let statuses = card.statusLog.length;
            q(card, '.mode').click();
            t.ok('badge: plays with hls.js', await until(() => playsWith(card, 'hlsjs')),
                card.statusLog.slice(statuses));

            fatal('networkError', 'levelLoadError');
            t.ok('restarted', await until(() => hlsjs.created === 2 && hlsjs.live.size === 1), hlsjs.created);
            fatal('networkError', 'levelLoadError');
            t.ok('final error again', await until(() => badge(card) === 'error', 5000), card.statusLog);
            t.ok('no source left again', sourceless(), card.video.networkState);
            // a play that does reach the element (bindRestartOnPlay): its own play(), not the card's
            statuses = card.statusLog.length;
            HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
            t.ok('a play on the video: a new hls.js plays', await until(() => hlsjs.created === 3
                && playsWith(card, 'hlsjs')), card.statusLog.slice(statuses));
        },
    },

    'hls: a play the card queued before a fast final error does not try again': {
        options: {hlsjs: 'missing'},
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            // the card's own play() on the element that has no source yet, as on a return to view: its 'play' is
            // queued, and hls.js's 404 may come before it
            card.play();
            t.ok('final error', await until(() => badge(card) === 'error'), card.statusLog);
            t.ok('the error found the element playing', !card.video.paused);
            // that queued 'play', whenever it comes
            card.video.dispatchEvent(new Event('play'));
            await sleep(500);
            t.ok('no second attempt', hlsJsRequests().length === 1 && badge(card) === 'error',
                [hlsJsRequests(), badge(card)]);
            // a play after a pause is a new one: it tries again
            card.video.pause();
            HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
            t.ok('a play after a pause: tries again', await until(() => hlsJsRequests().length === 2, 3000),
                hlsJsRequests());
        },
    },

    'go2rtc mode hls: play after the final error asks go2rtc again': {
        run: async t => {
            // a variant go2rtc does not serve: 404 from the start, so the playlist never played and is not renewed
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            const card = make({url: 'cam', mode: 'hls', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            t.ok('final error', await until(() => badge(card) === 'error'), card.statusLog);
            // go2rtc sends nothing more after the playlist: the socket would idle until the disconnect timer
            t.ok('socket closed at once, no reconnect', await until(() => openSockets() === 0, 300) && !card.ws
                && card.wsState === WebSocket.CLOSED, [openSockets(), !!card.ws, card.wsState]);
            await sleep(1000);
            t.ok('no renewal', sockets.length === 1, sockets.length);
            t.ok('icon play', playIcon(card) === 'mdi:play', playIcon(card));
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`;
            tool(card, 'play').click();
            t.ok('play: a new socket', await until(() => sockets.length === 2 && openSockets() === 1, 3000),
                sockets.length);
            t.ok('play: plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('go2rtc badge HLS', await badgeBecomes(card, 'HLS'), badge(card));
            await sleep(1000);
            t.ok('one connect', sockets.length === 2 && openSockets() === 1, sockets.length);
        },
    },

    'go2rtc mode hls with ui: false: after the final error the badge starts it again, the socket closed meanwhile': {
        run: async t => {
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            const card = make({url: 'cam', mode: 'hls', muted: true, ui: false});
            t.ok('final error', await until(() => badge(card) === 'error'), card.statusLog);
            t.ok('socket closed', await until(() => openSockets() === 0, 300), openSockets());
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`;
            q(card, '.mode').click();
            t.ok('badge: plays', await until(() => sockets.length === 2 && playsWith(card, 'hlsjs')),
                [sockets.length, card.statusLog]);
        },
    },

    'go2rtc mode hls with only the native engine in Chromium: the final error, no reconnect loop': {
        run: async t => {
            // Chromium refuses go2rtc's playlist natively: a media 'error', on which upstream closes the socket
            // and reconnects, to the same failure
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`;
            const card = make({url: 'cam', mode: 'hls', hls_engine: 'native', muted: true});
            card.RECONNECT_TIMEOUT = 500;
            t.ok('final error', await until(() => badge(card) === 'error', 5000), card.statusLog);
            await sleep(2000);
            t.ok('no reconnect loop', sockets.length === 1 && openSockets() === 0, [sockets.length, openSockets()]);
        },
    },

    'go2rtc webrtc,hls: HLS failing while WebRTC tries keeps the socket; WebRTC failing then closes it': {
        run: async t => {
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            const card = make({url: 'cam', mode: 'webrtc,hls', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            t.ok('HLS final error', await until(() => card.statusLog && card.statusLog.includes('error:null')),
                card.statusLog);
            await sleep(300);
            t.ok('WebRTC still trying: socket kept', openSockets() === 1 && !!card.pc, [openSockets(), !!card.pc]);
            peerState(card.pc, 'failed');
            t.ok('WebRTC failed too: socket closed', await until(() => openSockets() === 0, 1000), openSockets());
            await sleep(800);
            t.ok('no reconnect', sockets.length === 1, sockets.length);
            t.ok('error badge', badge(card) === 'error', badge(card));
        },
    },

    'go2rtc webrtc,hls: WebRTC failing first keeps the socket for HLS; HLS\'s final error then closes it': {
        run: async t => {
            // the playlist comes later
            hlsPlaylist = null;
            const card = make({url: 'cam', mode: 'webrtc,hls', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            t.ok('WebRTC trying', await until(() => !!card.pc && openSockets() === 1), openSockets());
            peerState(card.pc, 'failed');
            await sleep(200);
            t.ok('WebRTC gone, socket kept for HLS', !card.pc && openSockets() === 1, [!!card.pc, openSockets()]);
            sockets[0].reply({type: 'hls',
                value: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8'});
            t.ok('HLS final error', await until(() => badge(card) === 'error'), card.statusLog);
            t.ok('socket closed', await until(() => openSockets() === 0, 500), openSockets());
        },
    },

    'go2rtc mode hls: a playlist that played is renewed once; a renewed one that never plays closes the socket': {
        run: async t => {
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`;
            const card = make({url: 'cam', mode: 'hls', muted: true});
            card.RECONNECT_TIMEOUT = 800;
            t.ok('plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            fatal('networkError', 'levelLoadError');
            t.ok('restarted', await until(() => hlsjs.created === 2 && hlsjs.live.size === 1), hlsjs.created);
            // go2rtc dropped the session meanwhile: the renewed playlist names one it no longer serves
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            fatal('networkError', 'levelLoadError');
            t.ok('final error', await until(() => badge(card) === 'error'), card.statusLog);
            t.ok('renewal: a new socket', await until(() => sockets.length === 2 && openSockets() === 1, 3000),
                sockets.length);
            t.ok('the renewed playlist fails', await until(() => card.statusLog
                .filter(status => status === 'error:null').length === 2, 5000), card.statusLog);
            t.ok('socket closed', await until(() => openSockets() === 0, 500), openSockets());
            await sleep(1200);
            t.ok('no further reconnect', sockets.length === 2, sockets.length);
        },
    },

    'go2rtc hls,mjpeg: HLS that never plays falls back to mjpeg on the same socket': {
        run: async t => {
            const jpeg = new Uint8Array([0xff, 0xd8, 0x00, 0xff, 0xd9]).buffer;
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            const card = make({url: 'cam', mode: 'hls,mjpeg', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), playIcon(card), sockets.length, openSockets(), card._pendingModes,
                card.hlsActive, wsLog.map(m => m.type), card.statusLog];
            t.ok('HLS asked first', await until(() => asked('hls') === 1, 3000), state());
            t.ok('mjpeg asked after the final HLS error', await until(() => asked('mjpeg') === 1, 8000), state());
            t.ok('on the same socket, kept open', sockets.length === 1 && openSockets() === 1 && !!card.ws, state());
            t.ok('the HLS player stopped', !card.hlsActive && !card.hlsFailed, state());
            t.ok('not failed: mjpeg tries', !card.streamFailed && card._pendingModes.includes('mjpeg'), state());
            sockets[0].reply({type: 'mjpeg'});
            t.ok('badge MJPEG', await badgeBecomes(card, 'MJPEG'), state());
            sendData(card, jpeg);
            t.ok('the frame in the poster', card.video.poster.startsWith('data:image/jpeg'), state());
            t.ok('icon pause', playIcon(card) === 'mdi:pause', state());
            await sleep(800);
            t.ok('no reconnect, mjpeg once', sockets.length === 1 && asked('mjpeg') === 1 && asked('hls') === 1,
                state());
        },
    },

    'go2rtc hls,mjpeg: go2rtc failing mjpeg too ends the connect with the error': {
        run: async t => {
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            const card = make({url: 'cam', mode: 'hls,mjpeg', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), playIcon(card), sockets.length, openSockets(), card._pendingModes,
                card.statusLog];
            t.ok('mjpeg asked after the final HLS error', await until(() => asked('mjpeg') === 1, 8000), state());
            sockets[0].reply({type: 'error', value: 'mjpeg: codecs not matched'});
            t.ok('final: socket closed', await until(() => openSockets() === 0, 1000) && card.streamFailed, state());
            t.ok('error badge, icon play', badge(card) === 'error' && playIcon(card) === 'mdi:play', state());
            await sleep(800);
            t.ok('no reconnect', sockets.length === 1, state());
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`;
            tool(card, 'play').click();
            t.ok('play: HLS again on a new socket, and plays', await until(() => sockets.length === 2
                && asked('hls') === 2 && playsWith(card, 'hlsjs'), 8000), state());
            t.ok('no mjpeg on the new socket', asked('mjpeg') === 1, state());
        },
    },

    'go2rtc hls,mjpeg with only the native engine in Chromium: the reconnect asks for mjpeg alone': {
        run: async t => {
            // Chromium refuses go2rtc's playlist natively: a media 'error', on which upstream closes the socket
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`;
            const card = make({url: 'cam', mode: 'hls,mjpeg', hls_engine: 'native', muted: true});
            card.RECONNECT_TIMEOUT = 500;
            const state = () => [badge(card), playIcon(card), sockets.length, openSockets(), card._pendingModes,
                wsLog.map(m => m.type), card.statusLog];
            t.ok('a second socket asks for mjpeg', await until(() => sockets.length === 2 && asked('mjpeg') === 1,
                8000), state());
            t.ok('and not HLS again', asked('hls') === 1 && openSockets() === 1, state());
            sockets[1].reply({type: 'mjpeg'});
            t.ok('badge MJPEG', await badgeBecomes(card, 'MJPEG'), state());
            await sleep(1500);
            t.ok('no loop', sockets.length === 2 && openSockets() === 1, state());
            // Reload stream tries HLS again
            tool(card, 'reconnect').click();
            t.ok('Reload stream: HLS again', await until(() => asked('hls') === 2, 3000), state());
        },
    },

    'go2rtc hls (no mjpeg): the final HLS error still ends the connect, nothing else asked': {
        run: async t => {
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            const card = make({url: 'cam', mode: 'hls', muted: true});
            t.ok('final error, socket closed', await until(() => badge(card) === 'error' && openSockets() === 0, 8000),
                card.statusLog);
            t.ok('no mjpeg', asked('mjpeg') === 0, wsLog);
        },
    },

    'go2rtc webrtc,hls,mjpeg: HLS failing while WebRTC tries starts mjpeg beside it': {
        run: async t => {
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            const card = make({url: 'cam', mode: 'webrtc,hls,mjpeg', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), playIcon(card), openSockets(), card._pendingModes, !!card.pc,
                wsLog.map(m => m.type)];
            t.ok('mjpeg asked after the HLS error', await until(() => asked('mjpeg') === 1, 8000), state());
            t.ok('WebRTC still trying, socket open', !!card.pc && openSockets() === 1
                && card._pendingModes.includes('webrtc'), state());
            peerState(card.pc, 'failed');
            await sleep(300);
            t.ok('WebRTC out, mjpeg still trying: socket kept', openSockets() === 1 && !card.streamFailed, state());
        },
    },

    'go2rtc hls,mjpeg: the user\'s pause over the fallback, then play': {
        run: async t => {
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            const card = make({url: 'cam', mode: 'hls,mjpeg', muted: true});
            const state = () => [badge(card), playIcon(card), sockets.length, openSockets(), card.userPaused,
                wsLog.map(m => m.type), card.statusLog];
            t.ok('mjpeg asked', await until(() => asked('mjpeg') === 1, 8000), state());
            sockets[0].reply({type: 'mjpeg'});
            t.ok('badge MJPEG', await badgeBecomes(card, 'MJPEG'), state());
            tool(card, 'play').click();
            t.ok('paused: socket closed', card.userPaused && openSockets() === 0 && playIcon(card) === 'mdi:play',
                state());
            tool(card, 'play').click();
            t.ok('play: a new socket asks HLS first again', await until(() => asked('hls') === 2, 3000), state());
        },
    },

    'go2rtc hls,mjpeg: a playlist of a socket go2rtc closed fails after the reconnect asked HLS again': {
        run: async t => {
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            const card = make({url: 'cam', mode: 'hls,mjpeg', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), sockets.length, openSockets(), card._pendingModes,
                wsLog.map(m => m.type), card.statusLog];
            t.ok('playlist loading', await until(() => card.hlsActive, 3000), state());
            // go2rtc's side closes the socket; the reconnect asks for HLS again and its playlist is slow to come
            hlsPlaylist = null;
            sockets[0].close();
            t.ok('reconnected, HLS asked again', await until(() => sockets.length === 2 && asked('hls') === 2
                && openSockets() === 1, 3000), state());
            t.ok('the old playlist fails', await until(() => (card.statusLog || []).includes('error:null'), 8000),
                state());
            await sleep(300);
            t.ok('no mjpeg on the new socket, which stays open for HLS', asked('mjpeg') === 0 && openSockets() === 1
                && card._pendingModes.includes('hls'), state());
            sockets[1].reply({type: 'hls',
                value: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`});
            t.ok('the new playlist plays', await until(() => playsWith(card, 'hlsjs'), 8000), state());
        },
    },

    'go2rtc hls: a playlist of a socket go2rtc closed fails after the reconnect: the new socket stays': {
        run: async t => {
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            const card = make({url: 'cam', mode: 'hls', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), sockets.length, openSockets(), card._pendingModes, card.statusLog];
            t.ok('playlist loading', await until(() => card.hlsActive, 3000), state());
            hlsPlaylist = null;
            sockets[0].close();
            t.ok('reconnected', await until(() => sockets.length === 2 && openSockets() === 1, 3000), state());
            t.ok('the old playlist fails', await until(() => (card.statusLog || []).includes('error:null'), 8000),
                state());
            await sleep(300);
            t.ok('the new socket stays open for HLS', openSockets() === 1 && card._pendingModes.includes('hls'),
                state());
            sockets[1].reply({type: 'hls',
                value: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`});
            t.ok('the new playlist plays', await until(() => playsWith(card, 'hlsjs'), 8000), state());
        },
    },

    'go2rtc hls,mjpeg, native only: while the reconnect waits it is not failed; Reload stream tries HLS': {
        run: async t => {
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`;
            const card = make({url: 'cam', mode: 'hls,mjpeg', hls_engine: 'native', muted: true});
            card.RECONNECT_TIMEOUT = 4000;
            const state = () => [badge(card), playIcon(card), sockets.length, openSockets(), card._pendingModes,
                card.streamFailed, card.mjpegNext, wsLog.map(m => m.type), card.statusLog];
            t.ok('the native error', await until(() => (card.statusLog || []).includes('error:null'), 5000), state());
            await sleep(200);
            t.ok('waiting: not failed, mjpeg next, the reconnect pending', !card.streamFailed && card.mjpegNext
                && !!card.reconnectTID && openSockets() === 0 && !card.hlsActive, state());
            t.ok('waiting: icon pause (a connect to come)', playIcon(card) === 'mdi:pause', state());
            tool(card, 'reconnect').click();
            t.ok('Reload stream: HLS again, not mjpeg', await until(() => asked('hls') === 2, 3000)
                && asked('mjpeg') === 0, state());
            // the Reload's playlist fails natively again: this time the reconnect brings mjpeg
            t.ok('then mjpeg alone', await until(() => asked('mjpeg') === 1 && asked('hls') === 2, 9000), state());
        },
    },

    'go2rtc webrtc,hls,mjpeg, native only: WebRTC that wins after HLS failed reconnects to its own modes when lost': {
        run: async t => {
            // no playlist until WebRTC has connected: the native error must come while its first frame is held
            hlsPlaylist = null;
            const card = make({url: 'cam', mode: 'webrtc,hls,mjpeg', hls_engine: 'native', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), sockets.length, openSockets(), !!card.pc, card.pcState,
                card.mjpegNext, card._pendingModes, wsLog.map(m => m.type), card.statusLog];
            t.ok('HLS and the offer asked', await until(() => !!card.pc && asked('hls') === 1
                && asked('webrtc/offer') === 1, 3000), state());
            // WebRTC connects, but its first frame (upstream's onpcvideo()) waits until released
            let held = null;
            card.onpcvideo = video2 => {
                held = video2;
            };
            let closePeer = () => {};
            try {
                closePeer = await answerOffer(sockets[0]);
                t.ok('WebRTC connected, first frame held', await until(() => !!held
                    && card.pc.connectionState === 'connected', 8000), state());
                // Chromium refuses go2rtc's playlist natively: upstream closes the socket, the connected pc stays
                // (its reconnect then connects nothing), and the HLS player gives up: mjpeg is left for that
                // reconnect
                sockets[0].reply({type: 'hls',
                    value: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`});
                t.ok('HLS failed, socket closed, mjpeg next', await until(() => card.mjpegNext && !card.ws
                    && openSockets() === 0 && !card.hlsActive, 5000), state());
                await sleep(600);
                t.ok('the reconnect waits for the pc', sockets.length === 1 && !!card.pc, state());
                delete card.onpcvideo;
                card.onpcvideo(held);
                t.ok('WebRTC wins: mjpeg no longer next', card.pcState === WebSocket.OPEN && !card.mjpegNext
                    && card.video.srcObject instanceof MediaStream, state());
                t.ok('badge RTC', await badgeBecomes(card, 'RTC'), state());
                // the connection is lost later (a network blip): upstream drops it and connects anew
                peerState(card.pc, 'disconnected');
                t.ok('a new socket asks for the stream\'s own modes', await until(() => sockets.length === 2
                    && asked('webrtc/offer') === 2 && asked('hls') === 2, 5000), state());
                t.ok('not mjpeg alone', asked('mjpeg') === 0, state());
            } finally {
                closePeer();
            }
        },
    },

    'go2rtc hls,mjpeg: a playlist that played is renewed; a renewed one that never plays falls back to mjpeg': {
        run: async t => {
            hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`;
            const card = make({url: 'cam', mode: 'hls,mjpeg', muted: true});
            card.RECONNECT_TIMEOUT = 800;
            const state = () => [badge(card), sockets.length, openSockets(), card._pendingModes,
                wsLog.map(m => m.type)];
            t.ok('plays', await until(() => playsWith(card, 'hlsjs')), state());
            fatal('networkError', 'levelLoadError');
            t.ok('restarted', await until(() => hlsjs.created === 2 && hlsjs.live.size === 1), hlsjs.created);
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            fatal('networkError', 'levelLoadError');
            t.ok('renewal: a new socket asks HLS, no mjpeg yet', await until(() => sockets.length === 2
                && asked('hls') === 2, 3000) && asked('mjpeg') === 0, state());
            t.ok('the renewed playlist fails: mjpeg on that socket', await until(() => asked('mjpeg') === 1, 8000)
                && sockets.length === 2 && openSockets() === 1, state());
        },
    },

    'go2rtc hls,mjpeg: no mjpeg under the user\'s pause (a pause that left HLS loading)': {
        run: async t => {
            hlsPlaylist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/nope/missing.m3u8';
            const card = make({url: 'cam', mode: 'hls,mjpeg', muted: true});
            t.ok('loading', await until(() => card.hlsActive, 3000));
            // stands in for a pause stopForPause() spares (Safari's own HLS with a frame, `ui: false`): set as such,
            // the stream left as it is
            card.userPaused = true;
            t.ok('final error', await until(() => badge(card) === 'error', 8000), card.statusLog);
            await sleep(300);
            t.ok('no mjpeg under the pause, connect ended', asked('mjpeg') === 0 && openSockets() === 0,
                wsLog.map(m => m.type));
        },
    },

    'hls: a failed stream stays failed on a quick return; play still starts it again': {
        run: async t => {
            const card = make({hls: '/fixtures/missing/index.m3u8', muted: true});
            t.ok('final error', await until(() => badge(card) === 'error'), card.statusLog);
            const statuses = card.statusLog.length;
            setHidden(true);
            await sleep(500);
            setHidden(false);
            await sleep(1000);
            t.ok('nothing loaded again', card.statusLog.length === statuses, card.statusLog.slice(statuses));
            t.ok('still paused, icon play', card.video.paused && playIcon(card) === 'mdi:play',
                [card.video.paused, playIcon(card)]);
            t.ok('error kept', badge(card) === 'error', badge(card));
            tool(card, 'play').click();
            t.ok('play: tried again', await until(() => card.statusLog[statuses] === 'loading:native', 3000),
                card.statusLog.slice(statuses));
        },
    },

    // --- a go2rtc mode the browser cannot play (onnomode)

    'go2rtc mode hls with only native and no native HLS (as in Firefox): an error, not Loading': {
        options: {webkit: true, lang: 'ru'},
        run: async t => {
            const canPlayType = HTMLMediaElement.prototype.canPlayType;
            HTMLMediaElement.prototype.canPlayType = function (type) {
                return /mpegurl/i.test(type) ? '' : canPlayType.call(this, type);
            };
            try {
                hlsPlaylist = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhls/go2rtc-${Date.now()}/index.m3u8`;
                const card = make({url: 'cam', mode: 'hls', hls_engine: 'native', muted: true});
                card.RECONNECT_TIMEOUT = 300;
                t.ok('error badge', await until(() => badge(card) === 'ошибка', 3000), badge(card));
                t.ok('translated text', statusText(card) === 'Браузер не поддерживает HLS', statusText(card));
                t.ok('socket closed, nothing asked', sockets.length === 1 && openSockets() === 0 && !card.ws
                    && card.wsState === WebSocket.CLOSED && wsLog.length === 0, wsLog);
                await sleep(1000);
                t.ok('no reconnect', sockets.length === 1 && badge(card) === 'ошибка', sockets.length);
                t.ok('icon play', playIcon(card) === 'mdi:play', playIcon(card));
                tool(card, 'play').click();
                t.ok('play: one attempt', await until(() => sockets.length === 2 && openSockets() === 0
                    && badge(card) === 'ошибка', 3000), sockets.length);
                t.ok('play: icon play again', playIcon(card) === 'mdi:play' && !card.userPaused,
                    [playIcon(card), card.userPaused]);
                tool(card, 'reconnect').click();
                t.ok('Reload stream: one attempt', await until(() => sockets.length === 3 && openSockets() === 0
                    && badge(card) === 'ошибка', 3000), sockets.length);
                setHidden(true);
                setHidden(false);
                t.ok('return to view: one attempt', await until(() => sockets.length === 4 && openSockets() === 0
                    && badge(card) === 'ошибка', 3000), sockets.length);
                await sleep(800);
                t.ok('still no loop', sockets.length === 4, sockets.length);
                t.ok('no hls player', !card.hlsActive);
            } finally {
                HTMLMediaElement.prototype.canPlayType = canPlayType;
            }
        },
    },

    // --- go2rtc's mp4 (asked for with its codecs: VideoRTCExt.onmp4(), a copy of upstream's)

    'go2rtc mp4: asked for with its codecs and shown as MP4; the user\'s pause closes the socket, play asks again': {
        run: async t => {
            const mp4 = await redMp4();
            t.ok('the stand records MP4', !!mp4);
            const card = make({url: 'cam', mode: 'mp4', muted: true});
            const spinner = c => getComputedStyle(q(c, '.spinner')).display !== 'none';
            const state = (c = card) => [badge(c), playIcon(c), c.userPaused, sockets.length, openSockets(),
                spinner(c)];
            t.ok('mp4 asked for', await until(() => asked('mp4') === 1, 3000), wsLog);
            const request = wsLog.find(msg => msg.type === 'mp4');
            t.ok('with the codecs the video plays', !!request && /avc1/.test(request.value), request);
            // go2rtc v1.7.0 and later answer the mp4 request as they answer MSE's: type `mse`, the content type of
            // its codecs (internal/mp4/ws.go); only go2rtc before v1.7.0 answered with type `mp4` (checked below)
            sockets[0].reply({type: 'mse', value: 'video/mp4; codecs="avc1.42E01E"'});
            t.ok('badge MP4, not MSE', await badgeBecomes(card, 'MP4'), state());
            if (mp4) sendData(card, mp4);
            t.ok('the frame in the poster', await until(() => card.video.poster.startsWith('data:image/jpeg'), 5000),
                state());
            t.ok('no spinner over the frames', !spinner(card), state());
            card.toggleStats(true);
            await card.updateStats();
            t.ok('the stats name MP4', q(card, '.stats-overlay').innerText.startsWith('MP4'),
                q(card, '.stats-overlay').innerText);
            card.toggleStats(false);
            t.ok('icon pause', playIcon(card) === 'mdi:pause', state());
            tool(card, 'play').click();
            t.ok('paused: the socket closed', card.userPaused && openSockets() === 0, state());
            tool(card, 'play').click();
            t.ok('play: mp4 asked again on a new socket', await until(() => asked('mp4') === 2
                && openSockets() === 1, 3000), state());
            card.DISCONNECT_TIMEOUT = 100;
            card.remove();
            await sleep(300);

            // go2rtc before v1.7.0 answered the mp4 request with a message of type `mp4` (its MIME type as the value)
            const requests = asked('mp4');
            const old = make({url: 'cam', mode: 'mp4', muted: true});
            t.ok('go2rtc before v1.7.0: mp4 asked for', await until(() => asked('mp4') === requests + 1
                && openSockets() === 1, 3000), state(old));
            sockets.at(-1).reply({type: 'mp4', value: 'video/mp4; codecs="avc1.42E01E"'});
            t.ok('go2rtc before v1.7.0: its answer of type mp4: badge MP4', await badgeBecomes(old, 'MP4'), state(old));
            if (mp4) sendData(old, mp4);
            t.ok('go2rtc before v1.7.0: the frame in the poster, no spinner over it', await until(() =>
                old.video.poster.startsWith('data:image/jpeg'), 5000) && !spinner(old), state(old));
        },
    },

    'go2rtc mp4,webrtc: both asked for on one socket': {
        run: async t => {
            const card = make({url: 'cam', mode: 'mp4,webrtc', muted: true});
            t.ok('mp4 and the WebRTC offer sent', await until(() => wsLog.some(msg => msg.type === 'mp4')
                && wsLog.some(msg => msg.type === 'webrtc/offer'), 3000), wsLog.map(msg => msg.type));
            check(t, 'both trying', card._askedModes, ['mp4', 'webrtc']);
            t.ok('one socket', sockets.length === 1 && openSockets() === 1, sockets.length);
        },
    },

    'go2rtc mjpeg / mp4 with ui: false keep the video\'s own controls; with the card\'s ui they stay off': {
        run: async t => {
            const jpeg = new Uint8Array([0xff, 0xd8, 0x00, 0xff, 0xd9]).buffer;
            const mp4 = await redMp4();
            t.ok('the stand records MP4', !!mp4);

            const mjpeg = make({url: 'cam', mode: 'mjpeg', muted: true, ui: false});
            t.ok('mjpeg asked for', await until(() => asked('mjpeg') === 1 && !!mjpeg.ws, 3000), wsLog);
            t.ok('mjpeg: the controls on before the first frame', mjpeg.video.controls);
            for (let i = 0; i < 3; i++) {
                sendData(mjpeg, jpeg);
                await sleep(50);
            }
            t.ok('mjpeg: the frames in the poster', mjpeg.video.poster.startsWith('data:image/jpeg'));
            t.ok('mjpeg: the controls stay on', mjpeg.video.controls);

            const card = make({url: 'cam2', mode: 'mp4', muted: true, ui: false});
            t.ok('mp4 asked for', await until(() => asked('mp4') === 1 && !!card.ws, 3000), wsLog);
            if (mp4) sendData(card, mp4);
            // the poster comes from the helper video's 'loadeddata': upstream's own step ran
            t.ok('mp4: the frame in the poster', await until(() => card.video.poster.startsWith('data:image/jpeg'),
                5000));
            t.ok('mp4: the controls stay on', card.video.controls);

            // the card's own controls: the video's stay off, as before the first frame
            const ui = make({url: 'cam3', mode: 'mjpeg', muted: true});
            t.ok('ui: mjpeg asked for', await until(() => asked('mjpeg') === 2 && !!ui.ws, 3000), wsLog);
            sendData(ui, jpeg);
            t.ok('ui: the frame in the poster, the video\'s controls off', ui.video.poster.startsWith('data:image/jpeg')
                && !ui.video.controls);
        },
    },

    'go2rtc mp4,webrtc with ui: false: WebRTC that wins after the mp4 frames plays with the video\'s own controls': {
        run: async t => {
            const mp4 = await redMp4();
            t.ok('the stand records MP4', !!mp4);
            const card = make({url: 'cam', mode: 'mp4,webrtc', muted: true, ui: false});
            t.ok('mp4 and the offer sent', await until(() => asked('mp4') === 1 && asked('webrtc/offer') === 1
                && !!card.pc, 3000), wsLog.map(msg => msg.type));
            if (mp4) sendData(card, mp4);
            t.ok('mp4: the frame in the poster', await until(() => card.video.poster.startsWith('data:image/jpeg'),
                5000));
            const closePeer = await answerOffer(card.ws);
            try {
                t.ok('WebRTC wins: the video plays its stream', await until(() => !!card.video.srcObject
                    && !card.video.paused && card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA, 10000),
                    [badge(card), card.video.readyState]);
                t.ok('badge RTC', await badgeBecomes(card, 'RTC'), badge(card));
                t.ok('the video\'s own controls on', card.video.controls);
            } finally {
                closePeer();
            }
        },
    },

    'go2rtc mp4,webrtc: WebRTC that wins ends the poster mode: a refused autoplay shows play, the press plays': {
        run: async t => {
            const mp4 = await redMp4();
            t.ok('the stand records MP4', !!mp4);
            // the browser refuses every play() without the user (iOS Low Power Mode, Firefox's "Block Audio and
            // Video"): the mp4 frames need none, WebRTC's play() as it wins is refused
            const play = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function () {
                return Promise.reject(new DOMException('autoplay refused', 'NotAllowedError'));
            };
            let card, closePeer = () => {};
            try {
                card = make({url: 'cam', mode: 'mp4,webrtc', muted: true});
                t.ok('mp4 and the offer sent', await until(() => asked('mp4') === 1 && asked('webrtc/offer') === 1
                    && !!card.pc, 3000), wsLog.map(msg => msg.type));
                if (mp4) sendData(card, mp4);
                t.ok('mp4: the frame in the poster', await until(() =>
                    card.video.poster.startsWith('data:image/jpeg'), 5000));
                t.ok('mp4: icon pause (the frames need no autoplay)', playIcon(card) === 'mdi:pause',
                    playIcon(card));
                closePeer = await answerOffer(card.ws);
                t.ok('WebRTC wins: its stream in the element, the socket closed', await until(() =>
                    !!card.video.srcObject && !card.ws && card.pcState === WebSocket.OPEN, 10000), badge(card));
                t.ok('refused: the element paused', await until(() => card.autoplayRefused, 2000)
                    && card.video.paused, [card.video.paused, card.autoplayRefused]);
                t.ok('refused: icon play', await until(() => playIcon(card) === 'mdi:play', 1000),
                    [playIcon(card), card._posterMode]);
            } finally {
                HTMLMediaElement.prototype.play = play;
            }
            tool(card, 'play').click();
            t.ok('the press plays, not the user\'s pause', !card.userPaused, card.userPaused);
            t.ok('plays: icon pause', await until(() => !card.video.paused && playIcon(card) === 'mdi:pause', 3000),
                [card.video.paused, playIcon(card)]);
            closePeer();
        },
    },

    'go2rtc mp4,webrtc: WebRTC that won over mp4, paused while talking, keeps its own frame through a hidden tab\'s teardown': {
        run: async t => {
            const mp4 = await redMp4();
            t.ok('the stand records MP4', !!mp4);
            // the microphone: a silent track of the page's own
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            let closePeer = () => {};
            try {
                const card = make({url: 'cam', mode: 'mp4,webrtc', media: 'video,audio,microphone', muted: true});
                t.ok('mp4 and the offer sent', await until(() => asked('mp4') === 1 && asked('webrtc/offer') === 1
                    && !!card.pc, 3000), wsLog.map(msg => msg.type));
                if (mp4) sendData(card, mp4);
                t.ok('mp4: the frame in the poster', await until(() =>
                    card.video.poster.startsWith('data:image/jpeg'), 5000));
                const mp4Frame = card.video.poster;
                closePeer = await answerOffer(card.ws, {talk: true});
                t.ok('WebRTC wins and plays', await until(() => !!card.video.srcObject && !card.video.paused
                    && card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA, 10000), badge(card));
                await card.toggleMicrophone();
                t.ok('talking', !!card.micTrack);
                tool(card, 'play').click();
                t.ok('paused while talking: the call goes on', card.userPaused && !card._pauseStopped
                    && card.pcState === WebSocket.OPEN, [card.userPaused, card._pauseStopped]);
                // the hidden tab's timer ends the call and the stream: the paused frame goes into the poster
                card.DISCONNECT_TIMEOUT = 300;
                setHidden(true);
                await sleep(600);
                t.ok('hidden: torn down', !card.micTrack && card.pc === null && !card.video.srcObject);
                const pixel = await frozenPixel(card);
                t.ok('hidden: WebRTC\'s paused frame in the poster, not the mp4 one from before it won',
                    !!pixel && isRed(pixel) && card.video.poster !== mp4Frame, [card.video.poster === mp4Frame, pixel]);
                setHidden(false);
            } finally {
                closePeer();
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'go2rtc mp4,webrtc,mjpeg: WebRTC that wins over the mjpeg fallback plays in the element: a refused autoplay shows play': {
        run: async t => {
            const play = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function () {
                return Promise.reject(new DOMException('autoplay refused', 'NotAllowedError'));
            };
            let card, closePeer = () => {};
            try {
                card = make({url: 'cam', mode: 'mp4,webrtc,mjpeg', muted: true});
                t.ok('mp4 and the offer sent', await until(() => asked('mp4') === 1 && asked('webrtc/offer') === 1
                    && !!card.pc, 3000), wsLog.map(msg => msg.type));
                sockets[0].reply({type: 'error', value: 'mp4: codecs not matched'});
                t.ok('mp4\'s error: the mjpeg fallback asked for', await until(() => asked('mjpeg') === 1, 3000));
                sendData(card, new Uint8Array([0xff, 0xd8, 0x00, 0xff, 0xd9]).buffer);
                t.ok('mjpeg: icon pause (the frames need no autoplay)', playIcon(card) === 'mdi:pause',
                    playIcon(card));
                closePeer = await answerOffer(card.ws);
                t.ok('WebRTC wins: its stream in the element, the socket closed', await until(() =>
                    !!card.video.srcObject && !card.ws && card.pcState === WebSocket.OPEN, 10000), badge(card));
                t.ok('refused: icon play', await until(() => card.video.paused && playIcon(card) === 'mdi:play',
                    1000), [card.video.paused, playIcon(card)]);
            } finally {
                HTMLMediaElement.prototype.play = play;
            }
            tool(card, 'play').click();
            t.ok('the press plays', await until(() => !card.userPaused && !card.video.paused, 3000),
                [card.userPaused, card.video.paused]);
            closePeer();
        },
    },

    'ui: false: a stream switch from go2rtc\'s mjpeg plays the next stream with the video\'s own controls': {
        run: async t => {
            const card = make({streams: [{url: 'cam', mode: 'mjpeg'}, {hls: live(), hls_engine: 'hlsjs'}],
                muted: true, ui: false});
            t.ok('mjpeg asked for', await until(() => asked('mjpeg') === 1 && !!card.ws, 3000), wsLog);
            sendData(card, new Uint8Array([0xff, 0xd8, 0x00, 0xff, 0xd9]).buffer);
            t.ok('mjpeg: the frame in the poster', card.video.poster.startsWith('data:image/jpeg'));
            card.selectStream(1);
            t.ok('the next stream plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('the video\'s own controls on', card.video.controls);
        },
    },

    'go2rtc mp4: an error falls back to mjpeg; a final one ends the attempt, play asks again': {
        run: async t => {
            const fallback = make({url: 'cam', mode: 'mp4,mjpeg', muted: true});
            t.ok('mp4,mjpeg: mp4 asked for', await until(() => asked('mp4') === 1, 3000), wsLog);
            sockets[0].reply({type: 'error', value: 'mp4: codecs not matched'});
            t.ok('mp4,mjpeg: mjpeg asked for, not final', await until(() => asked('mjpeg') === 1, 3000)
                && !fallback.streamFailed, wsLog);
            fallback.DISCONNECT_TIMEOUT = 100;
            fallback.remove();
            await sleep(300);

            const card = make({url: 'cam', mode: 'mp4', muted: true});
            const state = () => [badge(card), playIcon(card), card.streamFailed, sockets.length, openSockets()];
            t.ok('mp4 asked for', await until(() => asked('mp4') === 2, 3000), wsLog);
            sockets.at(-1).reply({type: 'error', value: 'mp4: streams: stream not found'});
            t.ok('final: error shown, icon play', await until(() => card.streamFailed && badge(card) === 'error'
                && playIcon(card) === 'mdi:play', 3000), state());
            tool(card, 'play').click();
            t.ok('play: mp4 asked again', await until(() => asked('mp4') === 3, 6000), state());
        },
    },

    'go2rtc: a mode the browser cannot play shows an error': {
        run: async t => {
            const RTC = window.RTCPeerConnection;
            delete window.RTCPeerConnection;
            try {
                t.ok('WebRTC turned off', !('RTCPeerConnection' in window));
                const card = make({url: 'cam', mode: 'webrtc', muted: true});
                t.ok('error badge', await until(() => badge(card) === 'error', 3000), badge(card));
                t.ok('text names the mode', statusText(card) === 'This browser cannot play the stream\'s mode: webrtc',
                    statusText(card));
                t.ok('socket closed', openSockets() === 0 && sockets.length === 1, sockets.length);
                t.ok('icon play', playIcon(card) === 'mdi:play', playIcon(card));
                tool(card, 'play').click();
                t.ok('play: one attempt, the error again', await until(() => sockets.length === 2
                    && openSockets() === 0 && badge(card) === 'error', 3000), sockets.length);
                t.ok('play: icon play again', playIcon(card) === 'mdi:play', playIcon(card));
            } finally {
                window.RTCPeerConnection = RTC;
            }
        },
    },

    // --- play after a go2rtc error that ended the attempt (streamFailed)

    'go2rtc: after an error from go2rtc play shows play and starts the stream again (MSE)': {
        run: async t => {
            const config = {url: 'cam', mode: 'mse', muted: true};
            const card = make({...config});
            card.RECONNECT_TIMEOUT = 300;
            const asked = () => wsLog.filter(msg => msg.type === 'mse').length;
            const state = () => [badge(card), playIcon(card), card.video.paused, card.userPaused, sockets.length];
            t.ok('MSE asked for, waiting for data', await until(() => openSockets() === 1 && asked() === 1
                && !card.video.paused, 3000), state());
            sockets[0].reply({type: 'error', value: 'mse: streams: stream not found'});
            t.ok('error shown', await until(() => badge(card) === 'error', 3000), state());
            t.ok('go2rtc\'s text', statusText(card) === 'mse: streams: stream not found', statusText(card));
            t.ok('icon play', playIcon(card) === 'mdi:play', state());
            card.setConfig({...config});
            t.ok('a live edit keeps the icon', playIcon(card) === 'mdi:play', state());
            await sleep(1000);
            t.ok('no restart by itself; go2rtc\'s socket closed', sockets.length === 1 && openSockets() === 0,
                state());
            tool(card, 'play').click();
            t.ok('play: not a pause', !card.userPaused, state());
            t.ok('play: one new socket, MSE asked again', await until(() => sockets.length === 2
                && openSockets() === 1 && asked() === 2, 3000), state());
            t.ok('play: loading, icon pause', badge(card) !== 'error' && playIcon(card) === 'mdi:pause', state());
            await sleep(800);
            t.ok('one connect', sockets.length === 2, state());
        },
    },

    'go2rtc: after an error from go2rtc play starts the stream again (WebRTC)': {
        run: async t => {
            const card = make({url: 'cam', muted: true});
            const offers = () => wsLog.filter(msg => msg.type === 'webrtc/offer').length;
            const state = () => [badge(card), playIcon(card), card.video.paused, sockets.length, offers()];
            t.ok('offer sent', await until(() => openSockets() === 1 && offers() === 1, 3000), state());
            sockets[0].reply({type: 'error', value: 'webrtc/offer: codecs not matched'});
            t.ok('error shown, icon play', await until(() => badge(card) === 'error', 3000)
                && playIcon(card) === 'mdi:play', state());
            tool(card, 'play').click();
            t.ok('play: a new socket and offer', await until(() => sockets.length === 2 && openSockets() === 1
                && offers() === 2, 3000), state());
            t.ok('play: icon pause', playIcon(card) === 'mdi:pause', state());
        },
    },

    'go2rtc: a WebRTC connection that fails ends the attempt as go2rtc\'s error does; one lost later reconnects': {
        run: async t => {
            const offers = () => wsLog.filter(msg => msg.type === 'webrtc/offer').length;
            // what upstream's listener sees once ICE gives up, or the connection drops: the browser's state, faked
            const fails = pc => {
                Object.defineProperty(pc, 'connectionState', {configurable: true, value: 'failed'});
                pc.dispatchEvent(new Event('connectionstatechange'));
            };
            const card = make({url: 'cam', mode: 'webrtc', muted: true});
            const state = c => [badge(c), statusText(c), playIcon(c), c.video.paused, c.userPaused, c.streamFailed,
                sockets.length, openSockets()];
            t.ok('offer sent', await until(() => !!card.pc && openSockets() === 1 && offers() === 1, 3000),
                state(card));
            // no error comes from go2rtc: upstream drops the connection and keeps the open socket, so nothing
            // more would happen
            fails(card.pc);
            t.ok('final: error shown, icon play', await until(() => card.streamFailed && badge(card) === 'error'
                && playIcon(card) === 'mdi:play', 3000), state(card));
            t.ok('says WebRTC failed', statusText(card) === card.t('webrtcFailed'), statusText(card));
            await sleep(500);
            t.ok('no restart by itself; not the user\'s pause', sockets.length === 1 && !card.userPaused,
                state(card));
            tool(card, 'play').click();
            t.ok('play: a new socket and offer', await until(() => sockets.length === 2 && openSockets() === 1
                && offers() === 2, 3000), state(card));
            t.ok('play: icon pause', badge(card) !== 'error' && playIcon(card) === 'mdi:pause', state(card));
            card.DISCONNECT_TIMEOUT = 100;
            card.remove();
            await sleep(300);

            // webrtc,mse: MSE's error first leaves WebRTC trying; its failure is the last mode's
            const both = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            const socket = () => sockets.at(-1);
            t.ok('webrtc,mse: both asked for', await until(() => !!both.pc && openSockets() === 1
                && offers() === 3, 3000), state(both));
            socket().reply({type: 'error', value: 'mse: codecs not matched'});
            t.ok('MSE\'s error: not final', await until(() => badge(both) === 'error', 3000) && !both.streamFailed
                && playIcon(both) === 'mdi:pause', state(both));
            fails(both.pc);
            t.ok('WebRTC fails too: final, icon play, the element paused', await until(() => both.streamFailed
                && playIcon(both) === 'mdi:play' && both.video.paused, 3000), state(both));
            t.ok('go2rtc\'s own text stays', statusText(both) === 'mse: codecs not matched', statusText(both));
            both.DISCONNECT_TIMEOUT = 100;
            both.remove();
            await sleep(300);

            // WebRTC won (the socket closed) and later lost: upstream connects again, which is no failure
            const won = make({url: 'cam', mode: 'webrtc', muted: true});
            t.ok('won: offer sent', await until(() => !!won.pc && openSockets() === 1 && offers() === 4, 3000),
                state(won));
            const closePeer = await answerOffer(socket());
            try {
                t.ok('won: plays, the socket closed', await until(() => won.video.srcObject instanceof MediaStream
                    && !won.video.paused && openSockets() === 0, 8000), state(won));
                const opened = sockets.length;
                fails(won.pc);
                t.ok('lost later: upstream connects again', await until(() => sockets.length === opened + 1
                    && openSockets() === 1 && offers() === 5, 3000), state(won));
                t.ok('lost later: no error', badge(won) !== 'error' && !won.streamFailed
                    && playIcon(won) === 'mdi:pause', state(won));
            } finally {
                closePeer();
            }
        },
    },

    'go2rtc: WebRTC that ICE cannot connect falls back to mjpeg where `mode` has it': {
        run: async t => {
            const card = make({url: 'cam', mode: 'webrtc,mjpeg', muted: true});
            const state = () => [badge(card), statusText(card), playIcon(card), card.streamFailed, !!card.pc,
                sockets.length, openSockets(), asked('mjpeg')];
            t.ok('offer sent, no mjpeg yet', await until(() => !!card.pc && asked('webrtc/offer') === 1, 3000)
                && asked('mjpeg') === 0, state());
            await answerUnreachable(sockets[0]);
            // upstream falls back to mjpeg only on go2rtc's error of its first mode, and ICE fails without one
            t.ok('ICE failed: mjpeg asked for on the same socket', await until(() => asked('mjpeg') === 1, 40000)
                && sockets.length === 1 && openSockets() === 1 && !card.pc, state());
            t.ok('not final: no error, icon pause', badge(card) !== 'error' && !card.streamFailed
                && playIcon(card) === 'mdi:pause', state());
            // a late error of WebRTC would make upstream's handler start mjpeg a second time
            sockets[0].reply({type: 'error', value: 'webrtc/offer: late'});
            await sleep(300);
            t.ok('a late WebRTC error: mjpeg not asked twice, not final', asked('mjpeg') === 1 && !card.streamFailed,
                state());
            sockets[0].reply({type: 'error', value: 'mjpeg: streams: stream not found'});
            t.ok('the fallback fails too: final, icon play', await until(() => card.streamFailed
                && badge(card) === 'error' && playIcon(card) === 'mdi:play', 3000), state());
            tool(card, 'play').click();
            t.ok('play: a new socket and offer', await until(() => sockets.length === 2 && openSockets() === 1
                && asked('webrtc/offer') === 2, 3000), state());
        },
    },

    'go2rtc: the connection go2rtc\'s offer error ended is dropped, so upstream connects again': {
        run: async t => {
            const card = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), card.pc && card.pc.signalingState, card.pcState, sockets.length,
                openSockets(), asked('mse'), asked('webrtc/offer')];
            t.ok('MSE and WebRTC asked for', await until(() => !!card.pc && asked('mse') === 1
                && asked('webrtc/offer') === 1, 3000), state());
            sockets[0].reply({type: 'error', value: 'webrtc/offer: codecs not matched'});
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            t.ok('MSE goes on; the closed connection is gone', await until(() => badge(card) === 'MSE', 3000)
                && card.pc === null && card.pcState === WebSocket.CLOSED, state());
            // go2rtc's side closes the socket (a restart): upstream's reconnect connects nothing while this.pc is set
            sockets[0].close();
            if (!t.ok('socket lost: upstream connects again', await until(() => sockets.length === 2
                && openSockets() === 1 && asked('mse') === 2 && asked('webrtc/offer') === 2, 3000), state())) return;
            // upstream's reconnect for a broken MSE stream (a media 'error') too
            sockets[1].reply({type: 'error', value: 'webrtc/offer: codecs not matched'});
            await until(() => card.pc === null, 3000);
            card.video.dispatchEvent(new Event('error'));
            t.ok('media error: upstream connects again', await until(() => sockets.length === 3 && openSockets() === 1
                && asked('webrtc/offer') === 3, 3000), state());
        },
    },

    'go2rtc: a socket lost before WebRTC could connect does not leave the card loading': {
        run: async t => {
            const card = make({url: 'cam', mode: 'webrtc', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), card.pc && `${card.pc.signalingState}/${card.pc.connectionState}`,
                sockets.length, openSockets(), asked('webrtc/offer')];
            t.ok('offer sent', await until(() => !!card.pc && asked('webrtc/offer') === 1, 3000), state());
            // the answer never came: nothing can reach the connection any more
            sockets[0].close();
            if (!t.ok('unanswered: a new socket and offer', await until(() => sockets.length === 2
                && openSockets() === 1 && asked('webrtc/offer') === 2, 3000), state())) return;
            t.ok('loading, no error', badge(card).startsWith(card.t('loading')) && !card.streamFailed, state());
            // answered, but its candidates never came: ICE has nothing to try (connectionState stays 'new')
            const offer = wsLog.findLast(msg => msg.type === 'webrtc/offer');
            const peer = new RTCPeerConnection();
            await peer.setRemoteDescription({type: 'offer', sdp: offer.value});
            await peer.setLocalDescription();
            const sdp = peer.localDescription.sdp.split('\r\n').filter(line => !line.startsWith('a=candidate')
                && !line.startsWith('a=end-of-candidates')).join('\r\n');
            peer.close();
            sockets[1].reply({type: 'webrtc/answer', value: sdp});
            t.ok('answered', await until(() => card.pc && card.pc.signalingState === 'stable', 3000), state());
            sockets[1].close();
            if (!t.ok('answered without candidates: a new socket and offer', await until(() => sockets.length === 3
                && openSockets() === 1 && asked('webrtc/offer') === 3, 3000), state())) return;
            // one already connecting finishes by itself: kept, and its failure connects anew (upstream's listener)
            await until(() => !!card.pc, 3000);
            const pc = card.pc;
            Object.defineProperty(pc, 'connectionState', {configurable: true, value: 'connecting'});
            sockets[2].close();
            await sleep(1000);
            t.ok('connecting: kept, no new socket', card.pc === pc && sockets.length === 3, state());
            peerState(pc, 'failed');
            t.ok('then failed: upstream connects at once', await until(() => sockets.length === 4
                && openSockets() === 1 && asked('webrtc/offer') === 4, 3000), state());
        },
    },

    'go2rtc: WebRTC whose ICE never starts after the answer fails after ICE_START_TIMEOUT, as an ICE failure': {
        run: async t => {
            const card = make({url: 'cam', mode: 'webrtc', muted: true});
            card.ICE_START_TIMEOUT = 1000;
            const state = c => [badge(c), statusText(c), playIcon(c), c.streamFailed,
                c.pc && `${c.pc.signalingState}/${c.pc.connectionState}`, sockets.length, openSockets(),
                asked('webrtc/offer'), asked('mjpeg')];
            t.ok('offer sent', await until(() => !!card.pc && asked('webrtc/offer') === 1, 3000), state(card));
            // a socket that stays open: no 'close' would ever drop the connection (VideoRTCExt.onclose())
            await answerWithoutCandidates(sockets[0]);
            t.ok('answered, still new', await until(() => card.pc && card.pc.signalingState === 'stable', 3000)
                && card.pc.connectionState === 'new', state(card));
            await sleep(500);
            t.ok('before the timeout: loading, kept', badge(card).startsWith(card.t('loading')) && !!card.pc
                && !card.streamFailed, state(card));
            t.ok('after it: final, says WebRTC failed, icon play', await until(() => card.streamFailed
                && badge(card) === 'error' && playIcon(card) === 'mdi:play', 3000)
                && statusText(card) === card.t('webrtcFailed'), state(card));
            t.ok('the connection dropped, the socket closed at once, no retry', !card.pc && openSockets() === 0
                && sockets.length === 1 && !card.reconnectTID, state(card));
            tool(card, 'play').click();
            t.ok('play: a new socket and offer', await until(() => sockets.length === 2 && openSockets() === 1
                && asked('webrtc/offer') === 2, 3000), state(card));
            card.DISCONNECT_TIMEOUT = 100;
            card.remove();
            await sleep(300);

            // where `mode` has mjpeg, upstream's fallback starts on the same socket, as on an ICE failure
            const both = make({url: 'cam', mode: 'webrtc,mjpeg', muted: true});
            both.ICE_START_TIMEOUT = 1000;
            t.ok('webrtc,mjpeg: offer sent', await until(() => !!both.pc && asked('webrtc/offer') === 3, 3000),
                state(both));
            await answerWithoutCandidates(sockets.at(-1));
            t.ok('mjpeg asked for on the same socket, not final', await until(() => asked('mjpeg') === 1, 4000)
                && !both.pc && openSockets() === 1 && !both.streamFailed && badge(both) !== 'error', state(both));
            both.DISCONNECT_TIMEOUT = 100;
            both.remove();
            await sleep(300);

            // ICE that has started ends by itself (connected it plays, failed upstream's listener reports it)
            const started = make({url: 'cam', mode: 'webrtc', muted: true});
            started.ICE_START_TIMEOUT = 500;
            t.ok('connecting: offer sent', await until(() => !!started.pc && asked('webrtc/offer') === 4, 3000),
                state(started));
            await answerWithoutCandidates(sockets.at(-1));
            await until(() => started.pc && started.pc.signalingState === 'stable', 3000);
            const pc = started.pc;
            Object.defineProperty(pc, 'connectionState', {configurable: true, value: 'connecting'});
            await sleep(1200);
            t.ok('connecting past the timeout: kept, no error', started.pc === pc && !started.streamFailed
                && badge(started) !== 'error' && openSockets() === 1, state(started));
        },
    },

    'go2rtc: WebRTC that connects but brings no frame fails after MEDIA_START_TIMEOUT, as an ICE failure': {
        run: async t => {
            const connected = c => until(() => c.pc && c.pc.connectionState === 'connected', 8000);
            const state = c => [badge(c), statusText(c), playIcon(c), c.streamFailed,
                c.pc && c.pc.connectionState, c.pcState, sockets.length, openSockets(), asked('webrtc/offer'),
                asked('mjpeg')];
            // frames: upstream plays the connection, which the timeout leaves alone
            const playing = make({url: 'cam', mode: 'webrtc', muted: true});
            playing.MEDIA_START_TIMEOUT = 2000;
            await until(() => !!playing.pc && asked('webrtc/offer') === 1, 3000);
            let close = await answerOffer(sockets[0]);
            try {
                t.ok('frames: plays', await until(() => badge(playing) === 'RTC'
                    && isRed(centrePixel(playing.video)), 8000), state(playing));
                const pc = playing.pc;
                await sleep(2500);
                t.ok('frames: past the timeout the same connection plays', playing.pc === pc
                    && badge(playing) === 'RTC' && !playing.streamFailed && isRed(centrePixel(playing.video)),
                    state(playing));
            } finally {
                close();
            }
            playing.DISCONNECT_TIMEOUT = 100;
            playing.remove();
            await sleep(300);

            const card = make({url: 'cam', mode: 'webrtc', muted: true});
            card.MEDIA_START_TIMEOUT = 1500;
            t.ok('offer sent', await until(() => !!card.pc && asked('webrtc/offer') === 2, 3000), state(card));
            close = await answerSilent(sockets.at(-1));
            try {
                t.ok('connected', await connected(card), state(card));
                await sleep(700);
                t.ok('before the timeout: loading, kept', badge(card).startsWith(card.t('loading'))
                    && card.pc && !card.streamFailed && openSockets() === 1, state(card));
                t.ok('after it: final, says nothing came, icon play', await until(() => card.streamFailed
                    && badge(card) === 'error' && playIcon(card) === 'mdi:play', 3000)
                    && statusText(card) === card.t('webrtcNoMedia'), state(card));
                t.ok('the connection dropped, the socket closed at once, no retry', !card.pc && openSockets() === 0
                    && sockets.length === 2 && !card.reconnectTID, state(card));
            } finally {
                close();
            }
            tool(card, 'play').click();
            t.ok('play: a new socket and offer', await until(() => sockets.length === 3 && openSockets() === 1
                && asked('webrtc/offer') === 3, 3000), state(card));
            card.DISCONNECT_TIMEOUT = 100;
            card.remove();
            await sleep(300);

            // where `mode` has mjpeg, upstream's fallback starts on the same socket
            const both = make({url: 'cam', mode: 'webrtc,mjpeg', muted: true});
            both.MEDIA_START_TIMEOUT = 1500;
            await until(() => !!both.pc && asked('webrtc/offer') === 4, 3000);
            close = await answerSilent(sockets.at(-1));
            try {
                t.ok('webrtc,mjpeg: connected', await connected(both), state(both));
                t.ok('webrtc,mjpeg: mjpeg asked for on the same socket, not final', await until(() =>
                    asked('mjpeg') === 1, 4000) && !both.pc && openSockets() === 1 && !both.streamFailed
                    && badge(both) !== 'error', state(both));
            } finally {
                close();
            }
            both.DISCONNECT_TIMEOUT = 100;
            both.remove();
            await sleep(300);

            // MSE still trying beside it: WebRTC is out, the attempt goes on; MSE's error then ends it
            const mse = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            mse.MEDIA_START_TIMEOUT = 1500;
            await until(() => !!mse.pc && asked('webrtc/offer') === 5, 3000);
            close = await answerSilent(sockets.at(-1));
            try {
                t.ok('webrtc,mse: connected', await connected(mse), state(mse));
                t.ok('webrtc,mse: the connection dropped, MSE goes on', await until(() => !mse.pc, 4000)
                    && openSockets() === 1 && !mse.streamFailed && badge(mse).startsWith(mse.t('loading')),
                    state(mse));
                sockets.at(-1).reply({type: 'error', value: 'mse: streams: stream not found'});
                t.ok('webrtc,mse: MSE\'s error is final', await until(() => mse.streamFailed
                    && badge(mse) === 'error' && openSockets() === 0, 3000), state(mse));
            } finally {
                close();
            }
            mse.DISCONNECT_TIMEOUT = 100;
            mse.remove();
            await sleep(300);

            // the user's pause before the timeout closes the connection: nothing fails after it
            const paused = make({url: 'cam', mode: 'webrtc', muted: true});
            paused.MEDIA_START_TIMEOUT = 1500;
            await until(() => !!paused.pc && asked('webrtc/offer') === 6, 3000);
            close = await answerSilent(sockets.at(-1));
            try {
                t.ok('paused: connected', await connected(paused), state(paused));
                tool(paused, 'play').click();
                await sleep(2500);
                t.ok('paused: no error after the timeout', paused.userPaused && !paused.streamFailed
                    && badge(paused) !== 'error' && !paused.pc, state(paused));
            } finally {
                close();
            }
        },
    },

    'talk: a connected WebRTC with no frame is kept while the user talks, and for a talk-only `media`': {
        run: async t => {
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            const closes = [];
            try {
                const card = make({url: 'cam', mode: 'webrtc', media: 'video,audio,microphone', muted: true});
                card.notify = () => {};
                card.MEDIA_START_TIMEOUT = 1500;
                const state = () => [badge(card), statusText(card), card.pc && card.pc.connectionState,
                    !!card.micTrack, card.streamFailed, openSockets()];
                await until(() => !!card.pc && asked('webrtc/offer') === 1, 3000);
                closes.push(await answerSilent(sockets[0]));
                t.ok('connected', await until(() => card.pc && card.pc.connectionState === 'connected', 8000),
                    state());
                const pc = card.pc;
                await card.toggleMicrophone();
                t.ok('talking', !!card.micTrack, state());
                await sleep(2500);
                t.ok('past the timeout while talking: kept', card.pc === pc && !!card.micTrack
                    && !card.streamFailed, state());
                await card.toggleMicrophone();
                t.ok('the talk ended: dropped at the next check, final', await until(() => card.streamFailed
                    && !card.pc && statusText(card) === card.t('webrtcNoMedia'), 4000), state());
                card.DISCONNECT_TIMEOUT = 100;
                card.remove();
                await sleep(300);

                // talk only: nothing to receive, nothing to wait for
                const only = make({url: 'cam', mode: 'webrtc', media: 'microphone', muted: true});
                only.MEDIA_START_TIMEOUT = 1000;
                await until(() => !!only.pc && asked('webrtc/offer') === 2, 3000);
                closes.push(await answerSilent(sockets.at(-1)));
                t.ok('talk only: connected', await until(() => only.pc
                    && only.pc.connectionState === 'connected', 8000), [!!only.pc]);
                const kept = only.pc;
                await sleep(2000);
                t.ok('talk only: kept past the timeout', only.pc === kept && !only.streamFailed, [!!only.pc]);
                only.DISCONNECT_TIMEOUT = 100;
                only.remove();
                await sleep(300);

                // a speaker's stream: the answer takes only the microphone channel, the picture and sound refused
                const speaker = make({url: 'cam', mode: 'webrtc', media: 'video,audio,microphone', muted: true});
                speaker.MEDIA_START_TIMEOUT = 1000;
                await until(() => !!speaker.pc && asked('webrtc/offer') === 3, 3000);
                closes.push(await answerSilent(sockets.at(-1), 'inactive'));
                t.ok('microphone only: connected', await until(() => speaker.pc
                    && speaker.pc.connectionState === 'connected', 8000), [!!speaker.pc]);
                const kept2 = speaker.pc;
                await sleep(2000);
                t.ok('microphone only: kept past the timeout', speaker.pc === kept2 && !speaker.streamFailed,
                    [!!speaker.pc]);
            } finally {
                closes.forEach(close => close());
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'go2rtc: a socket lost while a connected WebRTC brings no frame reconnects once it is dropped': {
        run: async t => {
            const card = make({url: 'cam', mode: 'webrtc', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            card.MEDIA_START_TIMEOUT = 2000;
            const state = () => [badge(card), card.pc && card.pc.connectionState, card.pcState, sockets.length,
                openSockets(), asked('webrtc/offer'), !!card.reconnectTID];
            await until(() => !!card.pc && asked('webrtc/offer') === 1, 3000);
            const close = await answerSilent(sockets[0]);
            try {
                t.ok('connected', await until(() => card.pc && card.pc.connectionState === 'connected', 8000),
                    state());
                const pc = card.pc;
                sockets[0].close();
                await sleep(800);
                t.ok('connected: kept, upstream\'s reconnect found it and connected nothing', card.pc === pc
                    && sockets.length === 1, state());
                t.ok('dropped after the timeout: a new socket and offer', await until(() => sockets.length === 2
                    && openSockets() === 1 && asked('webrtc/offer') === 2, 4000) && pc.signalingState === 'closed',
                    state());
                t.ok('loading, no error', badge(card).startsWith(card.t('loading')) && !card.streamFailed, state());
            } finally {
                close();
            }
        },
    },

    'talk: WebRTC failing before it played releases the microphone': {
        run: async t => {
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            try {
                const card = make({url: 'cam', mode: 'webrtc', media: 'video,audio,microphone', muted: true});
                card.notify = () => {};
                t.ok('send channel', await until(() => card.pc
                    && card.pc.getTransceivers().some(tr => tr.direction === 'sendonly'), 3000));
                const pc = card.pc;
                Object.defineProperty(pc, 'connectionState', {configurable: true, value: 'connected'});
                await card.toggleMicrophone();
                const track = card.micTrack;
                t.ok('talking', !!track);
                // still before onpcvideo (the socket open): a failure here ends WebRTC for this attempt
                peerState(pc, 'failed');
                t.ok('microphone released', await until(() => !card.micTrack && track.readyState === 'ended', 2000),
                    [!!card.micTrack, track.readyState]);
            } finally {
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'talk: WebRTC that played and is lost ends the talk; a pause the talk put off then stops the stream': {
        run: async t => {
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            const closes = [];
            try {
                const card = make({url: 'cam', mode: 'webrtc', media: 'video,audio,microphone', muted: true});
                card.RECONNECT_TIMEOUT = 300;
                card.notify = () => {};
                const talkActive = () => q(card, '.talk').classList.contains('active');
                const state = () => [badge(card), !!card.micTrack, !!card.micSender, talkActive(), card.userPaused,
                    card._pauseStopped, sockets.length, openSockets(), asked('webrtc/offer'), signs()];
                const plays = async offers => {
                    await until(() => !!card.pc && asked('webrtc/offer') === offers, 3000);
                    closes.push(await answerOffer(sockets.at(-1), {talk: true}));
                    return until(() => card.pcState === WebSocket.OPEN && openSockets() === 0
                        && !card.video.paused, 10000);
                };
                t.ok('WebRTC plays, the socket closed', await plays(1), state());
                await card.toggleMicrophone();
                const track = card.micTrack;
                t.ok('talking', !!track && talkActive(), state());
                // lost: upstream stops the senders' tracks (the talk's, with no 'ended') and connects again
                peerState(card.pc, 'disconnected');
                t.ok('lost while talking: the talk ended, the microphone released', !card.micTrack
                    && !card.micSender && track.readyState === 'ended' && !talkActive(), state());
                t.ok('upstream connects again', await plays(2), state());

                await card.toggleMicrophone();
                t.ok('talking again', !!card.micTrack && talkActive(), state());
                card.pauseByUser();
                t.ok('paused while talking: the call goes on', card.userPaused && !card._pauseStopped
                    && card.pcState === WebSocket.OPEN, state());
                const opened = sockets.length;
                peerState(card.pc, 'failed');
                t.ok('lost while talking under the pause: the talk ended and the stream stopped', !card.micTrack
                    && !talkActive() && card._pauseStopped && !card.pc && !card.ws, state());
                // upstream's onconnect() asked to sign the reconnect's address at once: that request is dropped
                const signed = signs();
                await sleep(800);
                t.ok('past RECONNECT_TIMEOUT: nothing connects under the pause', sockets.length === opened
                    && openSockets() === 0 && signs() === signed && card.userPaused, state());
            } finally {
                closes.forEach(close => close());
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'talk: MSE winning over a WebRTC that carries a talk ends the talk; a pause the talk put off then stops the stream': {
        run: async t => {
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            const closes = [];
            try {
                for (const paused of [false, true]) {
                    const card = make({url: 'cam', mode: 'webrtc,mse', media: 'video,audio,microphone',
                        muted: true});
                    card.notify = () => {};
                    const talkActive = () => q(card, '.talk').classList.contains('active');
                    const state = () => [paused, badge(card), !!card.micTrack, !!card.micSender, talkActive(),
                        card.pcState, card.userPaused, card._pauseStopped, openSockets()];
                    t.ok(`paused ${paused}: MSE and WebRTC asked for`, await until(() => !!card.pc
                        && openSockets() === 1 && asked('webrtc/offer') === closes.length + 1, 3000), state());
                    const socket = sockets.at(-1);
                    // codecs that outrank WebRTC's picture alone (the answer refuses its sound): MSE wins
                    socket.reply({type: 'mse', value: 'video/mp4; codecs="avc1.640029,mp4a.40.2"'});
                    const pc = card.pc;
                    // a talk starts on a connected connection: its first frame still to come
                    Object.defineProperty(pc, 'connectionState', {configurable: true, value: 'connected'});
                    await card.toggleMicrophone();
                    const track = card.micTrack;
                    t.ok(`paused ${paused}: talking`, !!track && talkActive(), state());
                    if (paused) {
                        card.pauseByUser();
                        t.ok('paused while talking: the stream goes on', card.userPaused && !card._pauseStopped
                            && openSockets() === 1, state());
                    }
                    closes.push(await answerOffer(socket, {talk: true}));
                    t.ok(`paused ${paused}: MSE won, the connection dropped`, await until(() => card.pc === null
                        && pc.signalingState === 'closed', 10000), state());
                    t.ok(`paused ${paused}: the talk ended, the microphone released`, !card.micTrack
                        && !card.micSender && track.readyState === 'ended' && !talkActive(), state());
                    t.ok(paused ? 'paused: the stream stopped for the pause' : 'MSE goes on on its socket', paused
                        ? card._pauseStopped && openSockets() === 0 && !card.ws
                        : !card._pauseStopped && openSockets() === 1 && card.ws === socket, state());
                    card.DISCONNECT_TIMEOUT = 100;
                    card.remove();
                    await sleep(300);
                }
            } finally {
                closes.forEach(close => close());
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'talk: MSE winning over a connection kept across a lost socket, after upstream\'s reconnect fired, connects again': {
        run: async t => {
            const chunks = await redWebm();
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            const closes = [];
            try {
                for (const paused of [false, true]) {
                    const card = make({url: 'cam', mode: 'webrtc,mse', media: 'video,audio,microphone',
                        muted: true});
                    card.RECONNECT_TIMEOUT = 300;
                    // past the moment the frames start: watchPeerMedia() would drop the connection by itself then
                    card.MEDIA_START_TIMEOUT = 10000;
                    card.notify = () => {};
                    const talkActive = () => q(card, '.talk').classList.contains('active');
                    const state = () => [paused, badge(card), statusText(card), card.pc && card.pc.connectionState,
                        card.pcState, !!card.micTrack, talkActive(), card.userPaused, card._pauseStopped,
                        sockets.length, openSockets(), !!card.reconnectTID, card.wsState, card.streamFailed];
                    const offers = asked('webrtc/offer');
                    const mses = asked('mse');
                    t.ok(`paused ${paused}: MSE and WebRTC asked for`, await until(() => !!card.pc
                        && openSockets() === 1 && asked('webrtc/offer') === offers + 1 && asked('mse') === mses + 1,
                        3000), state());
                    const socket = sockets.at(-1);
                    // codecs that outrank WebRTC's picture alone (the answer refuses its sound): MSE wins over the
                    // connection's first frame, as long as nothing replaces them
                    socket.reply({type: 'mse', value: 'video/mp4; codecs="avc1.640029,mp4a.40.2"'});
                    let start;
                    const later = new Promise(resolve => { start = resolve; });
                    closes.push(await answerOffer(socket, {talk: true, from: later}));
                    t.ok(`paused ${paused}: connected, no frame yet`, await until(() => card.pc
                        && card.pc.connectionState === 'connected', 8000) && card.pcState === WebSocket.CONNECTING,
                        state());
                    const pc = card.pc;
                    await card.toggleMicrophone();
                    t.ok(`paused ${paused}: talking`, !!card.micTrack && talkActive(), state());
                    if (paused) {
                        card.pauseByUser();
                        t.ok('paused while talking: the stream goes on', card.userPaused && !card._pauseStopped,
                            state());
                    }
                    // go2rtc's socket lost (a Home Assistant restart): the connection carries the talk on, and
                    // upstream's reconnect, due at once (the connect is older than RECONNECT_TIMEOUT), finds it
                    // there and connects nothing
                    const opened = sockets.length;
                    socket.close();
                    await sleep(800);
                    t.ok(`paused ${paused}: socket lost: the connection kept, the reconnect fired, nothing connected`,
                        card.pc === pc && !card.ws && !card.reconnectTID && sockets.length === opened
                        && card.wsState === WebSocket.CONNECTING, state());
                    // its first frame now: upstream ranks it against the lost socket's MSE codecs, and MSE wins
                    start();
                    t.ok(`paused ${paused}: MSE won, the connection dropped, the talk ended`, await until(() =>
                        card.pc !== pc && pc.signalingState === 'closed', 8000) && !card.micTrack && !talkActive(),
                        state());
                    if (paused) {
                        // the pause the talk put off stops the stream: nothing connects until the user plays
                        await sleep(500);
                        t.ok('paused: stopped for the pause, nothing connects', card._pauseStopped
                            && sockets.length === opened && openSockets() === 0
                            && card.wsState === WebSocket.CLOSED && !card.streamFailed, state());
                        tool(card, 'play').click();
                        t.ok('paused: play connects anew', await until(() => sockets.length === opened + 1
                            && openSockets() === 1 && asked('mse') === mses + 2, 3000), state());
                    } else {
                        t.ok('a new socket asks for MSE and WebRTC again', await until(() =>
                            sockets.length === opened + 1 && openSockets() === 1 && asked('mse') === mses + 2
                            && asked('webrtc/offer') === offers + 2, 3000), state());
                        sockets.at(-1).reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                        await sleep(100);
                        chunks.forEach(chunk => sockets.at(-1).dispatchEvent(new MessageEvent('message',
                            {data: chunk.slice(0)})));
                        t.ok('MSE plays again, no error', await until(() => badge(card) === 'MSE'
                            && card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !card.video.paused
                            && isRed(centrePixel(card.video)), 6000) && !card.streamFailed, state());
                    }
                    card.DISCONNECT_TIMEOUT = 100;
                    card.remove();
                    await sleep(300);
                }
            } finally {
                closes.forEach(close => close());
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'talk: a talk-only call goes on when go2rtc\'s socket is lost; its failure later ends the talk and connects anew': {
        run: async t => {
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            const closes = [];
            try {
                const card = make({url: 'cam', mode: 'webrtc', media: 'microphone', muted: true});
                card.RECONNECT_TIMEOUT = 300;
                card.notify = () => {};
                const talkActive = () => q(card, '.talk').classList.contains('active');
                const state = () => [badge(card), card.pc && card.pc.connectionState, card.pcState, !!card.micTrack,
                    talkActive(), sockets.length, openSockets(), asked('webrtc/offer'), !!card.reconnectTID];
                await until(() => !!card.pc && asked('webrtc/offer') === 1, 3000);
                closes.push(await answerSilent(sockets[0]));
                t.ok('connected', await until(() => card.pc && card.pc.connectionState === 'connected', 8000),
                    state());
                const pc = card.pc;
                await card.toggleMicrophone();
                const track = card.micTrack;
                t.ok('talking', !!track && talkActive(), state());
                // go2rtc's socket lost (a Home Assistant restart): the call needs no more signalling
                sockets[0].close();
                await sleep(800);
                t.ok('socket lost: the call and its talk go on, upstream\'s reconnect connected nothing',
                    card.pc === pc && card.pcState === WebSocket.CONNECTING && card.micTrack === track
                    && track.readyState === 'live' && talkActive() && sockets.length === 1, state());
                t.ok('the microphone still on the call', pc.getSenders().some(sender => sender.track === track),
                    state());
                // the call fails later: upstream stops the talk's track and connects again
                peerState(pc, 'failed');
                t.ok('failed: the talk ended', !card.micTrack && track.readyState === 'ended' && !talkActive(),
                    state());
                t.ok('failed: a new socket and offer', await until(() => sockets.length === 2 && openSockets() === 1
                    && asked('webrtc/offer') === 2, 3000) && !card.streamFailed, state());
            } finally {
                closes.forEach(close => close());
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'go2rtc webrtc,mse: a socket lost while MSE plays beside a WebRTC that has nothing to receive comes back': {
        run: async t => {
            const chunks = await redWebm();
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            const closes = [];
            const MSE = 'video/webm; codecs="vp8"';
            const feed = socket => chunks.forEach(chunk => socket.dispatchEvent(new MessageEvent('message',
                {data: chunk.slice(0)})));
            const playsRed = card => until(() => card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
                && !card.video.paused && isRed(centrePixel(card.video)), 6000);
            const receives = pc => pc.getTransceivers().some(tr => tr.currentDirection === 'recvonly');
            const talkActive = card => q(card, '.talk').classList.contains('active');
            const state = card => [badge(card), statusText(card), card.pc && card.pc.connectionState, card.pcState,
                !!card.micTrack, sockets.length, openSockets(), asked('mse'), asked('webrtc/offer'),
                !!card.reconnectTID, card.video.paused, card.streamFailed];
            /**
             * A card of `webrtc,mse` whose MSE plays and whose WebRTC connects to an answer that takes only the
             * microphone (a camera whose codecs WebRTC cannot carry, a backchannel that matches): MSE is the
             * picture, the connection never plays.
             * @param {string} label
             * @param {string} [direction] the answer's video: 'inactive' (nothing to receive), 'sendonly' (a
             *     silent track: something to receive that brings no frame)
             */
            const start = async (label, direction = 'inactive') => {
                const offers = asked('webrtc/offer');
                const mses = asked('mse');
                const card = make({url: 'cam', mode: 'webrtc,mse', media: 'video,audio,microphone', muted: true});
                card.RECONNECT_TIMEOUT = 300;
                card.MEDIA_START_TIMEOUT = 1500;
                card.notify = () => {};
                await until(() => !!card.pc && asked('mse') === mses + 1 && asked('webrtc/offer') === offers + 1,
                    3000);
                const socket = sockets.at(-1);
                socket.reply({type: 'mse', value: MSE});
                await sleep(100);
                feed(socket);
                t.ok(`${label}: MSE plays`, await playsRed(card), state(card));
                closes.push(await answerSilent(socket, direction));
                t.ok(`${label}: WebRTC connected, never plays`, await until(() => card.pc
                    && card.pc.connectionState === 'connected', 8000)
                    && receives(card.pc) === (direction !== 'inactive') && badge(card) === 'MSE', state(card));
                return card;
            };
            /** The lost socket's modes asked again on a new one, whose MSE plays. */
            const comesBack = async (card, label, pc) => {
                const opened = sockets.length;
                const mses = asked('mse');
                t.ok(`${label}: the connection dropped, a new socket asks for MSE and WebRTC again`, await until(() =>
                    sockets.length === opened + 1 && openSockets() === 1 && asked('mse') === mses + 1
                    && !!card.pc && card.pc !== pc, 4000) && pc.signalingState === 'closed', state(card));
                sockets.at(-1).reply({type: 'mse', value: MSE});
                await sleep(100);
                feed(sockets.at(-1));
                t.ok(`${label}: MSE plays again, no error`, await playsRed(card) && !card.streamFailed, state(card));
            };
            const done = async card => {
                card.DISCONNECT_TIMEOUT = 100;
                card.remove();
                await sleep(300);
            };
            try {
                // nothing to receive: the connection would never end, and upstream's reconnect connects nothing
                // while there is one
                const card = await start('microphone only');
                let pc = card.pc;
                sockets.at(-1).close();
                await comesBack(card, 'microphone only', pc);
                await done(card);

                // the same while the user talks: the talk goes on over the new socket's offer
                const talking = await start('talking');
                pc = talking.pc;
                await talking.toggleMicrophone();
                const track = talking.micTrack;
                t.ok('talking: talking', !!track && talkActive(talking), state(talking));
                sockets.at(-1).close();
                await comesBack(talking, 'talking', pc);
                t.ok('talking: the talk goes on, its microphone on the new connection', talking.micTrack === track
                    && track.readyState === 'live' && talkActive(talking)
                    && talking.pc.getSenders().some(sender => sender.track === track), state(talking));
                await done(talking);

                // upstream's own MSE recovery: a media error closes the socket for a reconnect
                const broken = await start('media error');
                pc = broken.pc;
                sockets.at(-1).dispatchEvent(new MessageEvent('message', {data: new Uint8Array(4000).fill(7).buffer}));
                await comesBack(broken, 'media error', pc);
                await done(broken);

                // something to receive that brings no frame, while the user talks: kept as it may still play, then
                // dropped at the media timeout with the talk carried on, rather than kept for the talk without MSE
                const silent = await start('silent', 'sendonly');
                pc = silent.pc;
                await silent.toggleMicrophone();
                const silentTrack = silent.micTrack;
                const opened = sockets.length;
                sockets.at(-1).close();
                await sleep(800);
                t.ok('silent: kept at first, as it may still play', silent.pc === pc && sockets.length === opened,
                    state(silent));
                await comesBack(silent, 'silent', pc);
                t.ok('silent: the talk goes on', silent.micTrack === silentTrack && silentTrack.readyState === 'live'
                    && talkActive(silent), state(silent));
                await done(silent);

                // MSE out (go2rtc's error: a speaker's stream has nothing to send): the socket carries no stream,
                // and the call goes on without it
                const offers = asked('webrtc/offer');
                const speaker = make({url: 'cam', mode: 'webrtc,mse', media: 'video,audio,microphone', muted: true});
                speaker.RECONNECT_TIMEOUT = 300;
                speaker.notify = () => {};
                await until(() => !!speaker.pc && asked('webrtc/offer') === offers + 1, 3000);
                sockets.at(-1).reply({type: 'error', value: 'mse: codecs not matched'});
                closes.push(await answerSilent(sockets.at(-1), 'inactive'));
                t.ok('speaker: connected', await until(() => speaker.pc
                    && speaker.pc.connectionState === 'connected', 8000), state(speaker));
                const call = speaker.pc;
                await speaker.toggleMicrophone();
                const speakerTrack = speaker.micTrack;
                const speakerSockets = sockets.length;
                sockets.at(-1).close();
                await sleep(800);
                t.ok('speaker: the call and its talk go on, nothing connects', speaker.pc === call
                    && speaker.micTrack === speakerTrack && speakerTrack.readyState === 'live'
                    && sockets.length === speakerSockets, state(speaker));
            } finally {
                closes.forEach(close => close());
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'talk: a late event of a dropped connection leaves the talk the reconnect\'s offer carried on': {
        run: async t => {
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            try {
                const card = make({url: 'cam', mode: 'webrtc', media: 'video,audio,microphone', muted: true});
                card.RECONNECT_TIMEOUT = 300;
                card.notify = () => {};
                const talkActive = () => q(card, '.talk').classList.contains('active');
                const state = () => [!!card.micTrack, talkActive(), sockets.length, openSockets(),
                    asked('webrtc/offer')];
                await until(() => !!card.pc && asked('webrtc/offer') === 1, 3000);
                const first = card.pc;
                Object.defineProperty(first, 'connectionState', {configurable: true, value: 'connected'});
                await card.toggleMicrophone();
                const track = card.micTrack;
                t.ok('talking', !!track && talkActive(), state());
                // the socket lost while ICE has not started: dropped with the microphone kept for the reconnect
                Object.defineProperty(first, 'connectionState', {configurable: true, value: 'new'});
                sockets[0].close();
                t.ok('the reconnect\'s offer carries the talk on', await until(() => card.pc && card.pc !== first
                    && asked('webrtc/offer') === 2 && card.pc.getSenders().some(sender => sender.track === track),
                    3000) && card.micTrack === track && talkActive(), state());
                // an event of the dropped connection (the stand's own: a closed one fires none in a browser)
                peerState(first, 'failed');
                t.ok('the talk goes on over the new connection', card.micTrack === track
                    && track.readyState === 'live' && talkActive()
                    && card.pc.getSenders().some(sender => sender === card.micSender), state());
            } finally {
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'go2rtc: an error a later mode replaces does not count (mjpeg fallback)': {
        run: async t => {
            const card = make({url: 'cam', mode: 'mse,mjpeg', muted: true});
            const state = () => [badge(card), playIcon(card), card.video.paused, card.userPaused, sockets.length];
            t.ok('MSE asked for', await until(() => openSockets() === 1
                && wsLog.some(msg => msg.type === 'mse'), 3000), state());
            sockets[0].reply({type: 'error', value: 'mse: streams: codecs not matched'});
            // upstream falls back to mjpeg on an error of its first mode: the error is shown, yet not final
            t.ok('error shown, not final: icon pause', await until(() => badge(card) === 'error', 3000)
                && !card.streamFailed && playIcon(card) === 'mdi:pause', state());
            t.ok('mjpeg asked for', wsLog.some(msg => msg.type === 'mjpeg'), wsLog);
            sockets[0].reply({type: 'mjpeg'});
            t.ok('badge MJPEG, icon pause', await until(() => badge(card) === 'MJPEG', 3000)
                && playIcon(card) === 'mdi:pause', state());
            tool(card, 'play').click();
            t.ok('play: a pause, no restart', card.userPaused && sockets.length === 1, state());

            // the fallback failing too ends the attempt
            tool(card, 'reconnect').click();
            t.ok('reconnect: MSE asked for again', await until(() => sockets.length === 2 && openSockets() === 1
                && wsLog.filter(msg => msg.type === 'mse').length === 2, 3000), state());
            sockets[1].reply({type: 'error', value: 'mse: streams: codecs not matched'});
            t.ok('MSE error: not final', await until(() => badge(card) === 'error', 3000) && !card.streamFailed,
                state());
            sockets[1].reply({type: 'error', value: 'mjpeg: streams: stream not found'});
            t.ok('mjpeg error too: final, icon play', await until(() => card.streamFailed
                && playIcon(card) === 'mdi:play', 3000), state());
        },
    },

    'go2rtc: an error of a mode that loses the race does not count (webrtc,mse)': {
        run: async t => {
            const card = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            const asked = type => wsLog.filter(msg => msg.type === type).length;
            const state = () => [badge(card), playIcon(card), card.video.paused, card.userPaused, sockets.length,
                card.streamFailed];
            t.ok('MSE and WebRTC asked for', await until(() => openSockets() === 1 && asked('mse') === 1
                && asked('webrtc/offer') === 1, 3000), state());
            // MSE fails at once while WebRTC still negotiates; a candidate's error leaves WebRTC trying
            sockets[0].reply({type: 'error', value: 'mse: codecs not matched'});
            sockets[0].reply({type: 'error', value: 'webrtc/candidate: bad candidate'});
            t.ok('error shown, not final: icon pause', await until(() => badge(card) === 'error', 3000)
                && !card.streamFailed && playIcon(card) === 'mdi:pause' && !card.video.paused, state());
            card.play();
            await sleep(300);
            t.ok('no restart meanwhile, still not final', sockets.length === 1 && openSockets() === 1
                && !card.streamFailed && playIcon(card) === 'mdi:pause', state());
            // the offer's error ends the last mode
            sockets[0].reply({type: 'error', value: 'webrtc/offer: codecs not matched'});
            t.ok('final: icon play, the element paused', await until(() => card.streamFailed
                && playIcon(card) === 'mdi:play' && card.video.paused, 3000), state());
            await sleep(300);
            t.ok('the card\'s pause is not the user\'s', !card.userPaused && sockets.length === 1, state());
            tool(card, 'play').click();
            t.ok('play: one new socket', await until(() => sockets.length === 2 && openSockets() === 1
                && asked('mse') === 2, 3000), state());

            // an error that names no mode (Home Assistant's side of the connection) ends them all
            sockets[1].reply({type: 'error', value: 'unable to reach go2rtc'});
            t.ok('an error naming no mode: final', await until(() => badge(card) === 'error' && card.streamFailed
                && playIcon(card) === 'mdi:play', 3000), state());
        },
    },

    'go2rtc: WebRTC failing last after the MSE badge\'s mode went out is shown as final (webrtc,mse)': {
        run: async t => {
            const card = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            const state = () => [badge(card), card.video.paused, card.streamFailed, card._pendingModes.join(),
                sockets.length, openSockets()];
            t.ok('MSE and WebRTC asked for', await until(() => openSockets() === 1 && asked('mse') === 1
                && !!card.pc, 3000), state());
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            t.ok('badge MSE', await until(() => badge(card) === 'MSE', 3000), state());
            // MSE out while WebRTC still tries: not final, the badge stays
            sockets[0].reply({type: 'error', value: 'mse: source lost'});
            await sleep(300);
            t.ok('MSE out, WebRTC trying: not final', badge(card) === 'MSE' && !card.streamFailed, state());
            peerState(card.pc, 'failed');
            t.ok('WebRTC failed too: final over the MSE badge, socket closed', await until(() => badge(card) === 'error'
                && card.streamFailed && openSockets() === 0, 3000), state());
        },
    },

    'go2rtc MSE with ui: false: a final error after the stream played is shown; one play on the video tries again': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'mse', muted: true, ui: false});
            const state = () => [badge(card), statusText(card), card.video.paused, card.userPaused, card.streamFailed,
                sockets.length, openSockets()];
            try {
                t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
                sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
                for (const chunk of chunks) sockets[0].dispatchEvent(new MessageEvent('message', {data: chunk}));
                t.ok('MSE plays the data', await until(() => card.video.readyState >= 2 && !card.video.paused
                    && isRed(centrePixel(card.video)) && badge(card) === 'MSE', 5000), state());
                sockets[0].reply({type: 'error', value: 'mse: source lost'});
                t.ok('late error: shown, final, paused, socket closed', await until(() => badge(card) === 'error'
                    && card.streamFailed && card.video.paused && openSockets() === 0, 3000), state());
                t.ok('status names go2rtc\'s error', statusText(card) === 'mse: source lost', statusText(card));
                await sleep(300);
                t.ok('the card\'s pause is not the user\'s; no reconnect by itself', !card.userPaused
                    && sockets.length === 1 && isRed(centrePixel(card.video)), state());
                Object.defineProperty(navigator, 'userActivation', {configurable: true, value: {isActive: true}});
                HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
                t.ok('one play on the video: one new socket', await until(() => sockets.length === 2
                    && openSockets() === 1, 3000), state());
            } finally {
                delete navigator.userActivation;
            }
        },
    },

    'go2rtc MSE: Home Assistant\'s error after the stream played is final; upstream reconnects and plays': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.RECONNECT_TIMEOUT = 500;
            const state = () => [badge(card), statusText(card), card.video.paused, card.userPaused, card.streamFailed,
                sockets.length, openSockets(), playIcon(card)];
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            for (const chunk of chunks) sockets[0].dispatchEvent(new MessageEvent('message', {data: chunk}));
            t.ok('MSE plays the data', await until(() => card.video.readyState >= 2 && !card.video.paused
                && badge(card) === 'MSE', 5000), state());
            // upstream's reconnect comes 1.5 s after the error: the error state is seen first
            card.RECONNECT_TIMEOUT = Date.now() - card.connectTS + 1500;
            sockets[0].reply({type: 'error', value: 'unable to reach go2rtc'});
            t.ok('late error: shown, final, icon play', await until(() => badge(card) === 'error'
                && card.streamFailed && playIcon(card) === 'mdi:play', 3000), state());
            if (!t.ok('upstream reconnects', await until(() => sockets.length === 2 && openSockets() === 1
                && asked('mse') === 2, 3000), state())) return;
            t.ok('the new connect loads, not the user\'s pause', badge(card).startsWith('Loading') && !card.userPaused
                && !card.streamFailed, state());
            sockets[1].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            for (const chunk of chunks) sockets[1].dispatchEvent(new MessageEvent('message', {data: chunk}));
            t.ok('it plays again by itself', await until(() => badge(card) === 'MSE' && !card.video.paused
                && card.video.readyState >= 2, 5000), state());
        },
    },

    'go2rtc: an error of a mode that lost the race after MSE played changes nothing (webrtc,mse)': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            const state = () => [badge(card), card.video.paused, card.userPaused, card.streamFailed, sockets.length,
                openSockets()];
            t.ok('MSE and WebRTC asked for', await until(() => openSockets() === 1 && asked('mse') === 1
                && asked('webrtc/offer') === 1, 3000), state());
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            for (const chunk of chunks) sockets[0].dispatchEvent(new MessageEvent('message', {data: chunk}));
            t.ok('MSE plays', await until(() => card.video.readyState >= 2 && !card.video.paused
                && badge(card) === 'MSE', 5000), state());
            // WebRTC lost the race: its error comes after MSE played, with MSE still in the connection's modes
            sockets[0].reply({type: 'error', value: 'webrtc/offer: codecs not matched'});
            await sleep(400);
            t.ok('WebRTC lost: badge MSE, playing, socket open, not final', badge(card) === 'MSE'
                && !card.video.paused && !card.streamFailed && openSockets() === 1 && sockets.length === 1, state());
        },
    },

    'go2rtc with ui: false: after an error a play on the video tries again, the card\'s own play does not': {
        run: async t => {
            const card = make({url: 'cam', mode: 'mse', muted: true, ui: false});
            const activation = isActive => Object.defineProperty(navigator, 'userActivation',
                {configurable: true, value: {isActive}});
            try {
                t.ok('MSE asked for', await until(() => openSockets() === 1
                    && wsLog.some(msg => msg.type === 'mse'), 3000));
                // the user's gesture still active, as after a tap on Reload stream that failed again at once
                activation(true);
                t.ok('waiting for data: the element plays', !card.video.paused);
                sockets[0].reply({type: 'error', value: 'mse: streams: stream not found'});
                t.ok('error shown', await until(() => badge(card) === 'error', 3000), badge(card));
                // the video's own controls then offer play, as after the final HLS error
                t.ok('the element paused, with its source', card.video.paused && !!card.video.src);
                await sleep(200);
                t.ok('that pause is not the user\'s; the socket closed', !card.userPaused && sockets.length === 1
                    && openSockets() === 0, [card.userPaused, sockets.length, openSockets()]);
                // the card's own play() as on a return to view
                activation(false);
                card.play();
                await sleep(500);
                t.ok('the card\'s own play: no restart, still paused', sockets.length === 1 && badge(card) === 'error'
                    && card.video.paused, [sockets.length, badge(card)]);
                // one press of play on the video's own controls
                activation(true);
                HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
                t.ok('one play on the video: one new socket', await until(() => sockets.length === 2
                    && openSockets() === 1, 3000), sockets.length);
                await sleep(500);
                t.ok('one connect', sockets.length === 2, sockets.length);
            } finally {
                delete navigator.userActivation;
            }
        },
    },

    'go2rtc: a final error from go2rtc closes its connection at once, keeps MSE\'s source; no retry by itself': {
        run: async t => {
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), playIcon(card), card.wsState, !!card.ws, sockets.length, openSockets()];
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
            sockets[0].reply({type: 'error', value: 'mse: streams: stream not found'});
            t.ok('final', await until(() => card.streamFailed, 3000), state());
            t.ok('the socket closed at once', await until(() => openSockets() === 0, 500)
                && card.ws === null && card.wsState === WebSocket.CLOSED, state());
            t.ok('MSE\'s source kept, paused', !!card.video.getAttribute('src') && card.video.paused, state());
            await sleep(1000);
            t.ok('no reconnect by itself', sockets.length === 1 && !card.reconnectTID, state());
            tool(card, 'play').click();
            t.ok('play: one new socket', await until(() => sockets.length === 2 && openSockets() === 1, 3000),
                state());
            await sleep(500);
            t.ok('one connect', sockets.length === 2, state());
        },
    },

    'go2rtc: an offer error, an mjpeg error and a WebRTC connection that fails close the socket and the peer': {
        run: async t => {
            const state = card => [badge(card), card.wsState, card.pcState, card.pc && card.pc.signalingState,
                sockets.length, openSockets()];
            const offer = make({url: 'cam', mode: 'webrtc', muted: true});
            offer.RECONNECT_TIMEOUT = 300;
            t.ok('offer sent', await until(() => !!offer.pc && openSockets() === 1, 3000), state(offer));
            sockets.at(-1).reply({type: 'error', value: 'webrtc/offer: codecs not matched'});
            t.ok('offer error: closed, no peer connection left', await until(() => offer.streamFailed
                && openSockets() === 0 && offer.pc === null && offer.pcState === WebSocket.CLOSED, 3000),
                state(offer));
            offer.DISCONNECT_TIMEOUT = 50;
            offer.remove();
            await sleep(200);

            const mjpeg = make({url: 'cam', mode: 'mjpeg', muted: true});
            t.ok('mjpeg asked for', await until(() => openSockets() === 1 && asked('mjpeg') === 1, 3000),
                state(mjpeg));
            sockets.at(-1).reply({type: 'error', value: 'mjpeg: streams: stream not found'});
            t.ok('mjpeg error: closed', await until(() => mjpeg.streamFailed && openSockets() === 0, 3000),
                state(mjpeg));
            mjpeg.DISCONNECT_TIMEOUT = 50;
            mjpeg.remove();
            await sleep(200);

            const ice = make({url: 'cam', mode: 'webrtc', muted: true});
            t.ok('failing: offer sent', await until(() => !!ice.pc && openSockets() === 1, 3000), state(ice));
            peerState(ice.pc, 'failed');
            t.ok('WebRTC failed: closed', await until(() => ice.streamFailed && openSockets() === 0
                && !ice.ws && !ice.pc, 3000), state(ice));
        },
    },

    'go2rtc: an error from Home Assistant\'s side closes the socket and upstream reconnects (webrtc and mse)': {
        run: async t => {
            for (const mode of ['webrtc', 'mse']) {
                const card = make({url: 'cam', mode, muted: true});
                card.RECONNECT_TIMEOUT = 600;
                const before = sockets.length;
                const state = () => [mode, badge(card), card.wsState, card.pc && card.pc.signalingState,
                    sockets.length, openSockets(), !!card.reconnectTID];
                t.ok(`${mode}: asked for`, await until(() => openSockets() === 1 && sockets.length === before + 1
                    && asked(mode === 'mse' ? 'mse' : 'webrtc/offer') > 0, 3000), state());
                // the WebRTC Camera integration's own error (go2rtc unreachable) names no mode
                sockets.at(-1).reply({type: 'error', value: 'Cannot connect to host go2rtc.test:1984'});
                t.ok(`${mode}: final, the socket closed, no peer connection, a reconnect pending`, await until(
                    () => card.streamFailed && openSockets() === 0 && !card.pc && !!card.reconnectTID, 3000), state());
                t.ok(`${mode}: upstream reconnects by itself`, await until(() => sockets.length === before + 2
                    && openSockets() === 1, 3000), state());
                t.ok(`${mode}: loading, icon pause`, badge(card) !== 'error' && playIcon(card) === 'mdi:pause',
                    state());
                card.DISCONNECT_TIMEOUT = 50;
                card.remove();
                await sleep(200);
            }
        },
    },

    'go2rtc: out of sight after a final error the card stays failed; the return tries again': {
        run: async t => {
            const card = make({url: 'cam', mode: 'mse', muted: true});
            const state = () => [badge(card), playIcon(card), card.streamFailed, sockets.length, openSockets()];
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
            sockets[0].reply({type: 'error', value: 'mse: streams: stream not found'});
            t.ok('final', await until(() => card.streamFailed, 3000), state());
            card.DISCONNECT_TIMEOUT = 100;
            card.disconnectedCallback();
            await sleep(400);
            t.ok('after the disconnect timer: still the error, icon play', card.streamFailed
                && badge(card) === 'error' && playIcon(card) === 'mdi:play' && openSockets() === 0, state());
            card.connectedCallback();
            t.ok('return: one new connect', await until(() => sockets.length === 2 && openSockets() === 1, 3000),
                state());
        },
    },

    'go2rtc MSE with ui: false: a media error ends the attempt, one play on the video tries again at once': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'mse', muted: true, ui: false});
            // upstream's reconnect after the media error comes well after the checks below
            card.RECONNECT_TIMEOUT = 8000;
            const state = () => [badge(card), statusText(card), card.video.paused, card.userPaused, sockets.length,
                openSockets(), asked('mse')];
            const feed = async socket => {
                socket.reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
                for (const chunk of chunks) socket.dispatchEvent(new MessageEvent('message', {data: chunk}));
            };
            // bytes the browser cannot parse: MEDIA_ERR_DECODE on the MSE source
            const garbage = socket => socket.dispatchEvent(new MessageEvent('message',
                {data: new Uint8Array(4000).fill(7).buffer}));
            const activation = isActive => Object.defineProperty(navigator, 'userActivation',
                {configurable: true, value: {isActive}});
            try {
                t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
                await feed(sockets[0]);
                t.ok('MSE plays the data', await until(() => card.video.readyState >= 2
                    && isRed(centrePixel(card.video)), 5000), state());
                // a recent gesture of the user's: the pause the browser makes on the error is still not theirs
                activation(true);
                garbage(sockets[0]);
                t.ok('the error shown, final', await until(() => badge(card) === 'error' && card.streamFailed, 3000),
                    state());
                t.ok('its text', statusText(card).startsWith('Video error: '), statusText(card));
                t.ok('the element paused, with its source', card.video.paused
                    && !!card.video.getAttribute('src'), state());
                t.ok('upstream closed the socket, its reconnect pending', openSockets() === 0 && !!card.reconnectTID,
                    state());
                await sleep(200);
                t.ok('that pause is not the user\'s', !card.userPaused, state());
                // the card's own play() as on a return to view: nothing
                activation(false);
                card.play();
                await sleep(300);
                t.ok('the card\'s own play: no restart, still paused', sockets.length === 1 && card.video.paused,
                    state());
                // one press of play on the video's own controls
                activation(true);
                HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
                t.ok('one play on the video: a new socket at once', await until(() => sockets.length === 2
                    && openSockets() === 1 && asked('mse') === 2, 1500), state());
                t.ok('upstream\'s pending reconnect dropped', !card.reconnectTID, state());
                t.ok('loading, not paused by the user', badge(card) !== 'error' && !card.userPaused, state());

                // left alone, upstream's reconnect follows the error and clears it
                card.RECONNECT_TIMEOUT = 1500;
                activation(false);
                await feed(sockets[1]);
                t.ok('plays again', await until(() => card.video.readyState >= 2 && !card.video.paused, 5000),
                    state());
                garbage(sockets[1]);
                t.ok('error again', await until(() => badge(card) === 'error', 3000), state());
                t.ok('upstream reconnects by itself', await until(() => sockets.length === 3 && openSockets() === 1
                    && asked('mse') === 3, 4000), state());
                t.ok('the error cleared', badge(card) !== 'error' && !card.streamFailed, state());
            } finally {
                delete navigator.userActivation;
            }
        },
    },

    'go2rtc MSE with ui: false: a media error before the first frame leaves the video\'s own play working': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'mse', muted: true, ui: false});
            card.RECONNECT_TIMEOUT = 8000;
            const video = card.video;
            const state = () => [badge(card), statusText(card), video.paused, card.userPaused, video.error
                && video.error.code, video.networkState, sockets.length, openSockets(), asked('mse')];
            // the element as the error leaves it, before the card's listener: a capturing one on the video's root
            // runs first (the event stays inside the shadow root)
            const root = video.getRootNode();
            const errors = [];
            const onError = e => {
                if (e.target === video) errors.push([video.error && video.error.code, video.networkState]);
            };
            root.addEventListener('error', onError, true);
            const activation = isActive => Object.defineProperty(navigator, 'userActivation',
                {configurable: true, value: {isActive}});
            try {
                t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
                sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
                // a recent gesture of the user's: the pause the browser makes on the error is still not theirs
                activation(true);
                // bytes the browser cannot parse, before any metadata: the source fails as a whole
                sockets[0].dispatchEvent(new MessageEvent('message', {data: new Uint8Array(4000).fill(7).buffer}));
                t.ok('the error shown, final', await until(() => badge(card) === 'error' && card.streamFailed, 3000),
                    state());
                t.ok('its text', statusText(card).startsWith('Video error: '), statusText(card));
                check(t, 'the error left no source (MEDIA_ERR_SRC_NOT_SUPPORTED, NETWORK_NO_SOURCE)', errors[0],
                    [MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED, HTMLMediaElement.NETWORK_NO_SOURCE]);
                await sleep(200);
                t.ok('the element has a source again, paused, without the error', !video.error && video.paused
                    && video.networkState !== HTMLMediaElement.NETWORK_NO_SOURCE && !!video.getAttribute('src'),
                    state());
                t.ok('upstream closed the socket, its reconnect pending', openSockets() === 0 && !!card.reconnectTID,
                    state());
                t.ok('that pause is not the user\'s', !card.userPaused, state());
                // one press of play on the video's own controls: a 'play', no rejection
                activation(true);
                let rejected = null;
                HTMLMediaElement.prototype.play.call(video).catch(er => {
                    rejected = er.name;
                });
                t.ok('one play on the video: a new socket at once', await until(() => sockets.length === 2
                    && openSockets() === 1 && asked('mse') === 2, 1500), [rejected, ...state()]);
                t.ok('upstream\'s pending reconnect dropped', !card.reconnectTID, state());
                t.ok('loading, not paused by the user', badge(card) !== 'error' && !card.userPaused, state());
                activation(false);
                sockets[1].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
                for (const chunk of chunks) sockets[1].dispatchEvent(new MessageEvent('message', {data: chunk}));
                t.ok('plays again', await until(() => video.readyState >= 2 && !video.paused
                    && isRed(centrePixel(video)), 5000), state());
            } finally {
                root.removeEventListener('error', onError, true);
                delete navigator.userActivation;
            }
        },
    },

    'go2rtc MSE with ui: false: a socket go2rtc closes early: one play on the video connects at once': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'mse', muted: true, ui: false});
            // upstream's reconnect comes well after the checks below
            card.RECONNECT_TIMEOUT = 8000;
            const state = () => [badge(card), card.video.paused, card.userPaused, !!card.reconnectTID, sockets.length,
                openSockets(), asked('mse')];
            const feed = async socket => {
                socket.reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
                for (const chunk of chunks) socket.dispatchEvent(new MessageEvent('message', {data: chunk}));
            };
            const activation = isActive => Object.defineProperty(navigator, 'userActivation',
                {configurable: true, value: {isActive}});
            try {
                t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
                await feed(sockets[0]);
                t.ok('MSE plays the data', await until(() => card.video.readyState >= 2 && !card.video.paused
                    && isRed(centrePixel(card.video)), 5000), state());
                // a recent gesture of the user's: the card's own pause must still not count as theirs
                activation(true);
                sockets[0].close();
                t.ok('held: paused by the card, loading, upstream\'s reconnect pending', await until(() =>
                    card.video.paused && badge(card) === 'Loading..' && !!card.reconnectTID, 1000), state());
                await sleep(200);
                t.ok('that pause is not the user\'s, the reconnect still pending', !card.userPaused
                    && !!card.reconnectTID && sockets.length === 1, state());
                t.ok('the frame kept', card.video.src.startsWith('blob:') && isRed(centrePixel(card.video)), state());
                // one press of play on the video's own controls
                HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
                t.ok('one play: a new socket at once', await until(() => sockets.length === 2 && openSockets() === 1
                    && asked('mse') === 2, 1500), state());
                t.ok('upstream\'s pending reconnect dropped, not paused by the user', !card.reconnectTID
                    && !card.userPaused, state());
                activation(false);
                await feed(sockets[1]);
                t.ok('plays again', await until(() => card.video.readyState >= 2 && !card.video.paused
                    && badge(card) === 'MSE', 5000), state());
            } finally {
                delete navigator.userActivation;
            }
        },
    },

    'go2rtc MSE: a socket go2rtc closes early: left alone the reconnect plays it; the play button still pauses': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.RECONNECT_TIMEOUT = 2500;
            const state = () => [badge(card), playIcon(card), card.video.paused, card.userPaused, !!card.reconnectTID,
                sockets.length, openSockets(), asked('mse')];
            const feed = async socket => {
                socket.reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
                for (const chunk of chunks) socket.dispatchEvent(new MessageEvent('message', {data: chunk}));
            };
            const plays = () => until(() => card.video.readyState >= 2 && !card.video.paused
                && isRed(centrePixel(card.video)), 5000);
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
            await feed(sockets[0]);
            t.ok('plays', await plays(), state());
            sockets[0].close();
            t.ok('held: paused, loading; the button offers pause (the reconnect plays it)', await until(() =>
                card.video.paused && badge(card) === 'Loading..' && playIcon(card) === 'mdi:pause', 1000), state());
            t.ok('left alone: upstream reconnects by itself', await until(() => sockets.length === 2
                && openSockets() === 1 && asked('mse') === 2, 4000), state());
            await feed(sockets[1]);
            t.ok('and plays', await plays(), state());

            // the user's pause during the hold: kept, the reconnect cancelled, the badge says so
            card.RECONNECT_TIMEOUT = 1500;
            sockets[1].close();
            t.ok('held again', await until(() => card.video.paused && badge(card) === 'Loading..'
                && !!card.reconnectTID, 1000), state());
            tool(card, 'play').click();
            t.ok('the button: the user\'s pause, the reconnect cancelled', card.userPaused && !card.reconnectTID
                && playIcon(card) === 'mdi:play' && badge(card) === 'Paused', state());
            await sleep(2000);
            t.ok('no reconnect while paused', sockets.length === 2 && openSockets() === 0, state());
            tool(card, 'play').click();
            t.ok('play: one new socket', await until(() => sockets.length === 3 && openSockets() === 1
                && asked('mse') === 3, 3000), state());
        },
    },

    'go2rtc MSE with ui: false: Home Assistant restarting after an early close: one play on the video asks at once': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'mse', muted: true, ui: false});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), statusText(card), card.video.paused, card.userPaused, !!card.reconnectTID,
                !!card._signRetryTID, sockets.length, openSockets(), signs()];
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            for (const chunk of chunks) sockets[0].dispatchEvent(new MessageEvent('message', {data: chunk}));
            t.ok('plays', await until(() => card.video.readyState >= 2 && !card.video.paused, 5000), state());
            // the restart closes go2rtc's socket; upstream's reconnect then cannot get its address signed
            stand.signFail = 1000;
            const before = signs();
            sockets[0].close();
            t.ok('held, waiting for Home Assistant', await until(() => card.video.paused && !!card._signRetryTID
                && statusText(card) === card.t('signRetry'), 3000), state());
            // a retry far off: only the play can ask now
            card.RECONNECT_TIMEOUT = 60000;
            // the third request settled (failed) and its retry is pending: a play while one is in flight finds the
            // connect under way (`_connecting`) and asks nothing at once
            t.ok('a third request failed, its retry pending', await until(() => signs() - before >= 3
                && stand.signInFlight === 0 && !card._connecting && !!card._signRetryTID, 10000), state());
            clearTimeout(card._signRetryTID);
            card._signRetryTID = setTimeout(() => {}, 60000);
            stand.signFail = 0;
            const asking = signs();
            HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
            t.ok('one play: signed and connected at once', await until(() => signs() === asking + 1
                && sockets.length === 2 && openSockets() === 1, 1500), state());
            t.ok('not paused by the user', !card.userPaused, state());
        },
    },

    'go2rtc MSE with ui: false: Home Assistant restarting after an early close: a play while a sign request is in flight that then fails: held again, one more play asks at once': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'mse', muted: true, ui: false});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), statusText(card), card.video.paused, card.userPaused, !!card.reconnectTID,
                !!card._signRetryTID, card._connecting, stand.signInFlight, sockets.length, openSockets(), signs()];
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            for (const chunk of chunks) sockets[0].dispatchEvent(new MessageEvent('message', {data: chunk}));
            t.ok('plays', await until(() => card.video.readyState >= 2 && !card.video.paused, 5000), state());
            // the next sign request stays in flight until the test lets it settle (the stand's settle in 20 ms)
            const hass = card.hass;
            const callWS = hass.callWS;
            const gated = [];
            hass.callWS = msg => {
                const reply = callWS(msg);
                if (msg.type !== 'auth/sign_path') return reply;
                // handled at once: a rejection left unhandled until the release would count as a page error
                const settled = reply.then(value => ({value}), error => ({error}));
                return new Promise((resolve, reject) => gated.push(() => settled.then(r =>
                    ('error' in r ? reject(r.error) : resolve(r.value)))));
            };
            stand.signFail = 1000;
            sockets[0].close();
            t.ok('held; upstream\'s reconnect asks to sign', await until(() => card.video.paused && gated.length === 1
                && card._connecting, 3000), state());
            // one play while that request is in flight: the connect is already under way
            HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
            await sleep(200);
            // two: the first connect's and the reconnect's one in flight
            t.ok('in flight: nothing asked twice', signs() === 2 && gated.length === 1, state());
            // the request fails (Home Assistant still restarting)
            card.RECONNECT_TIMEOUT = 60000;
            hass.callWS = callWS;
            gated[0]();
            t.ok('failed: held again, paused by the card, waiting for Home Assistant', await until(() =>
                card.video.paused && !!card._signRetryTID && statusText(card) === card.t('signRetry'), 1000)
                && !card.userPaused && badge(card) === 'Loading..', state());
            stand.signFail = 0;
            const asking = signs();
            const pressed = performance.now();
            HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
            t.ok('one more play: signed and connected at once', await until(() => signs() === asking + 1
                && sockets.length === 2 && openSockets() === 1, 1500)
                && stand.signTimes[stand.signTimes.length - 1] - pressed < 300, state());
            t.ok('not paused by the user', !card.userPaused, state());
        },
    },

    'go2rtc MSE with ui: false: Home Assistant restarting after an early close: a play that asks at once and fails: held again': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'mse', muted: true, ui: false});
            card.RECONNECT_TIMEOUT = 300;
            const state = () => [badge(card), statusText(card), card.video.paused, card.userPaused, !!card.reconnectTID,
                !!card._signRetryTID, card._connecting, stand.signInFlight, sockets.length, openSockets(), signs()];
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            for (const chunk of chunks) sockets[0].dispatchEvent(new MessageEvent('message', {data: chunk}));
            t.ok('plays', await until(() => card.video.readyState >= 2 && !card.video.paused, 5000), state());
            stand.signFail = 1000;
            sockets[0].close();
            // the first failure: the retry after it is far off
            await until(() => !!card._signRetryTID, 3000);
            card.RECONNECT_TIMEOUT = 60000;
            t.ok('held, waiting for Home Assistant', await until(() => card.video.paused && !!card._signRetryTID
                && !card._connecting && stand.signInFlight === 0 && statusText(card) === card.t('signRetry'), 3000),
                state());
            clearTimeout(card._signRetryTID);
            card._signRetryTID = setTimeout(() => {}, 60000);
            const asking = signs();
            HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
            t.ok('one play asks at once', await until(() => signs() === asking + 1, 1000), state());
            t.ok('it fails: held again, paused by the card, the text kept', await until(() => card.video.paused
                && !card._connecting && !!card._signRetryTID && statusText(card) === card.t('signRetry'), 1000)
                && !card.userPaused && badge(card) === 'Loading..', state());
            stand.signFail = 0;
            const pressed = performance.now();
            HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
            t.ok('the next play: signed and connected at once', await until(() => signs() === asking + 2
                && sockets.length === 2 && openSockets() === 1, 1500)
                && stand.signTimes[stand.signTimes.length - 1] - pressed < 300, state());
        },
    },

    'go2rtc webrtc,mse with ui: false: a socket go2rtc closes while WebRTC still connects: held; one play connects at once, left alone WebRTC plays': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'webrtc,mse', muted: true, ui: false});
            // upstream's reconnect comes well after the checks below
            card.RECONNECT_TIMEOUT = 8000;
            const state = c => [badge(c), c.video.paused, c.userPaused, !!c.reconnectTID, c.pc && c.pc.connectionState,
                c.pcState, !!c.video.srcObject, sockets.length, openSockets(), asked('mse'), asked('webrtc/offer')];
            const feed = async socket => {
                socket.reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
                for (const chunk of chunks) socket.dispatchEvent(new MessageEvent('message', {data: chunk}));
            };
            const mseRed = c => c.video.readyState >= 2 && !c.video.paused && c.video.src.startsWith('blob:')
                && !c.video.srcObject && isRed(centrePixel(c.video));
            // ICE still connecting as the socket goes: VideoRTCExt.onclose() keeps such a connection (it may play
            // without the socket). The stand's offer stays unanswered, so its state is faked
            const connecting = pc => Object.defineProperty(pc, 'connectionState', {configurable: true,
                value: 'connecting'});
            const activation = isActive => Object.defineProperty(navigator, 'userActivation',
                {configurable: true, value: {isActive}});
            try {
                t.ok('MSE and WebRTC asked for', await until(() => !!card.pc && openSockets() === 1
                    && asked('mse') === 1 && asked('webrtc/offer') === 1, 3000), state(card));
                await feed(sockets[0]);
                t.ok('MSE plays the data', await until(() => mseRed(card), 5000), state(card));
                const pc = card.pc;
                connecting(pc);
                // a recent gesture of the user's: the card's own pause must still not count as theirs
                activation(true);
                sockets[0].close();
                t.ok('held: paused by the card, loading; WebRTC kept, upstream\'s reconnect pending', await until(() =>
                    card.video.paused && badge(card) === 'Loading..' && !!card.reconnectTID && card.pc === pc, 1000),
                    state(card));
                await sleep(200);
                t.ok('that pause is not the user\'s', !card.userPaused && sockets.length === 1, state(card));
                // one press of play on the video's own controls
                HTMLMediaElement.prototype.play.call(card.video).catch(() => {});
                t.ok('one play: the connecting WebRTC dropped, a new socket at once', await until(() =>
                    sockets.length === 2 && openSockets() === 1 && asked('mse') === 2
                    && asked('webrtc/offer') === 2, 1500) && pc.signalingState === 'closed' && card.pc !== pc,
                    state(card));
                t.ok('upstream\'s pending reconnect dropped, not paused by the user', !card.reconnectTID
                    && !card.userPaused, state(card));
                activation(false);
                await feed(sockets[1]);
                t.ok('plays again', await until(() => mseRed(card) && badge(card) === 'MSE', 5000), state(card));
            } finally {
                delete navigator.userActivation;
            }
            card.DISCONNECT_TIMEOUT = 100;
            card.remove();
            await sleep(300);

            // left alone: the connection that was still connecting plays over the held MSE source
            const alone = make({url: 'cam', mode: 'webrtc,mse', muted: true, ui: false});
            alone.RECONNECT_TIMEOUT = 2500;
            t.ok('left alone: both asked for', await until(() => !!alone.pc && openSockets() === 1
                && asked('mse') === 3 && asked('webrtc/offer') === 3, 3000), state(alone));
            const socket = sockets.at(-1);
            await feed(socket);
            t.ok('left alone: MSE plays', await until(() => mseRed(alone), 5000), state(alone));
            const pc = alone.pc;
            connecting(pc);
            socket.close();
            t.ok('left alone: held, WebRTC kept', await until(() => alone.video.paused
                && badge(alone) === 'Loading..' && alone.pc === pc, 1000), state(alone));
            // go2rtc's answer and candidates had come before the socket went: handed to the connection directly
            delete pc.connectionState;
            const closePeer = await answerOffer({reply: msg => setTimeout(() => alone.onmessage['webrtc'](msg), 10)});
            try {
                t.ok('WebRTC plays over the held source, as the card\'s play', await until(() =>
                    alone.video.srcObject instanceof MediaStream && alone.video.readyState >= 2
                    && !alone.video.paused && isRed(centrePixel(alone.video)), 8000) && !alone.userPaused,
                    state(alone));
                t.ok('badge RTC', badge(alone) === 'RTC', state(alone));
                // upstream's reconnect finds the connection that plays and connects nothing
                await sleep(2800);
                t.ok('no new socket', sockets.length === 3 && alone.pc === pc && !alone.video.paused, state(alone));
            } finally {
                closePeer();
            }
        },
    },

    'go2rtc MSE: after a media error the play button tries again; a teardown raises no error': {
        run: async t => {
            const chunks = await redWebm();
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.RECONNECT_TIMEOUT = 8000;
            const state = () => [badge(card), statusText(card), playIcon(card), card.video.paused, sockets.length,
                openSockets(), asked('mse')];
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000), state());
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            for (const chunk of chunks) sockets[0].dispatchEvent(new MessageEvent('message', {data: chunk}));
            t.ok('MSE plays the data', await until(() => card.video.readyState >= 2 && !card.video.paused, 5000),
                state());
            // Reload stream takes the source away (upstream's ondisconnect(): the src attribute removed, then
            // srcObject = null), which runs the element's load with nothing to select: no media error. The load
            // clears `error` at once, and an empty src's error would come a task later (NETWORK_NO_SOURCE), so
            // the checks for it wait
            let errors = 0;
            const onerror = () => errors++;
            card.video.addEventListener('error', onerror);
            try {
                tool(card, 'reconnect').click();
                t.ok('reload: no source left', card.video.getAttribute('src') === null && !card.video.srcObject,
                    state());
                await sleep(20);
                t.ok('reload: nothing to load, no media error, the play button still offers pause (playIntended)',
                    card.video.networkState === HTMLMediaElement.NETWORK_EMPTY && !card.video.error && errors === 0
                    && sockets.length === 1 && playIcon(card) === 'mdi:pause',
                    [card.video.networkState, card.video.error && card.video.error.code, errors, ...state()]);
                t.ok('reload: a new socket', await until(() => sockets.length === 2 && openSockets() === 1
                    && asked('mse') === 2, 3000), state());
                await sleep(300);
                t.ok('reload: no error shown', badge(card) !== 'error' && !card.streamFailed && errors === 0,
                    [errors, ...state()]);
            } finally {
                card.video.removeEventListener('error', onerror);
            }
            sockets[1].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            for (const chunk of chunks) sockets[1].dispatchEvent(new MessageEvent('message', {data: chunk}));
            t.ok('plays again', await until(() => card.video.readyState >= 2 && !card.video.paused, 5000), state());
            // no gesture of the user's around the error: the browser's pause on it is not theirs either way
            Object.defineProperty(navigator, 'userActivation', {configurable: true, value: {isActive: false}});
            try {
                sockets[1].dispatchEvent(new MessageEvent('message', {data: new Uint8Array(4000).fill(7).buffer}));
                t.ok('media error: shown, icon play', await until(() => badge(card) === 'error'
                    && playIcon(card) === 'mdi:play', 3000), state());
                await sleep(200);
            } finally {
                delete navigator.userActivation;
            }
            tool(card, 'play').click();
            t.ok('one press: a new socket at once', await until(() => sockets.length === 3 && openSockets() === 1
                && asked('mse') === 3, 1500), state());
            t.ok('icon pause', playIcon(card) === 'mdi:pause' && !card.userPaused, state());
        },
    },

    'go2rtc webrtc,mse: a media error of MSE leaves a connecting WebRTC to play; an unanswered one ends': {
        run: async t => {
            const card = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            // upstream's reconnect after the media error comes well after the checks below
            card.RECONNECT_TIMEOUT = 15000;
            const state = c => [badge(c), statusText(c), c.pc && c.pc.connectionState, c.pcState, sockets.length,
                openSockets(), c.streamFailed, c.video.paused, !!c.video.srcObject];
            // bytes the browser cannot parse: a media error on the MSE source
            const garbage = socket => socket.dispatchEvent(new MessageEvent('message',
                {data: new Uint8Array(4000).fill(7).buffer}));
            // what the card left as the error's listeners ran (upstream's, the card's; this one is bound last)
            const atError = c => new Promise(resolve => c.video.addEventListener('error', () => resolve({
                ws: !!c.ws, pc: c.pc && c.pc.connectionState, failed: c.streamFailed}), {once: true}));
            t.ok('MSE and WebRTC asked for', await until(() => !!card.pc && asked('mse') === 1
                && asked('webrtc/offer') === 1, 3000), state(card));
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            const seen = atError(card);
            const pc = card.pc;
            pc.addEventListener('connectionstatechange', () => {
                // as ICE starts: well before WebRTC's first frame (onpcvideo)
                if (pc.connectionState === 'connecting') garbage(sockets[0]);
            });
            const closePeer = await answerOffer(sockets[0]);
            try {
                const at = await Promise.race([seen, sleep(3000)]);
                t.ok('the error came before WebRTC played; its connection kept, not final', !!at && at.ws
                    && ['connecting', 'connected'].includes(at.pc) && !at.failed, at);
                t.ok('WebRTC plays over the broken source', await until(() => card.video.srcObject
                    instanceof MediaStream && card.video.readyState >= 2 && isRed(centrePixel(card.video)), 8000),
                    state(card));
                t.ok('badge RTC, no error, icon pause', badge(card) === 'RTC' && !card.streamFailed
                    && playIcon(card) === 'mdi:pause', state(card));
            } finally {
                closePeer();
            }
            card.DISCONNECT_TIMEOUT = 100;
            card.remove();
            await sleep(300);

            // no answer yet: the connection's ICE has not started, and with the socket nothing more reaches it
            const unanswered = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            unanswered.RECONNECT_TIMEOUT = 15000;
            t.ok('unanswered: both asked for', await until(() => !!unanswered.pc && asked('mse') === 2
                && asked('webrtc/offer') === 2, 3000), state(unanswered));
            sockets.at(-1).reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            const seenUnanswered = atError(unanswered);
            garbage(sockets.at(-1));
            const atUnanswered = await Promise.race([seenUnanswered, sleep(3000)]);
            t.ok('unanswered: final, the connection dropped', !!atUnanswered && atUnanswered.failed
                && atUnanswered.pc === null, atUnanswered);
            t.ok('unanswered: the error shown, icon play, upstream\'s reconnect pending', await until(() =>
                badge(unanswered) === 'error' && playIcon(unanswered) === 'mdi:play' && !!unanswered.reconnectTID,
                3000) && statusText(unanswered).startsWith('Video error') && openSockets() === 0, state(unanswered));
        },
    },

    'go2rtc MSE: Reload stream while go2rtc\'s data is being appended raises no error on the page': {
        run: async t => {
            const chunks = await redWebm();
            const errors = [];
            const onError = ev => errors.push(ev.message);
            window.addEventListener('error', onError);
            try {
                const card = make({url: 'cam', mode: 'mse', muted: true});
                t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000),
                    asked('mse'));
                sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
                for (const chunk of chunks.slice(0, -1)) {
                    sockets[0].dispatchEvent(new MessageEvent('message', {data: chunk}));
                }
                t.ok('plays', await until(() => card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
                    && isRed(centrePixel(card.video)), 5000), card.video.readyState);
                // with nothing queued, the next data starts an append at once; the browser ends it ('abort',
                // 'updateend') only after Reload stream took the source away in the same task
                sockets[0].dispatchEvent(new MessageEvent('message', {data: chunks.at(-1)}));
                tool(card, 'reconnect').click();
                t.ok('the source went at once', !card.video.getAttribute('src'), card.video.getAttribute('src'));
                t.ok('a new socket asks for MSE', await until(() => openSockets() === 1 && asked('mse') === 2,
                    3000), asked('mse'));
                await sleep(200);
                t.ok('no error on the page', errors.length === 0, errors);
            } finally {
                window.removeEventListener('error', onError);
            }
        },
    },

    'go2rtc webrtc,mse: WebRTC taking the element while MSE data is being appended raises no error on the page': {
        run: async t => {
            const chunks = await redWebm();
            const errors = [];
            const onError = ev => errors.push(ev.message);
            window.addEventListener('error', onError);
            let closePeer = () => {};
            try {
                const card = make({url: 'cam', mode: 'webrtc,mse', muted: true});
                t.ok('MSE and WebRTC asked for', await until(() => !!card.pc && asked('mse') === 1
                    && asked('webrtc/offer') === 1, 3000), [asked('mse'), asked('webrtc/offer')]);
                sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
                for (const chunk of chunks.slice(0, -1)) {
                    sockets[0].dispatchEvent(new MessageEvent('message', {data: chunk}));
                }
                t.ok('MSE plays', await until(() => card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
                    && !!card.video.getAttribute('src'), 5000), card.video.readyState);
                // go2rtc's data goes on as WebRTC brings its first frame: an append is in flight as upstream's
                // onpcvideo() gives the element WebRTC's stream
                const takeOver = card.onpcvideo;
                card.onpcvideo = video2 => {
                    sockets[0].dispatchEvent(new MessageEvent('message', {data: chunks.at(-1)}));
                    takeOver.call(card, video2);
                };
                closePeer = await answerOffer(sockets[0]);
                t.ok('WebRTC plays', await until(() => card.video.srcObject instanceof MediaStream
                    && card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && badge(card) === 'RTC', 8000),
                    badge(card));
                await sleep(200);
                t.ok('no error on the page', errors.length === 0, errors);
            } finally {
                closePeer();
                window.removeEventListener('error', onError);
            }
        },
    },

    'go2rtc: a socket the browser refuses, or unable to connect: play tries again': {
        run: async t => {
            const Fake = window.WebSocket;
            window.WebSocket = class RefusedWebSocket extends Fake {
                constructor() {
                    throw new DOMException('The URL is invalid', 'SyntaxError');
                }
            };
            let card;
            try {
                card = make({url: 'cam', mode: 'mse', muted: true});
                t.ok('refused: error shown', await until(() => badge(card) === 'error', 3000), badge(card));
            } finally {
                window.WebSocket = Fake;
            }
            t.ok('refused: no socket, icon play', sockets.length === 0 && playIcon(card) === 'mdi:play',
                [sockets.length, playIcon(card)]);
            tool(card, 'play').click();
            t.ok('refused, play: a socket', await until(() => sockets.length === 1 && openSockets() === 1, 3000),
                sockets.length);

            // super.onconnect() refused after signing (as for a card detached meanwhile)
            Object.defineProperty(card, 'wsURL', {configurable: true, get: () => '', set: () => {}});
            tool(card, 'reconnect').click();
            t.ok('unable to connect', await until(() => statusText(card) === 'unable to connect', 3000),
                statusText(card));
            delete card.wsURL;
            t.ok('unable to connect: icon play', playIcon(card) === 'mdi:play', playIcon(card));
            tool(card, 'play').click();
            t.ok('unable to connect, play: a socket', await until(() => sockets.length === 2
                && openSockets() === 1, 3000), sockets.length);
        },
    },

    'go2rtc: play during upstream\'s pending reconnect after an error connects once': {
        run: async t => {
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.RECONNECT_TIMEOUT = 2500;
            const state = () => [badge(card), playIcon(card), sockets.length, openSockets()];
            t.ok('MSE asked for', await until(() => openSockets() === 1
                && wsLog.some(msg => msg.type === 'mse'), 3000));
            // Home Assistant's side (the WebRTC Camera integration cannot reach go2rtc) names no mode and closes the
            // socket
            sockets[0].reply({type: 'error', value: 'Cannot connect to host go2rtc.test:1984'});
            t.ok('error shown', await until(() => badge(card) === 'error', 3000), state());
            sockets[0].close();
            t.ok('upstream\'s reconnect pending', await until(() => !!card.reconnectTID, 1000), state());
            t.ok('icon play', playIcon(card) === 'mdi:play', state());
            tool(card, 'play').click();
            t.ok('play: one new socket', await until(() => sockets.length === 2 && openSockets() === 1, 3000),
                state());
            await sleep(3000);
            t.ok('the pending reconnect did not add one', sockets.length === 2 && openSockets() === 1, state());

            // left alone, upstream's reconnect clears the error itself (rate-limited from the last connect: the
            // error stays on show meanwhile)
            card.RECONNECT_TIMEOUT = 6000;
            sockets[1].reply({type: 'error', value: 'Cannot connect to host go2rtc.test:1984'});
            t.ok('error again', await until(() => badge(card) === 'error', 3000), state());
            sockets[1].close();
            t.ok('upstream reconnects by itself', await until(() => sockets.length === 3 && openSockets() === 1,
                5000), state());
            t.ok('loading again: icon pause', badge(card) !== 'error' && playIcon(card) === 'mdi:pause', state());
        },
    },

    // --- the signed path carries its query: WebRTC Camera 3.7.0 refuses a parameter added after signing

    'go2rtc: the stream\'s parameters are signed, nothing is appended after the signature': {
        run: async t => {
            const paths = () => stand.calls.filter(msg => msg.type === 'auth/sign_path').map(msg => msg.path);
            const tail = url => new URL(url).search.split('authSig=')[1];
            const card = make({url: 'cam one', server: 'http://go2rtc.test:1984/', mode: 'mse', muted: true});
            t.ok('socket open', await until(() => openSockets() === 1, 3000));
            t.ok('url and server signed', paths().includes(
                '/api/webrtc/ws?url=cam%20one&server=' + encodeURIComponent('http://go2rtc.test:1984/')), paths());
            t.ok('the socket\'s query ends with the signature', tail(sockets[0].url) === 'test', sockets[0].url);
            t.ok('no poster: one signature per connect', paths().length === 1, paths());

            card.setConfig({entity: 'camera.door', mode: 'mse', muted: true});
            t.ok('entity: new socket', await until(() => sockets.length === 2 && openSockets() === 1, 3000));
            t.ok('entity signed', paths().at(-1) === '/api/webrtc/ws?entity=camera.door', paths());
            t.ok('entity: the query ends with the signature', tail(sockets[1].url) === 'test', sockets[1].url);
        },
    },

    'go2rtc: a go2rtc poster is signed with its own parameter, apart from the stream': {
        run: async t => {
            const card = make({url: 'cam', poster: 'cam_hd', mode: 'mse', muted: true});
            t.ok('socket open', await until(() => openSockets() === 1, 3000));
            const paths = stand.calls.filter(msg => msg.type === 'auth/sign_path').map(msg => msg.path);
            t.ok('poster signed on its own', paths.includes('/api/webrtc/ws?poster=cam_hd'), paths);
            t.ok('stream signed without the poster', paths.includes('/api/webrtc/ws?url=cam'), paths);
            const poster = card.video.getAttribute('poster') || '';
            t.ok('poster: the signed path', poster.endsWith('/api/webrtc/ws?poster=cam_hd&authSig=test'), poster);
            t.ok('socket without the poster', !sockets[0].url.includes('poster'), sockets[0].url);
        },
    },

    'go2rtc: a poster that cannot be signed does not hold the stream back': {
        run: async t => {
            // the first request (the poster's, asked first) fails, the stream's goes through
            stand.signFail = 1;
            const card = make({url: 'cam', poster: 'cam_hd', mode: 'mse', muted: true});
            t.ok('socket open', await until(() => openSockets() === 1, 3000));
            t.ok('no poster', !card.video.getAttribute('poster'), card.video.getAttribute('poster'));
            t.ok('no retry for the stream', stand.calls.filter(msg => msg.type === 'auth/sign_path').length === 2);
        },
    },

    // --- go2rtc's mjpeg / mp4 frames in the poster across a switch: the old stream's last one goes

    'go2rtc mjpeg poster: a switch takes the old stream\'s frame out at once; Reload stream keeps it till the next': {
        run: async t => {
            // go2rtc's mjpeg frames: a JPEG's start and end markers around a number
            const jpeg = n => new Uint8Array([0xff, 0xd8, n, 0xff, 0xd9]).buffer;
            const poster = card => card.video.getAttribute('poster') || '';
            const frame = card => poster(card).startsWith('data:image/jpeg');
            const card = make({streams: [{url: 'cam_hd'}, {url: 'cam_sd'}, {url: 'cam_ld'}], mode: 'mjpeg',
                muted: true});
            const state = () => [poster(card).slice(0, 40), sockets.length, openSockets(), asked('mjpeg'),
                card.userPaused, card._pauseStopped];
            t.ok('HD: mjpeg asked for', await until(() => openSockets() === 1 && asked('mjpeg') === 1, 3000), state());
            sendData(card, jpeg(1));
            t.ok('HD: its frame in the poster', await until(() => frame(card), 1000), state());
            const hdFrame = poster(card);

            // the same stream again: its last frame is still a picture of it, kept till the next one comes
            tool(card, 'reconnect').click();
            t.ok('Reload stream: mjpeg asked for again', await until(() => sockets.length === 2
                && openSockets() === 1 && asked('mjpeg') === 2, 3000), state());
            t.ok('Reload stream: HD\'s last frame kept till its next', poster(card) === hdFrame, state());
            sendData(card, jpeg(2));
            t.ok('Reload stream: the next frame replaces it', await until(() => frame(card)
                && poster(card) !== hdFrame, 1000), state());

            // another stream: HD's frame is no picture of it, and none is configured
            switchTo(t, card, 1);
            t.ok('switch to SD: HD\'s frame gone at once', !poster(card), state());
            t.ok('SD: mjpeg asked for', await until(() => sockets.length === 3 && openSockets() === 1
                && asked('mjpeg') === 3, 3000), state());
            t.ok('SD: no frame before its first', !poster(card), state());
            sendData(card, jpeg(3));
            t.ok('SD: its frame in the poster', await until(() => frame(card), 1000), state());

            // the user's pause stops SD on its frame; a switch from there drops it all the same
            tool(card, 'play').click();
            t.ok('SD paused: stopped on its frame', await until(() => card._pauseStopped && openSockets() === 0,
                1000) && frame(card), state());
            switchTo(t, card, 2);
            t.ok('switch to LD from the pause: SD\'s frame gone at once', !poster(card), state());
            t.ok('LD: plays, mjpeg asked for', await until(() => sockets.length === 4 && openSockets() === 1
                && asked('mjpeg') === 4, 3000) && !card.userPaused, state());
            t.ok('LD: no frame before its first', !poster(card), state());
            sendData(card, jpeg(4));
            t.ok('LD: its frame in the poster', await until(() => frame(card), 1000), state());

            // the user's pause, spared for a talk on its way, then a hidden tab's teardown: LD's frame is kept as
            // the paused one (freezeFrame())
            card._micPending = true;
            tool(card, 'play').click();
            card.DISCONNECT_TIMEOUT = 300;
            setHidden(true);
            await sleep(600);
            card._micPending = false;
            t.ok('LD paused, hidden: torn down, its frame kept as the paused one', !!card._frozenPoster && frame(card)
                && card._pauseStopped && openSockets() === 0, state());
            setHidden(false);
            await sleep(300);

            // a new source for the stream shown (the card's editor): the same as a switch, also from that pause
            const config = url => ({streams: [{url: 'cam_hd'}, {url: 'cam_sd'}, {url}], mode: 'mjpeg', muted: true});
            card.setConfig(config('cam_xd'));
            t.ok('new source in setConfig: LD\'s frame gone at once', !poster(card) && !card._frozenPoster, state());
            t.ok('XD: mjpeg asked for', await until(() => sockets.length === 5 && openSockets() === 1
                && asked('mjpeg') === 5, 3000), state());
            t.ok('XD: no frame before its first', !poster(card), state());
            sendData(card, jpeg(5));
            t.ok('XD: its frame in the poster', await until(() => frame(card), 1000), state());

            // an edit that leaves the source alone: no reconnect, the frame stays
            const xdFrame = poster(card);
            card.setConfig({...config('cam_xd'), title: 'Door'});
            await sleep(300);
            t.ok('an edit of the title: XD\'s frame kept, the same socket', poster(card) === xdFrame
                && sockets.length === 5 && openSockets() === 1, state());

            // another `mode` of the same stream: a reconnect, and the same camera, its frame kept till the next
            card.setConfig({...config('cam_xd'), mode: 'mp4'});
            t.ok('XD in mp4: asked for on a new socket', await until(() => sockets.length === 6 && openSockets() === 1
                && asked('mp4') === 1, 3000), state());
            t.ok('XD in mp4: its mjpeg frame kept till the next', poster(card) === xdFrame, state());
        },
    },

    'go2rtc mjpeg poster: a switch or a new source in setConfig puts the configured poster back over the old frame': {
        run: async t => {
            const jpeg = n => new Uint8Array([0xff, 0xd8, n, 0xff, 0xd9]).buffer;
            const poster = card => card.video.getAttribute('poster') || '';
            const frame = card => poster(card).startsWith('data:image/jpeg');

            // a remote poster: the one the card shows again, at once
            const remote = '/images/camera-cat.jpg';
            const config = streams => ({streams, mode: 'mjpeg', poster: remote, muted: true});
            const card = make(config([{url: 'cam_hd'}, {url: 'cam_sd'}]));
            t.ok('remote: the poster at first', poster(card) === remote, poster(card));
            t.ok('remote: mjpeg asked for', await until(() => openSockets() === 1 && asked('mjpeg') === 1, 3000));
            sendData(card, jpeg(1));
            t.ok('remote: HD\'s frame in the poster', await until(() => frame(card), 1000));
            switchTo(t, card, 1);
            t.ok('remote: a switch puts the remote poster back at once', poster(card) === remote,
                poster(card).slice(0, 40));
            t.ok('remote: SD\'s mjpeg asked for', await until(() => sockets.length === 2 && openSockets() === 1
                && asked('mjpeg') === 2, 3000));
            t.ok('remote: still the remote poster before SD\'s first frame', poster(card) === remote,
                poster(card).slice(0, 40));
            sendData(card, jpeg(2));
            t.ok('remote: SD\'s frame in the poster', await until(() => frame(card), 1000));
            card.setConfig(config([{url: 'cam_ld'}]));
            t.ok('remote: a new source in setConfig puts it back at once', poster(card) === remote,
                poster(card).slice(0, 40));
            t.ok('remote: LD\'s mjpeg asked for', await until(() => sockets.length === 3 && openSockets() === 1
                && asked('mjpeg') === 3, 3000));
            t.ok('remote: still the remote poster before LD\'s first frame', poster(card) === remote,
                poster(card).slice(0, 40));
            card.DISCONNECT_TIMEOUT = 100;
            card.remove();
            await sleep(300);

            // a go2rtc poster: signed anew by the new stream's connect, the old frame gone till then
            const goConfig = streams => ({streams, mode: 'mjpeg', poster: 'cam_still', muted: true});
            const signed = make(goConfig([{url: 'cam_hd'}, {url: 'cam_sd'}]));
            const still = '/api/webrtc/ws?poster=cam_still&authSig=test';
            t.ok('go2rtc: mjpeg asked for', await until(() => openSockets() === 1 && asked('mjpeg') === 4, 3000));
            t.ok('go2rtc: the signed poster at first', poster(signed).endsWith(still), poster(signed));
            sendData(signed, jpeg(3));
            t.ok('go2rtc: HD\'s frame in the poster', await until(() => frame(signed), 1000));
            let signs = posterSigns().length;
            switchTo(t, signed, 1);
            t.ok('go2rtc: HD\'s frame gone at once', !frame(signed), poster(signed).slice(0, 40));
            t.ok('go2rtc: SD\'s connect signs the poster anew and shows it', await until(() => posterSigns().length
                === signs + 1 && poster(signed).endsWith(still), 3000), [posterSigns(), poster(signed).slice(0, 40)]);
            t.ok('go2rtc: SD\'s mjpeg asked for', await until(() => openSockets() === 1 && asked('mjpeg') === 5,
                3000));

            // a switch before SD's first frame: the poster holds no frame but the signed poster, which stays
            switchTo(t, signed, 0);
            t.ok('go2rtc: a switch before SD\'s first frame keeps the signed poster', poster(signed).endsWith(still),
                poster(signed).slice(0, 40));
            t.ok('go2rtc: HD\'s mjpeg asked for again', await until(() => openSockets() === 1
                && asked('mjpeg') === 6, 3000));

            // a new source in setConfig, the same go2rtc poster: the old frame goes at once, the new connect signs
            // the poster anew
            sendData(signed, jpeg(4));
            t.ok('go2rtc: HD\'s frame in the poster again', await until(() => frame(signed), 1000));
            signs = posterSigns().length;
            signed.setConfig(goConfig([{url: 'cam_xd'}, {url: 'cam_sd'}]));
            t.ok('go2rtc: a new source in setConfig takes HD\'s frame out at once', !frame(signed),
                poster(signed).slice(0, 40));
            t.ok('go2rtc: XD\'s connect signs the poster anew and shows it', await until(() => posterSigns().length
                === signs + 1 && poster(signed).endsWith(still), 3000), [posterSigns(), poster(signed).slice(0, 40)]);
            t.ok('go2rtc: XD\'s mjpeg asked for', await until(() => openSockets() === 1 && asked('mjpeg') === 7,
                3000));
        },
    },

    'go2rtc mp4 poster: a switch takes the old stream\'s frame out, also one it decodes after the switch': {
        run: async t => {
            const mp4 = await redMp4();
            if (!t.ok('the stand records MP4', !!mp4)) return;
            const poster = card => card.video.getAttribute('poster') || '';
            const frame = card => poster(card).startsWith('data:image/jpeg');
            const card = make({streams: [{url: 'cam_hd'}, {url: 'cam_sd'}], mode: 'mp4', muted: true});
            const state = () => [poster(card).slice(0, 40), sockets.length, openSockets(), asked('mp4')];
            t.ok('HD: mp4 asked for', await until(() => openSockets() === 1 && asked('mp4') === 1, 3000), state());
            sendData(card, mp4);
            t.ok('HD: its frame in the poster', await until(() => frame(card), 5000), state());

            // a chunk the helper video is still decoding as the user switches: its frame is HD's too
            sendData(card, mp4);
            switchTo(t, card, 1);
            t.ok('switch to SD: HD\'s frame gone at once', !poster(card), state());
            t.ok('SD: mp4 asked for', await until(() => sockets.length === 2 && openSockets() === 1
                && asked('mp4') === 2, 3000), state());
            await sleep(1000);
            t.ok('SD: no frame of HD\'s came back before its first', !poster(card), state());
            sendData(card, mp4);
            t.ok('SD: its frame in the poster', await until(() => frame(card), 5000), state());
        },
    },

    // --- Snapshot: the frame on screen, else a frame from the server (saveScreenshot)

    'snapshot: the frame on screen is saved as a JPEG file at its resolution, nothing asked from the server': {
        run: async t => {
            const card = make({url: 'cam', muted: true});
            t.ok('offer sent', await until(() => !!card.pc && openSockets() === 1
                && wsLog.some(msg => msg.type === 'webrtc/offer'), 3000));
            const closePeer = await answerOffer(sockets[0]);
            try {
                t.ok('plays the peer\'s frames', await until(() => !card.video.paused && isRed(centrePixel(card.video)),
                    8000));
                tool(card, 'screenshot').click();
                t.ok('saved', await until(() => downloads.length === 1, 3000), downloads);
                const file = await savedFile(downloads[0]);
                t.ok('the frame on screen as a JPEG file, at its resolution', file && file.jpeg
                    && file.type === 'image/jpeg' && file.size === '64x48' && isRed(file.pixel), file);
                t.ok('named by the moment', SNAPSHOT_NAME.test(file && file.name), file && file.name);
                t.ok('from a blob: address', downloads[0].href.startsWith('blob:'), downloads[0].href);
                t.ok('nothing asked from the server', posterSigns().length === 0 && posterFetches().length === 0,
                    [posterSigns(), posterFetches()]);
                t.ok('no notice', notices.length === 0, notices);
                t.ok('never busy', tool(card, 'screenshot').disabled === false
                    && !tool(card, 'screenshot').hasAttribute('aria-busy'));
            } finally {
                closePeer();
            }
        },
    },

    'snapshot: go2rtc mjpeg: the frame in the poster is saved as it came, also once paused': {
        run: async t => {
            // go2rtc's side: a frame every 100 ms on every open socket, as long as it stays open
            let n = 0;
            const feed = setInterval(() => {
                for (const ws of sockets) {
                    if (ws.readyState !== 1) continue;
                    const frame = new Uint8Array([0xff, 0xd8, n++ & 0xff, 0xff, 0xd9]).buffer;
                    ws.dispatchEvent(new MessageEvent('message', {data: frame}));
                }
            }, 100);
            try {
                const card = make({url: 'cam', mode: 'mjpeg', muted: true});
                t.ok('frames arrive', await until(() => card.video.poster.startsWith('data:image/jpeg'), 3000));
                tool(card, 'play').click();
                t.ok('paused', card.userPaused);
                const poster = card.video.poster;
                tool(card, 'screenshot').click();
                t.ok('saved', await until(() => downloads.length === 1, 3000), downloads);
                const blob = downloads[0].blob;
                check(t, 'the poster\'s bytes', blob && [...new Uint8Array(await blob.arrayBuffer())],
                    [...atob(poster.split(',')[1])].map(c => c.charCodeAt(0)));
                t.ok('as a JPEG file', blob && blob.type === 'image/jpeg' && SNAPSHOT_NAME.test(downloads[0].name),
                    [blob && blob.type, downloads[0].name]);
                t.ok('nothing asked from the server', posterSigns().length === 0, posterSigns());
            } finally {
                clearInterval(feed);
            }
        },
    },

    'snapshot: go2rtc mjpeg: a paused frame a hidden tab\'s teardown keeps (the pause spared a talk) is still saved': {
        run: async t => {
            // go2rtc's side, as above, while `feeding`
            let n = 0;
            let feeding = true;
            const feed = setInterval(() => {
                for (const ws of sockets) {
                    if (!feeding || ws.readyState !== 1) continue;
                    const frame = new Uint8Array([0xff, 0xd8, n++ & 0xff, 0xff, 0xd9]).buffer;
                    ws.dispatchEvent(new MessageEvent('message', {data: frame}));
                }
            }, 100);
            const bytes = dataUrl => [...atob(dataUrl.split(',')[1])].map(c => c.charCodeAt(0));
            try {
                const card = make({url: 'cam', mode: 'mjpeg', muted: true});
                const state = () => [card.userPaused, card._pauseStopped, card._posterMode, openSockets(),
                    card.video.poster.slice(0, 30)];
                t.ok('frames arrive', await until(() => card.video.poster.startsWith('data:image/jpeg'), 3000));
                // a talk on its way (the microphone asked for): stopForPause() spares the stream for it
                card._micPending = true;
                tool(card, 'play').click();
                t.ok('paused, the stream spared', card.userPaused && !card._pauseStopped && openSockets() === 1,
                    state());
                // the hidden tab's timer ends the stream the pause spared: it stays stopped on its last frame
                card.DISCONNECT_TIMEOUT = 300;
                setHidden(true);
                await sleep(600);
                card._micPending = false;
                t.ok('hidden: torn down, kept stopped, out of poster mode', card._pauseStopped && !card._posterMode
                    && openSockets() === 0, state());
                setHidden(false);
                await sleep(300);
                const poster = card.video.poster;
                t.ok('back: still stopped on the last frame', poster.startsWith('data:image/jpeg')
                    && openSockets() === 0, state());
                tool(card, 'screenshot').click();
                t.ok('saved', await until(() => downloads.length === 1, 3000), [downloads, notices]);
                const blob = downloads[0] && downloads[0].blob;
                check(t, 'the poster\'s bytes', blob && [...new Uint8Array(await blob.arrayBuffer())], bytes(poster));
                t.ok('nothing asked from the server, no notice', posterSigns().length === 0 && notices.length === 0,
                    [posterSigns(), notices]);

                // the user's play starts the stream again over that frame, as over any last frame of mjpeg
                feeding = false;
                const opened = sockets.length;
                tool(card, 'play').click();
                t.ok('play: connects again', await until(() => openSockets() === 1 && sockets.length === opened + 1,
                    3000), state());
                t.ok('the frame still shown till the next', card.video.poster === poster, state());
                feeding = true;
                t.ok('new frames arrive', await until(() => card.video.poster !== poster, 3000), state());
                const next = card.video.poster;
                tool(card, 'screenshot').click();
                t.ok('saved again', await until(() => downloads.length === 2, 3000), downloads);
                check(t, 'the new frame\'s bytes', downloads[1] && [...new Uint8Array(await downloads[1].blob
                    .arrayBuffer())], bytes(next));
            } finally {
                clearInterval(feed);
            }
        },
    },

    'snapshot: go2rtc before its first frame: a frame of the same stream from the server, signed with it, no notice': {
        run: async t => {
            const card = make({streams: [{url: ' cam_hd '}, {entity: 'camera.door'}], mode: 'mse', muted: true});
            t.ok('socket open', await until(() => openSockets() === 1, 3000));
            t.ok('no frame on screen', !card.video.videoWidth);
            t.ok('enabled', tool(card, 'screenshot').disabled === false);
            const fetches = watchPosterFetches();
            try {
                tool(card, 'screenshot').click();
                t.ok('saved', await until(() => downloads.length === 1, 5000), [downloads, notices]);
            } finally {
                fetches.restore();
            }
            t.ok('the frame from the server', isServerFrame(await savedFile(downloads[0])),
                await savedFile(downloads[0]));
            check(t, 'the stream (trimmed) signed as the poster', posterSigns(), ['/api/webrtc/ws?poster=cam_hd']);
            check(t, 'fetched with the signature last', posterFetches(), ['/api/webrtc/ws?poster=cam_hd&authSig=test']);
            // a cacheable answer would give a repeated press the same old frame
            t.ok('fetched past the browser\'s cache, abortable', fetches.list.length === 1
                && fetches.list[0].cache === 'no-store' && fetches.list[0].signal instanceof AbortSignal,
                fetches.list.map(request => [request.path, request.cache, String(request.signal)]));
            t.ok('no notice: the frame is of the stream on screen', notices.length === 0, notices);

            switchTo(t, card, 1);
            t.ok('entity: socket open', await until(() => sockets.length === 2 && openSockets() === 1, 3000));
            tool(card, 'screenshot').click();
            t.ok('entity: saved', await until(() => downloads.length === 2, 5000), [downloads, notices]);
            t.ok('entity: the frame from the server', isServerFrame(await savedFile(downloads[1])));
            t.ok('entity: signed as the poster', posterSigns().at(-1) === '/api/webrtc/ws?poster=camera.door',
                posterSigns());
            t.ok('entity: no notice', notices.length === 0, notices);
        },
    },

    'snapshot: an iframe or a foreign native hls on screen: a frame of the first go2rtc stream, a notice names it (en, ru)': {
        options: {lang: 'en'},
        run: async t => {
            const foreign = {hls: live('foreign', OTHER), hls_engine: 'native'};
            const card = make({streams: [{url: 'cam'}, {iframe: FRAME}, foreign], mode: 'mse', muted: true});
            t.ok('socket open', await until(() => openSockets() === 1, 3000));
            switchTo(t, card, 1);
            t.ok('iframe: frame shown', await until(() => frames(card) === 1));
            t.ok('iframe: snapshot enabled', tool(card, 'screenshot').disabled === false);
            t.ok('iframe: the other video tools dimmed', ['play', 'info'].every(a => tool(card, a).disabled === true));
            tool(card, 'screenshot').click();
            t.ok('iframe: saved', await until(() => downloads.length === 1, 5000), [downloads, notices]);
            t.ok('iframe: the frame from the server', isServerFrame(await savedFile(downloads[0])));
            check(t, 'iframe: of the first go2rtc stream', posterSigns(), ['/api/webrtc/ws?poster=cam']);
            check(t, 'iframe: the notice names it', notices, ['Snapshot from stream HD']);

            switchTo(t, card, 2);
            t.ok('foreign native: plays', await until(() => playsWith(card, 'native')), card.statusLog);
            t.ok('foreign native: snapshot enabled', tool(card, 'screenshot').disabled === false);
            notices.length = 0;
            tool(card, 'screenshot').click();
            t.ok('foreign native: saved', await until(() => downloads.length === 2, 5000), [downloads, notices]);
            t.ok('foreign native: the frame from the server', isServerFrame(await savedFile(downloads[1])));
            check(t, 'foreign native: the notice names it', notices, ['Snapshot from stream HD']);

            card.hass = makeHass('ru');
            notices.length = 0;
            tool(card, 'screenshot').click();
            t.ok('ru: saved', await until(() => downloads.length === 3, 5000), [downloads, notices]);
            check(t, 'ru: the notice', notices, ['Снимок с потока HD']);
        },
    },

    'snapshot: a canvas that turns out tainted: a frame from the server, else the notice that the browser will not': {
        options: {lang: 'en'},
        run: async t => {
            // what the browser throws for a canvas another origin's frame tainted where canScreenshot could not
            // foresee it (the browser's own HLS whose segments, or a redirect, lead to another origin)
            const toBlob = HTMLCanvasElement.prototype.toBlob;
            HTMLCanvasElement.prototype.toBlob = () => { throw new DOMException('tainted', 'SecurityError'); };
            try {
                const card = make({streams: [{hls: live(), hls_engine: 'hlsjs'}, {url: 'cam'}], muted: true});
                t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
                t.ok('enabled', tool(card, 'screenshot').disabled === false);
                tool(card, 'screenshot').click();
                t.ok('saved', await until(() => downloads.length === 1, 5000), [downloads, notices]);
                t.ok('the frame from the server', isServerFrame(await savedFile(downloads[0])),
                    await savedFile(downloads[0]));
                check(t, 'of the go2rtc stream', posterSigns(), ['/api/webrtc/ws?poster=cam']);
                check(t, 'the notice names it', notices, ['Snapshot from stream SD']);
                card.remove();

                notices.length = 0;
                const alone = make({hls: live(), hls_engine: 'hlsjs', muted: true});
                t.ok('no go2rtc stream: plays with hls.js', await until(() => playsWith(alone, 'hlsjs')),
                    alone.statusLog);
                tool(alone, 'screenshot').click();
                t.ok('no go2rtc stream: a notice', await until(() => notices.length > 0, 3000), notices);
                check(t, 'no go2rtc stream: the browser will not let it', notices,
                    ['Snapshot unavailable: the browser does not let the card save this stream\'s picture']);
                t.ok('no go2rtc stream: nothing saved, nothing asked', downloads.length === 1
                    && posterSigns().length === 1, [downloads, posterSigns()]);
            } finally {
                HTMLCanvasElement.prototype.toBlob = toBlob;
            }
        },
    },

    'snapshot: go2rtc MSE that knows its size but has no frame yet: a frame from the server, not a black file': {
        run: async t => {
            const chunks = await redWebm(500);
            const card = make({url: 'cam', mode: 'mse', muted: true});
            t.ok('MSE asked for', await until(() => openSockets() === 1 && asked('mse') === 1, 3000));
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            // go2rtc sends the init segment first and then waits for the camera's key frame: here the WebM up to its
            // first Cluster (1F 43 B6 75), with the size and no frame
            const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
            const cluster = bytes.findIndex((b, i) => b === 0x1F && bytes[i + 1] === 0x43 && bytes[i + 2] === 0xB6
                && bytes[i + 3] === 0x75);
            t.ok('the init segment found', cluster > 0, cluster);
            sockets[0].dispatchEvent(new MessageEvent('message', {data: bytes.slice(0, cluster).buffer}));
            const video = card.video;
            t.ok('the size known, no frame', await until(() => video.videoWidth === 64
                && video.readyState === HTMLMediaElement.HAVE_METADATA, 3000), [video.videoWidth, video.readyState]);
            tool(card, 'screenshot').click();
            t.ok('saved', await until(() => downloads.length === 1, 5000), [downloads, notices]);
            t.ok('the frame from the server, not a black one', isServerFrame(await savedFile(downloads[0])),
                await savedFile(downloads[0]));
            check(t, 'of the same stream', posterSigns(), ['/api/webrtc/ws?poster=cam']);
            t.ok('no notice', notices.length === 0, notices);
        },
    },

    'snapshot: a frame of an earlier connection or stream, or one under a final error, is not saved: the server\'s is': {
        run: async t => {
            // go2rtc's mjpeg frames: a JPEG's start and end markers around a number
            const jpeg = n => new Uint8Array([0xff, 0xd8, n, 0xff, 0xd9]).buffer;
            const bytes = async blob => blob ? [...new Uint8Array(await blob.arrayBuffer())] : null;
            const card = make({streams: [{url: 'cam_hd'}, {url: 'cam_sd'}, {url: 'cam_ld', mode: 'mse'}],
                mode: 'mjpeg', muted: true});
            t.ok('HD: mjpeg asked for', await until(() => openSockets() === 1 && asked('mjpeg') === 1, 3000));
            sendData(card, jpeg(1));
            t.ok('HD: its frame in the poster', await until(() => card.video.poster.startsWith('data:image/jpeg'),
                1000));
            const hdFrame = card.video.poster;

            // a reconnect of the same stream keeps its last frame in the poster till the next connection draws one
            tool(card, 'reconnect').click();
            t.ok('HD again: mjpeg asked for', await until(() => sockets.length === 2 && openSockets() === 1
                && asked('mjpeg') === 2, 3000), [sockets.length, asked('mjpeg')]);
            t.ok('HD again: the last connection\'s frame still in the poster', card.video.poster === hdFrame);
            tool(card, 'screenshot').click();
            t.ok('HD again before its first frame: saved', await until(() => downloads.length === 1, 5000),
                [downloads, notices]);
            t.ok('HD again before its first frame: the server\'s frame, not the last connection\'s',
                isServerFrame(await savedFile(downloads[0])), await savedFile(downloads[0]));
            t.ok('HD again before its first frame: of HD', posterSigns().at(-1) === '/api/webrtc/ws?poster=cam_hd',
                posterSigns());

            // a switch takes HD's frame out: SD's mjpeg has yet to draw its first
            switchTo(t, card, 1);
            t.ok('SD: mjpeg asked for', await until(() => sockets.length === 3 && openSockets() === 1
                && asked('mjpeg') === 3, 3000), [sockets.length, asked('mjpeg')]);
            t.ok('SD: HD\'s frame gone', !card.video.getAttribute('poster'));
            tool(card, 'screenshot').click();
            t.ok('SD before its first frame: saved', await until(() => downloads.length === 2, 5000),
                [downloads, notices]);
            t.ok('SD before its first frame: the server\'s frame', isServerFrame(await savedFile(downloads[1])),
                await savedFile(downloads[1]));
            t.ok('SD before its first frame: of SD', posterSigns().at(-1) === '/api/webrtc/ws?poster=cam_sd',
                posterSigns());

            sendData(card, jpeg(2));
            t.ok('SD: its frame in the poster', await until(() => card.video.poster.startsWith('data:image/jpeg'),
                1000));
            tool(card, 'screenshot').click();
            t.ok('SD\'s frame: saved', await until(() => downloads.length === 3, 3000), downloads);
            check(t, 'SD\'s frame: as it came', await bytes(downloads[2].blob), [...new Uint8Array(jpeg(2))]);
            t.ok('SD\'s frame: nothing asked from the server', posterSigns().length === 2, posterSigns());

            sockets[2].reply({type: 'error', value: 'mjpeg: codecs not matched'});
            t.ok('SD: a final error', await until(() => card.streamFailed, 1000));
            t.ok('SD: its last frame still in the poster', card.video.poster.startsWith('data:image/jpeg'));
            tool(card, 'screenshot').click();
            t.ok('final error: saved', await until(() => downloads.length === 4, 5000), [downloads, notices]);
            t.ok('final error: the server\'s frame', isServerFrame(await savedFile(downloads[3])),
                await savedFile(downloads[3]));
            t.ok('final error: of SD', posterSigns().at(-1) === '/api/webrtc/ws?poster=cam_sd', posterSigns());

            // a stream that never draws into the poster: the switch takes SD's last frame out all the same
            switchTo(t, card, 2);
            t.ok('LD: MSE asked for', await until(() => sockets.length === 4 && openSockets() === 1
                && asked('mse') === 1, 3000), [sockets.length, asked('mse')]);
            t.ok('LD: SD\'s frame gone', !card.video.getAttribute('poster'));
            tool(card, 'screenshot').click();
            t.ok('LD: saved', await until(() => downloads.length === 5, 5000), [downloads, notices]);
            t.ok('LD: the server\'s frame', isServerFrame(await savedFile(downloads[4])), await savedFile(downloads[4]));
            t.ok('LD: of LD', posterSigns().at(-1) === '/api/webrtc/ws?poster=cam_ld', posterSigns());
            t.ok('no notice: every frame of the stream on screen', notices.length === 0, notices);
        },
    },

    'snapshot: refused (403), empty, not a JPEG, a server error, no signature, too slow: a notice says which, nothing saved': {
        options: {lang: 'en'},
        run: async t => {
            const noFrame = 'Snapshot unavailable: no frame to save yet';
            const timeout = 'Snapshot unavailable: the server sent no frame within 30 s';
            const shortTimeout = card => { card.SNAPSHOT_TIMEOUT = 1000; };
            const cases = [
                ['deny_cam', 'Snapshot unavailable: your user may not get a frame of this stream from the server'],
                ['empty_cam', noFrame],
                ['text_cam', noFrame],
                // labelled image/jpeg, yet its bytes are not a JPEG's (no FF D8): only the bytes count
                ['bad_cam', noFrame],
                ['fail_cam', noFrame],
                ['cam', noFrame, () => { stand.signFail = 1; }],
                // no answer at all within the timeout
                ['slow_cam', timeout, shortTimeout],
                // the answer's headers come, its body stalls halfway: the timeout ends the body's wait too
                ['trickle_cam', timeout, shortTimeout],
                // Home Assistant's connection down: the signature never comes, and its wait is part of the timeout
                ['unsigned_cam', timeout, card => {
                    shortTimeout(card);
                    stand.signHang = 1;
                }],
            ];
            const fetches = watchPosterFetches();
            try {
                for (const [name, expected, setup] of cases) {
                    const card = make({url: name, mode: 'mse', muted: true});
                    // the stream signed and connected: the next signature asked is the snapshot's
                    t.ok(`${name}: socket open`, await until(() => card.ws && card.ws.readyState === WebSocket.OPEN,
                        3000));
                    if (setup) setup(card);
                    notices.length = 0;
                    const started = performance.now();
                    tool(card, 'screenshot').click();
                    t.ok(`${name}: a notice`, await until(() => notices.length > 0, 5000), notices);
                    const waited = performance.now() - started;
                    check(t, `${name}: says why`, notices, [expected]);
                    t.ok(`${name}: nothing saved`, downloads.length === 0, downloads);
                    t.ok(`${name}: no longer busy`, tool(card, 'screenshot').disabled === false
                        && !tool(card, 'screenshot').hasAttribute('aria-busy'));
                    const requests = fetches.list.filter(request => request.path.includes(`poster=${name}&`));
                    if (expected === timeout) {
                        t.ok(`${name}: given up after SNAPSHOT_TIMEOUT`, waited >= 950 && waited < 2500,
                            Math.round(waited));
                    }
                    if (name === 'slow_cam' || name === 'trickle_cam') {
                        t.ok(`${name}: the request aborted`, requests.length === 1 && requests[0].signal
                            && requests[0].signal.aborted, requests.map(request => String(request.signal)));
                        t.ok(`${name}: ${name === 'slow_cam' ? 'before' : 'after'} the answer's headers came`,
                            requests.length === 1 && requests[0].answered === (name === 'trickle_cam'),
                            requests.map(request => request.answered));
                        // the stand answers (or ends the body) after SNAPSHOT_SLOW_SECONDS (3 s, run.py): that frame
                        // comes too late
                        await sleep(Math.max(0, started + 4000 - performance.now()));
                        t.ok(`${name}: nothing saved later either`, downloads.length === 0 && notices.length === 1,
                            [downloads, notices]);
                    }
                    if (name === 'unsigned_cam') {
                        t.ok(`${name}: nothing fetched`, requests.length === 0, fetches.list.map(r => r.path));
                    }
                    card.remove();
                }
            } finally {
                fetches.restore();
            }
        },
    },

    'snapshot: busy while the server answers: a second press does nothing; a switch or a removal meanwhile still saves': {
        run: async t => {
            const card = make({streams: [{url: 'slow_cam'}, {url: 'cam2'}], mode: 'mse', muted: true});
            t.ok('socket open', await until(() => openSockets() === 1, 3000));
            const button = () => tool(card, 'screenshot');
            const width = button().getBoundingClientRect().width;
            t.ok('idle: not busy', !button().hasAttribute('aria-busy'));
            const focus = () => card.shadowRoot.activeElement;
            button().focus();
            tool(card, 'screenshot').click();
            t.ok('busy: disabled, aria-busy', await until(() => button().disabled === true, 1000)
                && button().getAttribute('aria-busy') === 'true',
                [button().disabled, button().getAttribute('aria-busy')]);
            t.ok('busy: the bar keeps its layout', !button().hidden
                && button().getBoundingClientRect().width === width);
            // a neighbour with the focus would take a second press of Enter
            t.ok('busy: the focus not handed to another tool', !focus() || focus() === button(),
                focus() && focus().dataset.action);
            button().click();
            clickIcon(card, 'screenshot');
            await card.saveScreenshot();
            await sleep(300);
            t.ok('a second press asks nothing', posterSigns().length === 1, posterSigns());

            switchTo(t, card, 1);
            t.ok('switched: the next stream connects', await until(() => sockets.length === 2 && openSockets() === 1,
                3000), sockets.length);
            t.ok('switched: still busy', button().disabled === true && button().getAttribute('aria-busy') === 'true');
            t.ok('saved after the switch', await until(() => downloads.length === 1, 6000), [downloads, notices]);
            t.ok('the frame from the server', isServerFrame(await savedFile(downloads[0])));
            t.ok('busy over: enabled, not busy', button().disabled === false && !button().hasAttribute('aria-busy'));
            t.ok('busy over: the focus back on Snapshot', focus() === button(), focus() && focus().dataset.action);
            t.ok('no notice: the frame is of the stream shown at the press', notices.length === 0, notices);
            t.ok('the next stream untouched', openSockets() === 1 && sockets.at(-1).url.includes('url=cam2'),
                sockets.map(s => s.url));

            const removed = make({url: 'slow_cam2', mode: 'mse', muted: true});
            t.ok('removed: socket open', await until(() => openSockets() === 2, 3000));
            tool(removed, 'screenshot').click();
            t.ok('removed: busy', await until(() => tool(removed, 'screenshot').disabled === true, 1000));
            removed.remove();
            t.ok('removed: still saved', await until(() => downloads.length === 2, 6000), [downloads, notices]);
            t.ok('removed: the frame from the server', isServerFrame(await savedFile(downloads[1])));
            t.ok('removed: busy over', tool(removed, 'screenshot').disabled === false
                && !tool(removed, 'screenshot').hasAttribute('aria-busy'));
        },
    },

    'snapshot: pressed in the "more" menu of a narrow card: "more" pulses while the server answers': {
        run: async t => {
            document.getElementById('stage').style.width = '120px';
            const card = make({url: 'slow_cam', mode: 'mse', muted: true});
            t.ok('socket open', await until(() => openSockets() === 1, 3000));
            const more = () => q(card, '.tools .more');
            const menu = () => q(card, '.more-menu');
            const animation = () => getComputedStyle(more().querySelector('ha-icon')).animationName;
            t.ok('Snapshot behind "more"', await until(() => !more().hidden
                && menu().contains(tool(card, 'screenshot')), 2000), more().hidden);
            t.ok('idle: "more" does not pulse', animation() === 'none', animation());
            more().click();
            t.ok('the menu open', menu().classList.contains('open'));
            tool(card, 'screenshot').click();
            t.ok('the press closed the menu', !menu().classList.contains('open'));
            t.ok('busy', await until(() => tool(card, 'screenshot').getAttribute('aria-busy') === 'true', 1000));
            t.ok('busy: "more" pulses', await until(() => animation() === 'aic-blink', 1000), animation());
            t.ok('saved', await until(() => downloads.length === 1, 6000), [downloads, notices]);
            t.ok('busy over: "more" does not pulse', await until(() => animation() === 'none', 1000), animation());
        },
    },

    'snapshot: with `server` nothing is asked from the server: dimmed on an iframe, no frame yet says so': {
        options: {lang: 'en'},
        run: async t => {
            const card = make({streams: [{iframe: FRAME}, {url: 'cam'}], server: 'http://go2rtc.test:1984',
                mode: 'mse', muted: true});
            t.ok('iframe: frame shown', await until(() => frames(card) === 1));
            t.ok('iframe: snapshot dimmed', tool(card, 'screenshot').disabled === true);
            clickIcon(card, 'screenshot');
            await sleep(300);
            t.ok('iframe: the click ignored', downloads.length === 0 && notices.length === 0, [downloads, notices]);
            switchTo(t, card, 1);
            t.ok('go2rtc: socket open', await until(() => openSockets() === 1, 3000));
            t.ok('go2rtc: enabled, for the frame it will show', tool(card, 'screenshot').disabled === false);
            tool(card, 'screenshot').click();
            t.ok('go2rtc: a notice', await until(() => notices.length > 0, 3000), notices);
            check(t, 'go2rtc: no frame yet', notices, ['Snapshot unavailable: no frame to save yet']);
            t.ok('nothing asked from the server', posterSigns().length === 0 && posterFetches().length === 0,
                [posterSigns(), posterFetches()]);
            t.ok('nothing saved', downloads.length === 0, downloads);
        },
    },

    'snapshot: a card with only iframe and hls streams: dimmed on the iframe as before, the hls frame saved': {
        run: async t => {
            const card = make({streams: [{iframe: FRAME}, {hls: live(), hls_engine: 'hlsjs'}], muted: true});
            t.ok('iframe: frame shown', await until(() => frames(card) === 1));
            t.ok('iframe: snapshot dimmed', tool(card, 'screenshot').disabled === true);
            clickIcon(card, 'screenshot');
            await sleep(300);
            t.ok('iframe: the click ignored', downloads.length === 0 && notices.length === 0, [downloads, notices]);
            switchTo(t, card, 1);
            t.ok('hls: plays with hls.js', await until(() => playsWith(card, 'hlsjs')), card.statusLog);
            t.ok('hls: enabled', tool(card, 'screenshot').disabled === false);
            tool(card, 'screenshot').click();
            t.ok('hls: saved', await until(() => downloads.length === 1, 3000), downloads);
            const file = await savedFile(downloads[0]);
            t.ok('hls: the frame on screen', file && file.jpeg && file.size === '320x180', file);
            t.ok('nothing asked from the server', posterSigns().length === 0, posterSigns());
            t.ok('no notice', notices.length === 0, notices);
        },
    },

    'snapshot: the saved file\'s blob: address is revoked only later, not before 10 s': {
        run: async t => {
            const card = make({url: 'cam', mode: 'mse', muted: true});
            t.ok('socket open', await until(() => openSockets() === 1, 3000));
            // the timers set as the file is saved: one of them revokes its address
            const timers = [];
            const setTimer = window.setTimeout;
            window.setTimeout = (fn, ms, ...args) => {
                timers.push({fn, ms, at: performance.now()});
                return setTimer(fn, ms, ...args);
            };
            try {
                tool(card, 'screenshot').click();
                t.ok('saved', await until(() => downloads.length === 1, 5000), [downloads, notices]);
            } finally {
                window.setTimeout = setTimer;
            }
            const {href, at, blob} = downloads[0];
            const scheduled = timers.filter(timer => Math.abs(timer.at - at) < 5 && timer.ms >= 10000);
            check(t, 'a timer of 60 s set at the click', scheduled.map(timer => timer.ms), [60000]);
            await sleep(Math.max(0, at + 10500 - performance.now()));
            t.ok('not revoked within 10 s', !revoked.some(entry => entry.url === href), revoked);
            const fetched = await fetch(href).then(response => response.blob()).catch(e => String(e));
            t.ok('still readable after 10 s', fetched instanceof Blob && fetched.size === blob.size,
                fetched instanceof Blob ? fetched.size : fetched);
            // the minute not waited out: that timer's own callback, run now, is what lets the address go
            if (scheduled.length === 1) scheduled[0].fn();
            t.ok('that timer revokes it', revoked.some(entry => entry.url === href), revoked);
            const gone = await fetch(href).then(() => 'still readable').catch(() => 'gone');
            t.ok('unreadable once revoked', gone === 'gone', gone);
        },
    },

    // --- auth/sign_path retried while Home Assistant cannot sign (scheduleSignRetry)

    'go2rtc: Home Assistant restarting: sign_path is asked again with backoff, then the stream comes back': {
        options: {lang: 'en'},
        run: async t => {
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            t.ok('socket open', await until(() => openSockets() === 1, 3000));
            const before = signs();
            const timesBefore = stand.signTimes.length;
            stand.signFail = 3;
            // Home Assistant's restart closes go2rtc's WebSocket (it runs through Home Assistant); upstream's
            // reconnect then asks for a signed address while no request gets through
            sockets[0].close();
            t.ok('waiting text', await until(() => statusText(card) === 'Home Assistant is unavailable, retrying',
                3000), [badge(card), statusText(card)]);
            t.ok('still loading, no error', badge(card) === 'Loading..', badge(card));
            card.hass = makeHass('ru');
            t.ok('text follows the language', statusText(card) === 'Home Assistant недоступен, повторная попытка',
                statusText(card));
            t.ok('reconnected by itself', await until(() => sockets.length === 2 && openSockets() === 1, 5000),
                sockets.length);
            t.ok('three failures and one success, no more', signs() - before === 4, signs() - before);
            t.ok('never two at once', stand.signMaxInFlight === 1, stand.signMaxInFlight);
            const times = stand.signTimes.slice(timesBefore);
            const gaps = times.slice(1).map((time, i) => Math.round(time - times[i]));
            t.ok('backed off between attempts', gaps.length === 3 && gaps.every(gap => gap >= 250), gaps);
            t.ok('waiting text gone', statusText(card) === '' && badge(card) === 'Загрузка...',
                [badge(card), statusText(card)]);
        },
    },

    'go2rtc: sign_path retries stop out of view and on removal, and resume on return': {
        run: async t => {
            stand.signFail = 1000;
            stand.signError = {code: 'unknown_command', message: 'Unknown command.'};
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            card.DISCONNECT_TIMEOUT = 300;
            t.ok('asked again', await until(() => signs() >= 3, 5000), signs());
            t.ok('Home Assistant\'s reason shown',
                statusText(card) === 'Home Assistant is unavailable, retrying: Unknown command.', statusText(card));
            setHidden(true);
            await sleep(800);
            let n = signs();
            await sleep(1000);
            t.ok('hidden: no more requests', signs() === n, signs() - n);
            t.ok('hidden: the retry stopped and reset', !card._signRetryTID && card._signFailures === 0,
                [card._signRetryTID, card._signFailures]);
            stand.signFail = 0;
            setHidden(false);
            t.ok('return: asks at once and connects', await until(() => openSockets() === 1, 2000), signs() - n);

            stand.signFail = 1000;
            n = signs();
            card.reconnect();
            t.ok('failing again', await until(() => signs() >= n + 2, 5000), signs() - n);
            card.remove();
            await sleep(800);
            n = signs();
            await sleep(1000);
            t.ok('removed: no more requests', signs() === n, signs() - n);
            t.ok('removed: the retry stopped', !card._signRetryTID && card._signFailures === 0,
                [card._signRetryTID, card._signFailures]);
        },
    },

    'go2rtc: a stream switch, a new config or Reload stream cancels the sign retry': {
        run: async t => {
            stand.signFail = 1000;
            const card = make({streams: [{url: 'cam'}, {hls: live(), hls_engine: 'hlsjs'}], mode: 'mse', muted: true});
            card.RECONNECT_TIMEOUT = 300;
            t.ok('asked again', await until(() => signs() >= 2, 5000), signs());
            switchTo(t, card, 1);
            t.ok('switch: the retry cancelled', !card._signRetryTID && card._signFailures === 0,
                [card._signRetryTID, card._signFailures]);
            let n = signs();
            await sleep(1000);
            t.ok('switch: no more requests', signs() === n, signs() - n);
            t.ok('switch: the other stream plays', await until(() => playsWith(card, 'hlsjs')), card.statusLog);

            stand.signFail = 0;
            switchTo(t, card, 0);
            t.ok('back to go2rtc: connects', await until(() => openSockets() === 1, 3000), signs());

            stand.signFail = 1000;
            card.reconnect();
            t.ok('failing again', await until(() => statusText(card).startsWith('Home Assistant is unavailable'),
                3000), statusText(card));
            tool(card, 'reconnect').click();
            t.ok('Reload stream: the backoff starts over', !card._signRetryTID && card._signFailures === 0,
                [card._signRetryTID, card._signFailures]);
            t.ok('Reload stream: asks again', await until(() => card._signFailures === 1, 3000), card._signFailures);
            card.setConfig({url: 'cam2', mode: 'mse', muted: true});
            t.ok('new config: the retry cancelled', !card._signRetryTID && card._signFailures === 0,
                [card._signRetryTID, card._signFailures]);
            stand.signFail = 0;
            t.ok('new config: connects to the new source', await until(() => openSockets() === 1
                && sockets[sockets.length - 1].url.includes('url=cam2'), 3000), sockets.map(s => s.url));
        },
    },

    'go2rtc: sign_path backoff: 1 s first, then doubling, capped at RECONNECT_TIMEOUT': {
        run: async t => {
            stand.signFail = 4;
            const card = make({url: 'cam', mode: 'mse', muted: true});
            // below the fourth step (8 s), so the cap shows within the test
            card.RECONNECT_TIMEOUT = 2500;
            t.ok('connects after four failures', await until(() => openSockets() === 1, 15000), signs());
            const times = stand.signTimes;
            // each gap is the delay plus the stand's 20 ms answer and timer slack
            const gaps = times.slice(1).map((time, i) => Math.round(time - times[i]));
            const expected = [1000, 2000, 2500, 2500];
            t.ok('delays 1 s, 2 s, then RECONNECT_TIMEOUT', gaps.length === expected.length
                && gaps.every((gap, i) => gap >= expected[i] && gap < expected[i] + 400), gaps);
        },
    },

    'go2rtc: Home Assistant\'s connection back: sign_path is asked at once, not at the next backoff step': {
        run: async t => {
            stand.signFail = 1000;
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.DISCONNECT_TIMEOUT = 300;
            const conn = card.hass.connection;
            const watching = () => conn.listeners.filter(l => l.callback === card.onSignReady).length;
            // three failures: the next step is 4 s away
            t.ok('failing', await until(() => signs() === 3 && !!card._signRetryTID, 6000), signs());
            t.ok('waits for the connection', watching() === 1, watching());

            stand.signFail = 0;
            let n = signs();
            const firedAt = performance.now();
            // twice, as two listeners of one 'ready' might: one request
            conn.fire('ready');
            conn.fire('ready');
            t.ok('connects', await until(() => openSockets() === 1, 1000), signs() - n);
            t.ok('asked at once, once', signs() === n + 1 && stand.signTimes[n] - firedAt < 100,
                [signs() - n, stand.signTimes[n] - firedAt]);
            t.ok('never two at once', stand.signMaxInFlight === 1, stand.signMaxInFlight);
            t.ok('signed: no longer waits for the connection', watching() === 0, watching());
            conn.fire('ready');
            await sleep(300);
            t.ok('a later ready asks nothing', signs() === n + 1, signs() - n);

            // out of view the retry keeps waiting, and the disconnect timer ends it
            stand.signFail = 1000;
            card.reconnect();
            t.ok('failing again', await until(() => !!card._signRetryTID && watching() === 1, 3000), signs() - n);
            setHidden(true);
            n = signs();
            conn.fire('ready');
            await sleep(100);
            t.ok('hidden: ready asks nothing', signs() === n, signs() - n);
            await sleep(500);
            t.ok('stopped: no longer waits for the connection', !card._signRetryTID && watching() === 0,
                [card._signRetryTID, watching()]);
            stand.signFail = 0;
            setHidden(false);
            t.ok('return: connects', await until(() => openSockets() === 1, 2000), signs() - n);
        },
    },

    'go2rtc MSE: a stream whose data never comes ends after MEDIA_START_TIMEOUT; play asks again': {
        run: async t => {
            const chunks = await redWebm();
            // the WebM header up to its first Cluster: go2rtc's init segment, with no frame after it
            const first = new Uint8Array(chunks[0]);
            let at = 0;
            for (; at < first.length - 3; at++) {
                if (first[at] === 0x1F && first[at + 1] === 0x43 && first[at + 2] === 0xB6
                    && first[at + 3] === 0x75) break;
            }
            const init = first.slice(0, at).buffer;
            const state = c => [badge(c), statusText(c), playIcon(c), c.streamFailed, c.video.readyState,
                c.video.paused, sockets.length, openSockets(), asked('mse'), asked('mjpeg'), !!c.reconnectTID,
                (c._pendingModes || []).join()];

            // frames: the timeout leaves a stream that plays alone
            const playing = make({url: 'cam', mode: 'mse', muted: true});
            playing.MEDIA_START_TIMEOUT = 1500;
            await until(() => openSockets() === 1 && asked('mse') === 1, 3000);
            sockets.at(-1).reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            for (const chunk of chunks) sockets.at(-1).dispatchEvent(new MessageEvent('message', {data: chunk}));
            await sleep(2000);
            t.ok('frames: past the timeout it still plays', badge(playing) === 'MSE' && !playing.streamFailed
                && playing.video.readyState >= 2 && openSockets() === 1, state(playing));
            playing.DISCONNECT_TIMEOUT = 100;
            playing.remove();
            await sleep(300);

            // go2rtc answers, sends its init segment, and no frame follows (a source with no key frame)
            for (const [label, data] of [['answer only', null], ['init only', init]]) {
                const card = make({url: 'cam', mode: 'mse', muted: true});
                card.MEDIA_START_TIMEOUT = 1500;
                card.RECONNECT_TIMEOUT = 8000;
                const n = sockets.length;
                await until(() => sockets.length === n + 1 && openSockets() === 1, 3000);
                await until(() => asked('mse') === n + 1, 3000);
                sockets.at(-1).reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
                if (data) sockets.at(-1).dispatchEvent(new MessageEvent('message', {data: data.slice(0)}));
                await sleep(700);
                t.ok(`${label}: before the timeout it waits`, !card.streamFailed && badge(card) !== 'error'
                    && openSockets() === 1, state(card));
                t.ok(`${label}: after it final, says nothing came, icon play`, await until(() => card.streamFailed
                    && badge(card) === 'error' && playIcon(card) === 'mdi:play', 4000), state(card));
                t.ok(`${label}: its text`, statusText(card) === card.t('mseNoMedia'), statusText(card));
                t.ok(`${label}: the socket closed, no retry by itself, the element paused with its source`,
                    openSockets() === 0 && !card.reconnectTID && card.video.paused
                    && !!card.video.getAttribute('src'), state(card));
                await sleep(300);
                t.ok(`${label}: the card's pause is not the user's`, !card.userPaused, state(card));
                tool(card, 'play').click();
                t.ok(`${label}: play asks again`, await until(() => sockets.length === n + 2 && openSockets() === 1
                    && asked('mse') === n + 2, 3000), state(card));
                card.DISCONNECT_TIMEOUT = 100;
                card.remove();
                await sleep(300);
            }
        },
    },

    'go2rtc MSE with no frame: mjpeg where `mode` has it, WebRTC still trying goes on, the user\'s pause and a hidden tab': {
        run: async t => {
            const chunks = await redWebm();
            const state = c => [badge(c), statusText(c), playIcon(c), c.streamFailed, c.video.readyState,
                sockets.length, openSockets(), asked('mse'), asked('mjpeg'), !!c.pc, (c._pendingModes || []).join()];
            const mseAnswer = async () => {
                sockets.at(-1).reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
            };

            // mse,mjpeg: upstream's fallback on the same socket, as on go2rtc's 'mse' error
            const both = make({url: 'cam', mode: 'mse,mjpeg', muted: true});
            both.MEDIA_START_TIMEOUT = 1500;
            await until(() => openSockets() === 1 && asked('mse') === 1, 3000);
            await mseAnswer();
            t.ok('mse,mjpeg: mjpeg asked for on the same socket, not final', await until(() => asked('mjpeg') === 1,
                4000) && openSockets() === 1 && !both.streamFailed && badge(both) !== 'error', state(both));
            // a late fragment of MSE's (go2rtc's MSE consumer lives on with the socket) is no JPEG
            const before = both.video.getAttribute('poster');
            sendData(both, new Uint8Array([0, 0, 0, 24, 0x6D, 0x6F, 0x6F, 0x66, 1, 2, 3, 4]).buffer);
            t.ok('mse,mjpeg: a late MSE fragment does not become the poster',
                both.video.getAttribute('poster') === before, (both.video.getAttribute('poster') || '').slice(0, 40));
            both.DISCONNECT_TIMEOUT = 100;
            both.remove();
            await sleep(300);

            // webrtc,mse: MSE out, WebRTC still negotiating goes on (no answer yet); it ends the attempt once it fails
            const rtc = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            rtc.MEDIA_START_TIMEOUT = 1500;
            await until(() => !!rtc.pc && asked('mse') === 2 && asked('webrtc/offer') === 1, 3000);
            await mseAnswer();
            await sleep(2500);
            t.ok('webrtc,mse: MSE out, WebRTC trying: not final, the socket kept', !rtc.streamFailed && !!rtc.pc
                && openSockets() === 1 && !rtc._pendingModes.includes('mse'), state(rtc));
            // MSE's data that comes after it went out is dropped: it would play under the mode that replaced it
            for (const chunk of chunks) sockets.at(-1).dispatchEvent(new MessageEvent('message', {data: chunk}));
            await sleep(500);
            t.ok('webrtc,mse: late MSE data dropped', rtc.video.readyState < 2 && !rtc.video.buffered.length,
                state(rtc));
            peerState(rtc.pc, 'failed');
            t.ok('webrtc,mse: WebRTC failing then is final', await until(() => rtc.streamFailed
                && badge(rtc) === 'error' && openSockets() === 0, 3000), state(rtc));
            rtc.DISCONNECT_TIMEOUT = 100;
            rtc.remove();
            await sleep(300);

            // webrtc,mse: WebRTC (video only) loses to MSE's audio codecs before MSE brought a frame; then MSE
            // never does: final, not loading for good with WebRTC counted as trying
            const lost = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            lost.MEDIA_START_TIMEOUT = 4000;
            await until(() => !!lost.pc && asked('mse') === 3 && asked('webrtc/offer') === 2, 3000);
            sockets.at(-1).reply({type: 'mse', value: 'video/mp4; codecs="avc1.640029,mp4a.40.2"'});
            await sleep(100);
            const close = await answerOffer(sockets.at(-1));
            try {
                t.ok('lost: WebRTC dropped for MSE', await until(() => !lost.pc && lost.pcState === WebSocket.CLOSED,
                    4000) && openSockets() === 1, state(lost));
                t.ok('lost: MSE with no frame is final after the timeout', await until(() => lost.streamFailed
                    && badge(lost) === 'error' && openSockets() === 0, 5000), state(lost));
            } finally {
                close();
            }
            lost.DISCONNECT_TIMEOUT = 100;
            lost.remove();
            await sleep(300);

            // webrtc,mse: MSE (with audio) out before WebRTC plays (video only): WebRTC wins, not the MSE that is out
            const late = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            late.MEDIA_START_TIMEOUT = 1500;
            await until(() => !!late.pc && asked('mse') === 4 && asked('webrtc/offer') === 3, 3000);
            sockets.at(-1).reply({type: 'mse', value: 'video/mp4; codecs="avc1.640029,mp4a.40.2"'});
            await sleep(2500);
            t.ok('late: MSE out, WebRTC trying', !late._pendingModes.includes('mse') && !!late.pc
                && !late.streamFailed, state(late));
            const closeLate = await answerOffer(sockets.at(-1));
            try {
                t.ok('late: WebRTC plays', await until(() => badge(late) === 'RTC' && isRed(centrePixel(late.video)),
                    8000) && !late.streamFailed, state(late));
            } finally {
                closeLate();
            }
            late.DISCONNECT_TIMEOUT = 100;
            late.remove();
            await sleep(300);

            // the user's pause before the timeout closes the socket: nothing fails after it
            const paused = make({url: 'cam', mode: 'mse', muted: true});
            paused.MEDIA_START_TIMEOUT = 1500;
            await until(() => openSockets() === 1 && asked('mse') === 5, 3000);
            await mseAnswer();
            tool(paused, 'play').click();
            await sleep(2000);
            t.ok('paused: no error after the timeout', paused.userPaused && !paused.streamFailed
                && badge(paused) !== 'error' && openSockets() === 0, state(paused));
            paused.DISCONNECT_TIMEOUT = 100;
            paused.remove();
            await sleep(300);

            // a hidden tab stops the stream before the timeout: nothing fails; the return waits afresh
            const hidden = make({url: 'cam', mode: 'mse', muted: true});
            hidden.MEDIA_START_TIMEOUT = 1500;
            hidden.DISCONNECT_TIMEOUT = 300;
            await until(() => openSockets() === 1 && asked('mse') === 6, 3000);
            await mseAnswer();
            setHidden(true);
            await sleep(2000);
            t.ok('hidden: stopped, no error after the timeout', openSockets() === 0 && !hidden.streamFailed
                && badge(hidden) !== 'error', state(hidden));
            setHidden(false);
            t.ok('hidden: the return connects anew', await until(() => openSockets() === 1 && asked('mse') === 7, 3000),
                state(hidden));
            await sleep(700);
            t.ok('hidden: the new connect is not failed by the old timer', !hidden.streamFailed
                && badge(hidden) !== 'error', state(hidden));
            await mseAnswer();
            t.ok('hidden: the new connect has its own timer', await until(() => hidden.streamFailed
                && badge(hidden) === 'error', 4000), state(hidden));
        },
    },

    'go2rtc mjpeg / mp4 that bring no frame end after MEDIA_START_TIMEOUT, play asks again; not after a frame, a pause or a hidden tab': {
        run: async t => {
            const mp4 = await redMp4();
            t.ok('the stand records MP4', !!mp4);
            const FRAMES = {mjpeg: new Uint8Array([0xff, 0xd8, 0x00, 0xff, 0xd9]).buffer, mp4};
            // go2rtc's answer to each request: mp4's is of type `mse` (internal/mp4/ws.go)
            const ANSWERS = {mjpeg: {type: 'mjpeg'}, mp4: {type: 'mse', value: 'video/mp4; codecs="avc1.42E01E"'}};
            const state = c => [badge(c), statusText(c), playIcon(c), c.streamFailed, c.userPaused, sockets.length,
                openSockets(), asked('mjpeg'), asked('mp4'), !!c.reconnectTID, (c._pendingModes || []).join()];
            const answer = async mode => {
                sockets.at(-1).reply(ANSWERS[mode]);
                await sleep(100);
            };
            /** A card of `mode` alone whose request go2rtc has answered. */
            const start = async (mode, label) => {
                const n = sockets.length;
                const requests = asked(mode);
                const card = make({url: 'cam', mode, muted: true});
                card.MEDIA_START_TIMEOUT = 1500;
                card.RECONNECT_TIMEOUT = 8000;
                t.ok(`${label}: asked for`, await until(() => sockets.length === n + 1 && openSockets() === 1
                    && asked(mode) === requests + 1, 3000), state(card));
                await answer(mode);
                return card;
            };
            const done = async card => {
                card.DISCONNECT_TIMEOUT = 100;
                card.remove();
                await sleep(300);
            };

            for (const mode of ['mjpeg', 'mp4']) {
                const BADGE = mode.toUpperCase();
                // go2rtc answers, and no frame follows (a source that sends nothing, a transcoder that never starts)
                const card = await start(mode, `${mode}: no frame`);
                await sleep(600);
                t.ok(`${mode}: before the timeout it waits under its badge`, badge(card) === BADGE
                    && !card.streamFailed && openSockets() === 1, state(card));
                t.ok(`${mode}: after it final, icon play`, await until(() => card.streamFailed
                    && badge(card) === 'error' && playIcon(card) === 'mdi:play', 4000), state(card));
                t.ok(`${mode}: its text names the mode`, statusText(card) === card.t(`${mode}NoMedia`)
                    && statusText(card).startsWith(BADGE), statusText(card));
                t.ok(`${mode}: the socket closed, no retry by itself`, openSockets() === 0 && !card.reconnectTID,
                    state(card));
                await sleep(300);
                t.ok(`${mode}: the card's error is no pause of the user's`, !card.userPaused, state(card));
                const n = sockets.length;
                const requests = asked(mode);
                tool(card, 'play').click();
                t.ok(`${mode}: play asks again`, await until(() => sockets.length === n + 1 && openSockets() === 1
                    && asked(mode) === requests + 1, 3000), state(card));
                // the new connect waits afresh, and a frame in time ends the wait
                await answer(mode);
                t.ok(`${mode}: the retry under its badge`, badge(card) === BADGE && !card.streamFailed, state(card));
                if (FRAMES[mode]) sendData(card, FRAMES[mode]);
                t.ok(`${mode}: its frame in the poster`, await until(() =>
                    card.video.poster.startsWith('data:image/jpeg'), 3000), state(card));
                await sleep(2000);
                t.ok(`${mode}: a frame in time: past the timeout it goes on`, badge(card) === BADGE
                    && !card.streamFailed && openSockets() === 1, state(card));
                await done(card);

                // the user's pause before the timeout closes the socket: nothing fails after it
                const paused = await start(mode, `${mode}: paused`);
                tool(paused, 'play').click();
                await sleep(2000);
                t.ok(`${mode}: paused: no error after the timeout`, paused.userPaused && !paused.streamFailed
                    && badge(paused) !== 'error' && openSockets() === 0, state(paused));
                await done(paused);

                // a hidden tab: no error while hidden, before its teardown too; the return waits afresh
                const hidden = await start(mode, `${mode}: hidden`);
                hidden.DISCONNECT_TIMEOUT = 2500;
                setHidden(true);
                await sleep(2000);
                t.ok(`${mode}: hidden: no error past the timeout before the teardown`, openSockets() === 1
                    && !hidden.streamFailed && badge(hidden) !== 'error', state(hidden));
                t.ok(`${mode}: hidden: torn down, no error`, await until(() => openSockets() === 0, 2000)
                    && !hidden.streamFailed, state(hidden));
                const again = asked(mode);
                setHidden(false);
                t.ok(`${mode}: hidden: the return connects anew`, await until(() => openSockets() === 1
                    && asked(mode) === again + 1, 3000), state(hidden));
                await answer(mode);
                t.ok(`${mode}: hidden: the new connect has its own wait`, await until(() => hidden.streamFailed
                    && badge(hidden) === 'error', 4000), state(hidden));
                await done(hidden);

                // a tab hidden past the timeout and shown again before its stop: the stream goes on, and so does the
                // wait, which ends it once the card is seen again
                const back = await start(mode, `${mode}: back`);
                back.DISCONNECT_TIMEOUT = 2500;
                setHidden(true);
                await sleep(1700);
                setHidden(false);
                await sleep(300);
                t.ok(`${mode}: back before the stop: the same socket, no error yet`, openSockets() === 1
                    && sockets.length === sockets.indexOf(back.ws) + 1 && !back.streamFailed, state(back));
                t.ok(`${mode}: back: final once seen without a frame`, await until(() => back.streamFailed
                    && badge(back) === 'error', 3000), state(back));
                await done(back);
            }

            // go2rtc before v1.7.0 answered the mp4 request with a message of type `mp4`: the same wait
            ANSWERS.mp4 = {type: 'mp4', value: 'video/mp4; codecs="avc1.42E01E"'};
            const old = await start('mp4', 'mp4, go2rtc before v1.7.0: no frame');
            t.ok('mp4, go2rtc before v1.7.0: before the timeout it waits under its badge', badge(old) === 'MP4'
                && !old.streamFailed && openSockets() === 1, state(old));
            t.ok('mp4, go2rtc before v1.7.0: after it final, its text names the mode', await until(() =>
                old.streamFailed && badge(old) === 'error' && statusText(old) === old.t('mp4NoMedia'), 4000),
                state(old));
            await done(old);
        },
    },

    'go2rtc mjpeg / mp4 with no frame: mp4 falls back to mjpeg, the mjpeg fallbacks end too, WebRTC beside them goes on': {
        run: async t => {
            const MP4 = 'video/mp4; codecs="avc1.42E01E"';
            const mp4 = await redMp4();
            t.ok('the stand records MP4', !!mp4);
            const state = c => [badge(c), statusText(c), playIcon(c), c.streamFailed, sockets.length, openSockets(),
                asked('mp4'), asked('mjpeg'), !!c.pc, (c._pendingModes || []).join()];
            const done = async card => {
                card.DISCONNECT_TIMEOUT = 100;
                card.remove();
                await sleep(300);
            };
            const final = card => until(() => card.streamFailed && badge(card) === 'error'
                && statusText(card) === card.t('mjpegNoMedia') && openSockets() === 0, 4000);
            // each scenario counts its own requests from a snapshot taken before its card: a scenario that went
            // wrong fails its own checks, not the next ones'
            const TYPES = ['mp4', 'mjpeg', 'mse', 'webrtc/offer'];
            const snapshot = () => Object.fromEntries(TYPES.map(type => [type, asked(type)]));
            /** The requests of `type` the cards sent go2rtc since `from` (snapshot()). */
            const since = (from, type) => asked(type) - from[type];

            // mp4,mjpeg: upstream's mjpeg fallback on the same socket, as on go2rtc's error of mp4; then its own wait.
            // The helper video onmp4() decodes mp4's chunks in is caught as onmp4() makes it: a listener ahead of the
            // card's holds back its 'loadeddata' while `hold` is set, as for a chunk whose decoding ends only once
            // mp4 is out
            let from = snapshot();
            const both = make({url: 'cam', mode: 'mp4,mjpeg', muted: true});
            both.MEDIA_START_TIMEOUT = 1500;
            let helper = null;
            let hold = false;
            let held = false;
            const createElement = document.createElement;
            document.createElement = function (...args) {
                const element = createElement.apply(this, args);
                if (!helper && element instanceof HTMLVideoElement) {
                    helper = element;
                    element.addEventListener('loadeddata', ev => {
                        if (!hold) return;
                        held = true;
                        ev.stopImmediatePropagation();
                    });
                }
                return element;
            };
            try {
                t.ok('mp4,mjpeg: mp4 asked for', await until(() => openSockets() === 1 && since(from, 'mp4') === 1,
                    3000) && !!helper, state(both));
            } finally {
                document.createElement = createElement;
            }
            sockets.at(-1).reply({type: 'mse', value: MP4});
            await sleep(100);
            const poster = () => both.video.getAttribute('poster') || '';
            const before = poster();
            hold = true;
            if (mp4) sendData(both, mp4);
            t.ok('mp4,mjpeg: a chunk decoded before the timeout, its frame held back', await until(() => held, 1000)
                && poster() === before, [held, poster().slice(0, 40)]);
            t.ok('mp4,mjpeg: mjpeg asked for on the same socket, not final', await until(() =>
                since(from, 'mjpeg') === 1, 4000) && openSockets() === 1 && !both.streamFailed
                && badge(both) !== 'error', state(both));
            // the decoding ends now, with mjpeg on: its frame stays out of the poster
            hold = false;
            if (helper) helper.dispatchEvent(new Event('loadeddata'));
            await sleep(100);
            t.ok('mp4,mjpeg: the frame of a chunk decoded once mp4 is out does not become the poster',
                poster() === before && !!helper && helper.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
                [poster().slice(0, 40), helper && helper.readyState]);
            // a late chunk of mp4's (go2rtc's mp4 consumer lives on with the socket) is no JPEG
            if (mp4) sendData(both, mp4);
            await sleep(300);
            t.ok('mp4,mjpeg: a late mp4 chunk does not become the poster', poster() === before,
                poster().slice(0, 40));
            sockets.at(-1).reply({type: 'mjpeg'});
            t.ok('mp4,mjpeg: badge MJPEG', await badgeBecomes(both, 'MJPEG'), state(both));
            t.ok('mp4,mjpeg: mjpeg with no frame is final', await final(both), state(both));
            await done(both);

            // webrtc,mjpeg: the mjpeg fallback after WebRTC failed
            from = snapshot();
            const rtc = make({url: 'cam', mode: 'webrtc,mjpeg', muted: true});
            rtc.MEDIA_START_TIMEOUT = 1500;
            t.ok('webrtc,mjpeg: the WebRTC offer sent', await until(() => !!rtc.pc && openSockets() === 1
                && since(from, 'webrtc/offer') === 1, 3000), state(rtc));
            peerState(rtc.pc, 'failed');
            t.ok('webrtc,mjpeg: WebRTC failed: mjpeg asked for, not final', await until(() =>
                since(from, 'mjpeg') === 1, 3000) && !rtc.streamFailed, state(rtc));
            sockets.at(-1).reply({type: 'mjpeg'});
            t.ok('webrtc,mjpeg: mjpeg with no frame is final', await final(rtc), state(rtc));
            await done(rtc);

            // mse,mjpeg: MSE with no data falls back to mjpeg (watchMseMedia()), whose own wait ends it
            from = snapshot();
            const mse = make({url: 'cam', mode: 'mse,mjpeg', muted: true});
            mse.MEDIA_START_TIMEOUT = 1500;
            t.ok('mse,mjpeg: MSE asked for', await until(() => openSockets() === 1 && since(from, 'mse') === 1,
                3000), state(mse));
            sockets.at(-1).reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            t.ok('mse,mjpeg: MSE out, mjpeg asked for, not final', await until(() => since(from, 'mjpeg') === 1,
                4000) && !mse.streamFailed, state(mse));
            sockets.at(-1).reply({type: 'mjpeg'});
            t.ok('mse,mjpeg: mjpeg with no frame is final', await final(mse), state(mse));
            await done(mse);

            // mp4,webrtc: mp4 with no frame while WebRTC still negotiates: not final, the socket kept; WebRTC failing
            // then is final
            from = snapshot();
            const trying = make({url: 'cam', mode: 'mp4,webrtc', muted: true});
            trying.MEDIA_START_TIMEOUT = 1500;
            t.ok('mp4,webrtc: mp4 and the WebRTC offer asked for', await until(() => !!trying.pc
                && since(from, 'mp4') === 1 && since(from, 'webrtc/offer') === 1, 3000), state(trying));
            sockets.at(-1).reply({type: 'mse', value: MP4});
            await sleep(2500);
            t.ok('mp4,webrtc: mp4 out, WebRTC trying: not final, the socket kept', !trying.streamFailed
                && !!trying.pc && openSockets() === 1 && !trying._pendingModes.includes('mp4'), state(trying));
            peerState(trying.pc, 'failed');
            t.ok('mp4,webrtc: WebRTC failing then is final', await until(() => trying.streamFailed
                && badge(trying) === 'error' && openSockets() === 0, 3000), state(trying));
            await done(trying);

            // mp4,webrtc: WebRTC that plays before mp4's timeout: nothing fails after it
            from = snapshot();
            const playing = make({url: 'cam', mode: 'mp4,webrtc', muted: true});
            playing.MEDIA_START_TIMEOUT = 4000;
            t.ok('mp4,webrtc playing: mp4 and the WebRTC offer asked for', await until(() => !!playing.pc
                && since(from, 'mp4') === 1 && since(from, 'webrtc/offer') === 1, 3000), state(playing));
            sockets.at(-1).reply({type: 'mse', value: MP4});
            const answered = performance.now();
            await sleep(100);
            const closePeer = await answerOffer(sockets.at(-1));
            try {
                t.ok('mp4,webrtc: WebRTC plays before the timeout', await until(() => badge(playing) === 'RTC'
                    && isRed(centrePixel(playing.video)), 3500), state(playing));
                await sleep(Math.max(0, answered + 4500 - performance.now()));
                t.ok('mp4,webrtc: past mp4\'s timeout WebRTC plays on, no error', badge(playing) === 'RTC'
                    && !playing.streamFailed && !playing.video.paused, state(playing));
            } finally {
                closePeer();
            }
        },
    },

    'go2rtc mp4,webrtc: mp4 with no frame under the user\'s pause a talk keeps on the open socket waits on past MEDIA_START_TIMEOUT; play then ends it': {
        run: async t => {
            const MP4 = 'video/mp4; codecs="avc1.42E01E"';
            // the microphone: a silent track of the page's own
            const audio = new AudioContext();
            const gum = navigator.mediaDevices.getUserMedia;
            navigator.mediaDevices.getUserMedia = async () => audio.createMediaStreamDestination().stream;
            try {
                const card = make({url: 'cam', mode: 'mp4,webrtc', media: 'video,audio,microphone', muted: true});
                card.MEDIA_START_TIMEOUT = 1500;
                const state = () => [badge(card), statusText(card), card.streamFailed, card.userPaused,
                    card._pauseStopped, !!card.micTrack, openSockets(), !!card.ondata, (card._pendingModes || []).join()];
                t.ok('mp4 and the offer with a send channel', await until(() => asked('mp4') === 1
                    && !!card.pc && card.pc.getTransceivers().some(tr => tr.direction === 'sendonly'), 3000), state());
                // the connection connects, its first frame still to come: the talk goes over it
                Object.defineProperty(card.pc, 'connectionState', {configurable: true, value: 'connected'});
                await card.toggleMicrophone();
                t.ok('talking', !!card.micTrack, state());
                // go2rtc answers mp4 (with a message of type `mse`), and no chunk follows
                sockets.at(-1).reply({type: 'mse', value: MP4});
                await sleep(100);
                tool(card, 'play').click();
                t.ok('paused while talking: the socket stays open', card.userPaused && !card._pauseStopped
                    && openSockets() === 1, state());
                // the pause keeps the socket and mp4 on it: the wait finds them there, and holds while the pause does
                await sleep(2000);
                t.ok('past the timeout under the pause: mp4 still waits, no error', !card.streamFailed
                    && card._pendingModes.includes('mp4') && !!card.ondata && openSockets() === 1
                    && badge(card) !== 'error', state());
                tool(card, 'play').click();
                t.ok('play: the wait goes on and ends mp4', await until(() => !card._pendingModes.includes('mp4')
                    && !card.ondata, 3000), state());
                t.ok('play: WebRTC still trying, the talk on: not final', !card.streamFailed && !card.userPaused
                    && !!card.micTrack && openSockets() === 1 && badge(card) !== 'error', state());
            } finally {
                navigator.mediaDevices.getUserMedia = gum;
                audio.close();
            }
        },
    },

    'go2rtc mjpeg / mp4: a switch before MEDIA_START_TIMEOUT: the old stream\'s wait does not end the new one, its own does': {
        run: async t => {
            // go2rtc's answer to each request: mp4's is of type `mse` (internal/mp4/ws.go)
            const ANSWERS = {mjpeg: {type: 'mjpeg'}, mp4: {type: 'mse', value: 'video/mp4; codecs="avc1.42E01E"'}};
            for (const mode of ['mjpeg', 'mp4']) {
                const BADGE = mode.toUpperCase();
                const n = sockets.length;
                const requests = asked(mode);
                const card = make({streams: [{url: 'cam_hd'}, {url: 'cam_sd'}], mode, muted: true});
                card.MEDIA_START_TIMEOUT = 2000;
                const state = () => [badge(card), statusText(card), card.streamFailed, sockets.length, openSockets(),
                    asked(mode), (card._pendingModes || []).join()];
                t.ok(`${mode}: HD asked for`, await until(() => sockets.length === n + 1 && openSockets() === 1
                    && asked(mode) === requests + 1, 3000), state());
                // HD answered, no frame: its wait ends 2 s from here
                sockets.at(-1).reply(ANSWERS[mode]);
                const answered = performance.now();
                await sleep(1000);
                switchTo(t, card, 1);
                t.ok(`${mode}: SD asked for on a new socket`, await until(() => sockets.length === n + 2
                    && openSockets() === 1 && asked(mode) === requests + 2, 3000), state());
                sockets.at(-1).reply(ANSWERS[mode]);
                const switched = performance.now();
                // past HD's timeout, before SD's
                await sleep(Math.max(0, answered + 2600 - performance.now()));
                t.ok(`${mode}: past HD's timeout, before SD's: SD waits under its badge, no error`,
                    performance.now() < switched + card.MEDIA_START_TIMEOUT && badge(card) === BADGE
                    && !card.streamFailed && openSockets() === 1, state());
                t.ok(`${mode}: SD's own wait ends it`, await until(() => card.streamFailed
                    && badge(card) === 'error' && statusText(card) === card.t(`${mode}NoMedia`), 3000), state());
                card.DISCONNECT_TIMEOUT = 100;
                card.remove();
                await sleep(300);
            }
        },
    },

    'go2rtc MSE: codecs the browser refuses at the answer end MSE at once on the open socket, with no reconnect loop': {
        run: async t => {
            const chunks = await redWebm();
            // no browser has this codec: addSourceBuffer() throws in upstream's 'mse' handler
            const refused = 'video/mp4; codecs="bogus.1"';
            const state = c => [badge(c), statusText(c), playIcon(c), c.streamFailed, sockets.length, openSockets(),
                asked('mse'), asked('mjpeg'), !!c.reconnectTID, !!c.pc, (c._pendingModes || []).join()];
            const shadowed = () => sockets.filter(s => Object.prototype.hasOwnProperty.call(s, 'close')).length;

            // mse alone: final at once, naming the codecs; the socket closed with no reconnect
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.MEDIA_START_TIMEOUT = 1500;
            card.RECONNECT_TIMEOUT = 1000;
            await until(() => openSockets() === 1 && asked('mse') === 1, 3000);
            sockets.at(-1).reply({type: 'mse', value: refused});
            t.ok('mse: final at once, icon play', await until(() => card.streamFailed && badge(card) === 'error'
                && playIcon(card) === 'mdi:play', 1000), state(card));
            t.ok('mse: its text names the codecs', statusText(card) === `${card.t('mseCodecRefused')}: ${refused}`,
                statusText(card));
            t.ok('mse: the socket closed, no retry by itself', openSockets() === 0 && !card.reconnectTID,
                state(card));
            t.ok('mse: no close() of the card\'s left on the socket', shadowed() === 0, shadowed());
            await sleep(2500);
            t.ok('mse: past RECONNECT_TIMEOUT and MEDIA_START_TIMEOUT: no new socket, the same error',
                sockets.length === 1 && statusText(card) === `${card.t('mseCodecRefused')}: ${refused}`,
                state(card));
            tool(card, 'play').click();
            t.ok('mse: play asks again on one new socket', await until(() => sockets.length === 2
                && openSockets() === 1 && asked('mse') === 2, 3000), state(card));
            // codecs the browser takes: upstream's MSE plays as before
            sockets.at(-1).reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            for (const chunk of chunks) sockets.at(-1).dispatchEvent(new MessageEvent('message', {data: chunk}));
            t.ok('mse: codecs it takes play', await until(() => card.video.readyState >= 2 && badge(card) === 'MSE'
                && !card.streamFailed && openSockets() === 1, 5000), state(card));
            t.ok('mse: no close() of the card\'s left after an answer it takes', shadowed() === 0, shadowed());
            card.DISCONNECT_TIMEOUT = 100;
            card.remove();
            await sleep(300);

            // mse,mjpeg: mjpeg at once on the same socket; past MEDIA_START_TIMEOUT its frames still come
            let n = 0;
            const feed = setInterval(() => {
                const ws = sockets.at(-1);
                if (ws.readyState !== 1 || !asked('mjpeg')) return;
                const frame = new Uint8Array([0xff, 0xd8, n++ & 0xff, 0xff, 0xd9]).buffer;
                ws.dispatchEvent(new MessageEvent('message', {data: frame}));
            }, 100);
            try {
                const both = make({url: 'cam', mode: 'mse,mjpeg', muted: true});
                both.MEDIA_START_TIMEOUT = 1500;
                both.RECONNECT_TIMEOUT = 1000;
                const opened = sockets.length;
                await until(() => openSockets() === 1 && asked('mse') === 3, 3000);
                sockets.at(-1).reply({type: 'mse', value: refused});
                t.ok('mse,mjpeg: mjpeg asked for at once on the same socket, not final', await until(
                    () => asked('mjpeg') === 1, 500) && openSockets() === 1 && !both.streamFailed
                    && badge(both) !== 'error' && !both._pendingModes.includes('mse'), state(both));
                t.ok('mse,mjpeg: frames reach the poster', await until(
                    () => both.video.poster.startsWith('data:image/jpeg'), 2000), state(both));
                await sleep(2000);
                const poster = both.video.poster;
                await sleep(500);
                t.ok('mse,mjpeg: past MEDIA_START_TIMEOUT the frames go on, MSE out only once',
                    both.video.poster !== poster && asked('mjpeg') === 1 && !both.streamFailed
                    && badge(both) !== 'error', state(both));
                t.ok('mse,mjpeg: no reconnect', sockets.length === opened + 1 && openSockets() === 1, state(both));
                both.DISCONNECT_TIMEOUT = 100;
                both.remove();
                await sleep(300);
            } finally {
                clearInterval(feed);
            }

            // webrtc,mse: the socket stays, so WebRTC still connecting goes on; refused codecs no longer outrank it
            const rtc = make({url: 'cam', mode: 'webrtc,mse', muted: true});
            rtc.MEDIA_START_TIMEOUT = 1500;
            rtc.RECONNECT_TIMEOUT = 1000;
            await until(() => !!rtc.pc && asked('mse') === 4 && asked('webrtc/offer') === 1, 3000);
            // codecs the browser refuses that would outrank WebRTC's video had MSE stayed in (avc1 and mp4a rank
            // 0x311 in upstream's onpcvideo(), above H.264's 0x220 and H.265's 0x240)
            sockets.at(-1).reply({type: 'mse', value: 'video/mp4; codecs="avc1.zzzzzz,mp4a.40.2"'});
            t.ok('webrtc,mse: MSE out, WebRTC trying, the socket kept', await until(
                () => !rtc._pendingModes.includes('mse'), 1000) && !!rtc.pc && openSockets() === 1
                && !rtc.streamFailed && rtc.mseCodecs === '', state(rtc));
            const close = await answerOffer(sockets.at(-1));
            try {
                t.ok('webrtc,mse: WebRTC plays', await until(() => badge(rtc) === 'RTC'
                    && isRed(centrePixel(rtc.video)), 8000) && !rtc.streamFailed, state(rtc));
            } finally {
                close();
            }
            rtc.DISCONNECT_TIMEOUT = 100;
            rtc.remove();
            await sleep(300);
        },
    },

    'go2rtc MSE: a socket upstream closed on an MSE error is not failed by the wait for MSE\'s data': {
        run: async t => {
            const card = make({url: 'cam', mode: 'mse', muted: true});
            card.MEDIA_START_TIMEOUT = 1500;
            card.RECONNECT_TIMEOUT = 1000;
            const state = () => [badge(card), statusText(card), card.streamFailed, sockets.length, openSockets(),
                asked('mse'), (card._pendingModes || []).join()];
            await until(() => openSockets() === 1 && asked('mse') === 1, 3000);
            sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
            await sleep(100);
            // upstream closed the socket and the browser waits for go2rtc's closing handshake: closing, still
            // this.ws, no 'close' yet
            sockets[0].readyState = WebSocket.CLOSING;
            await sleep(2000);
            t.ok('past MEDIA_START_TIMEOUT: not failed, MSE still counted', card.ws === sockets[0]
                && !card.streamFailed && badge(card) !== 'error' && card._pendingModes.includes('mse'), state());
            sockets[0].readyState = WebSocket.CLOSED;
            sockets[0].dispatchEvent(new Event('close'));
            t.ok('the close: upstream reconnects, MSE asked again', await until(() => sockets.length === 2
                && openSockets() === 1 && asked('mse') === 2, 3000), state());
        },
    },

    'go2rtc MSE: the element dropping its MediaSource while data is being appended leaves the socket alone': {
        run: async t => {
            const chunks = await redWebm();
            const errors = [];
            const onError = ev => errors.push(ev.message);
            window.addEventListener('error', onError);
            try {
                const card = make({url: 'cam', mode: 'mse', muted: true});
                card.RECONNECT_TIMEOUT = 1000;
                await until(() => openSockets() === 1 && asked('mse') === 1, 3000);
                sockets[0].reply({type: 'mse', value: 'video/webm; codecs="vp8"'});
                await sleep(100);
                for (const chunk of chunks.slice(0, -1)) {
                    sockets[0].dispatchEvent(new MessageEvent('message', {data: chunk}));
                }
                t.ok('MSE plays', await until(() => card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
                    5000), card.video.readyState);
                // an append in flight as the MediaSource closes, with go2rtc's socket still current and open: the
                // 'updateend' that follows finds its SourceBuffer removed
                sockets[0].dispatchEvent(new MessageEvent('message', {data: chunks.at(-1)}));
                card.video.removeAttribute('src');
                card.video.load();
                await sleep(300);
                sockets[0].dispatchEvent(new MessageEvent('message', {data: chunks[0]}));
                await sleep(1500);
                t.ok('no error on the page', errors.length === 0, errors);
                t.ok('the socket stays: no MSE error closed it', card.ws === sockets[0] && sockets.length === 1
                    && openSockets() === 1, [sockets.length, openSockets()]);
            } finally {
                window.removeEventListener('error', onError);
            }
        },
    },

    'stand: playsWith() waits for the card to have the player\'s \'playing\', not just a moving frame': {
        run: async t => {
            // what a poll can see between the first frame of a live stream and the dispatch of its 'playing'
            const card = {hlsPlayer: {engine: 'hlsjs'}, statusLog: ['loading:hlsjs'],
                video: {readyState: HTMLMediaElement.HAVE_ENOUGH_DATA, paused: false, currentTime: 1.02}};
            t.ok('a frame before its \'playing\': not yet', !playsWith(card, 'hlsjs'));
            card.statusLog.push('playing:hlsjs');
            t.ok('once \'playing\' is handled: plays', playsWith(card, 'hlsjs'));
            card.statusLog.push('loading:hlsjs');
            t.ok('a recovery\'s loading after it: not yet again', !playsWith(card, 'hlsjs'));
        },
    },

    'stand: advancing() after hls.js\'s media recovery waits for real playback, not the seek to live': {
        run: async t => {
            const card = make({hls: live(), hls_engine: 'hlsjs', muted: true});
            t.ok('plays with hls.js', await until(() => playsWith(card, 'hlsjs')) && await advancing(card),
                card.statusLog);
            const start = performance.now();
            // the recovery reloads the element (clock 0), and hls.js seeks back to the live position
            fatal('mediaError', 'bufferAppendError');
            t.ok('advancing', await advancing(card), card.statusLog);
            const waited = performance.now() - start;
            t.ok('half a second of playback at least', waited >= 500, Math.round(waited));
            t.ok('with a frame to keep', card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
                card.video.readyState);
        },
    },
};

/**
 * Raise a fatal hls.js error on the live instance, as hls.js does when its own retries are spent.
 * @param {string} type `networkError` or `mediaError`
 * @param {string} details
 */
const fatal = (type, details) => {
    const [hls] = hlsjs.live;
    hls.trigger('hlsError', {type, details, fatal: true});
};

// Home Assistant on plain http in a LAN: no secure context, hence no navigator.userAgentData, and Chromium must
// still be told apart from Safari
for (const name of ['hls: native with data but no progress falls back after the watchdog',
    'go2rtc mode hls plays through hls.js in Chromium']) {
    const base = TESTS[name];
    TESTS[`${name} (plain http)`] = {
        options: {...base.options, insecure: true},
        run: async t => {
            t.ok('not a secure context', !window.isSecureContext && !navigator.userAgentData, location.origin);
            await base.run(t);
        },
    };
}
