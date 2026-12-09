/**
 * HlsPlayer - plays an `hls` stream (a playlist straight from the streaming server, no go2rtc) in the card's own
 * `<video>`, trying the engines in order until one plays: the browser's own HLS (Safari, iOS, the companion app,
 * Chromium 14x+: no CORS needed, so any public playlist plays) and hls.js (any browser with MSE; needs CORS on
 * the playlists and segments; its light build plays no separate audio rendition, `EXT-X-MEDIA TYPE=AUDIO` with a
 * URI, so such a stream plays silently with it). The card's own `<video>`, so `muted` autoplay and the tools work
 * as for go2rtc.
 *
 * Statuses go to the `onStatus` callback as i18n keys of the card's STRINGS (plus an untranslated detail from
 * the browser or hls.js): the player knows no language.
 */

// `hls_engine` values, in the default order: the browser's own HLS, then hls.js
export const HLS_ENGINES = ['native', 'hlsjs'];
// Chromium (Chrome, Edge, Opera, Samsung Internet, Android's WebView) claims native HLS since v14x, yet its own HLS
// fails on some streams. `navigator.userAgentData` names it only in a secure context (https, localhost), and Home
// Assistant often runs on plain http in the LAN: there `navigator.vendor` still says 'Google Inc.', while WebKit
// (Safari, every iOS browser) says 'Apple Computer, Inc.' and Firefox ''
export const IS_CHROMIUM = !!navigator.userAgentData || navigator.vendor === 'Google Inc.';
// Chromium's own HLS gets this long, once it has data, to play a picture before the next engine takes over (ms)
const NATIVE_HLS_TIMEOUT = 8000;
// ... and this long after playback starts to get any data at all: a first segment that takes a while (an NVR or an
// on-demand transcoder cutting it, a big 4K one on slow Wi-Fi) is no failure, a player that never gets one is (ms)
const NATIVE_HLS_STARTUP = 20000;
// hls.js recovery budgets are spent once and re-armed only after a recovered stream has really played again:
// at least HLS_REARM_PROGRESS seconds of media within HLS_REARM_AFTER ms of its 'playing'. A wall tablet survives
// every network blip of the night, while a stream that fails again right away still ends in an error
const HLS_REARM_AFTER = 30000;
const HLS_REARM_PROGRESS = 20;

// hls.js for `hls` streams without native HLS, or where Chromium's own one fails: its light ESM build, which
// scripts/build.py writes next to the bundle (from vendor/, with its license banner) and checks this name against
// the vendored version. Loaded on first use only, from wherever the card itself is served: no CDN, no third party.
const HLS_JS_FILE = 'hls.light-1.7.4.min.js';

/** @type {Promise<Function>|null} the load in flight or done; null again after a failure */
let hlsJsPromise = null;
/** Failed loads of this page so far: a retry needs another URL (see loadHlsJs) */
let hlsJsFailures = 0;

/**
 * Load hls.js once per page. Resolves with the module's own default export, never a `window.Hls` some other
 * resource defined: only ours is the vendored, pinned version.
 *
 * A relative import() resolves against the script that contains it, i.e. the bundle (/hacsfiles/<repo>/ or the
 * folder under /local/), whether Home Assistant loaded it as a module or as a classic script (a resource of type
 * `js`); `import.meta` would be a syntax error in the latter and kill the whole card. The bundle's own query
 * (?hacstag, ?v) does not carry over: the version in the file name is what busts the caches. Older browsers
 * remember a failed import() of a URL for the page's lifetime (Chromium 147 does: no new request, even once the
 * file is there; Chrome 157 asks again), so each retry after a failure asks for the file under another query.
 * @returns {Promise<Function>} the hls.js constructor
 */
const loadHlsJs = () => {
    if (hlsJsPromise) return hlsJsPromise;
    const retry = hlsJsFailures ? `?retry=${hlsJsFailures}` : '';
    hlsJsPromise = import(`./${HLS_JS_FILE}${retry}`).then(module => {
        if (typeof module.default !== 'function') throw new Error(`${HLS_JS_FILE} exports no hls.js`);
        return module.default;
    }).catch(er => {
        hlsJsPromise = null; // let a reconnect try again
        hlsJsFailures++;
        throw er;
    });
    return hlsJsPromise;
};

/**
 * Ask for a fresh copy of a playlist on Home Assistant itself (`/local/…`): it comes with a month of
 * `Cache-Control`, while a file that points at a provider's tokened variant is rewritten more often than that.
 * Called per attempt, so a restart does not hit the copy the first attempt cached.
 * @param {string} src playlist URL as configured
 * @returns {string}
 */
const freshPlaylistUrl = src => {
    try {
        const url = new URL(src, location.href);
        if (url.origin !== location.origin) return src;
        url.searchParams.set('_', Date.now().toString(36));
        return url.href;
    } catch (e) {
        return src; // not a URL: left as written, the engine reports it
    }
};

/**
 * Whether a configured playlist address can be played: http(s), absolute or relative to the page (a playlist
 * under Home Assistant's /local/). Anything else (`data:`, `javascript:`, a typo like `htps://`) is a config
 * error better shown by setConfig than as a black card.
 * @param {*} value
 * @returns {boolean}
 */
export const isPlaylistUrl = value => {
    if (typeof value !== 'string' || !value) return false;
    try {
        return ['http:', 'https:'].includes(new URL(value, location.href).protocol);
    } catch (e) {
        return false;
    }
};

/**
 * @typedef {Object} HlsStatus
 * @property {'loading'|'paused'|'playing'|'error'} state `paused`: the attempt loaded a picture that is not
 *     playing (the user's pause carried over, or the browser refused autoplay), so nothing is loading any more,
 *     yet it never played; `error` only when the last engine failed: nothing plays, and the player reports
 *     `failed` until it is started again or stopped
 * @property {?string} engine `native` or `hlsjs`; null with `error`
 * @property {string} [key] STRINGS key of the error text
 * @property {string} [detail] untranslated text from the browser or hls.js, to show after the translated one
 */

/**
 * @typedef {Object} HlsError
 * @property {string} key STRINGS key of the error text
 * @property {string} [detail] untranslated text from the browser or hls.js
 */

export class HlsPlayer {
    /** @type {HTMLVideoElement} */
    #video;
    /** @type {Function} plays the video with the card's autoplay fallback (muted retry) */
    #play;
    /** @type {function(): boolean} whether the user has paused the stream (see the constructor) */
    #userPaused;
    /** @type {function(HlsStatus)} */
    #onStatus;
    /** Bumped by every reset(): callbacks of an earlier attempt (hls.js load, timers) compare and drop out. */
    #token = 0;
    /**
     * One start(): `played` once any attempt played (the CORS guess only holds before that), `playedError` is
     * what ended the last attempt that played, `nativeError` what ended a native attempt with an 'error',
     * `restarted` is the hls.js restart budget, `failed` that the last engine failed (see `failed`).
     * @type {?{src: string, queue: string[], error: HlsError, playedError: ?HlsError, nativeError: ?HlsError,
     *     played: boolean, restarted: boolean, failed: boolean}}
     */
    #session = null;
    /** @type {?AbortController} removes the current attempt's `<video>` listeners */
    #attempt = null;
    /** @type {?string} */
    #engine = null;
    /** @type {?Object} the hls.js instance of the current attempt */
    #hls = null;
    #watchdog = 0;
    /** suspend() stopped hls.js's loading: nothing loads again until the next start() or stop() */
    #suspended = false;

    /**
     * @param {HTMLVideoElement} video
     * @param {{play: Function, userPaused: function(): boolean, onStatus: function(HlsStatus)}} callbacks
     *     `userPaused`: the user has paused the stream, so an attempt (a start, hls.js's recovery or restart, the
     *     next engine) only loads it. Asked of the card rather than read from the element: the browser pauses a
     *     video too (a hidden page, lost audio focus), and such a pause must not outlive the attempt it hit
     */
    constructor(video, {play, userPaused, onStatus}) {
        this.#video = video;
        this.#play = play;
        this.#userPaused = userPaused;
        this.#onStatus = onStatus;
    }

    /** @returns {boolean} true from start() to stop(), including after the last engine failed */
    get active() {
        return !!this.#session;
    }

    /** @returns {?string} engine of the current attempt (`native` or `hlsjs`), null when none is trying */
    get engine() {
        return this.#engine;
    }

    /**
     * @returns {boolean} true once the last engine failed, until the next start() or stop(): nothing plays or
     *     loads, and only a new start() (the card's restart) brings a picture back
     */
    get failed() {
        return !!(this.#session && this.#session.failed);
    }

    /**
     * Whether the current picture can be read back from a canvas (the card's snapshot). hls.js feeds the
     * `<video>` through MSE from a blob URL of the page, so it never taints the canvas; the browser's own HLS
     * does when the playlist comes from another origin (the frames keep that origin). A same-origin playlist
     * whose segments sit elsewhere may still taint: the snapshot catches that.
     * @returns {boolean} false while no engine is trying
     */
    get canvasReadable() {
        if (this.#engine === 'hlsjs') return true;
        if (this.#engine !== 'native') return false;
        try {
            return new URL(this.#session.src, location.href).origin === location.origin;
        } catch (e) {
            return false;
        }
    }

    /** @returns {boolean} true from a suspend() that stopped loading to the next start() or stop() */
    get suspended() {
        return this.#suspended;
    }

    /**
     * Whether the current attempt plays a finished playlist (a recording, `#EXT-X-ENDLIST`). Not from the
     * duration alone: hls.js gives a live stream a finite, growing one (`liveDurationInfinity` is off), and the
     * browser's own HLS reports Infinity for live.
     * @returns {boolean} false while no engine has the playlist's length yet
     */
    get recording() {
        if (this.#engine === 'hlsjs') {
            const details = this.#hls && this.#hls.latestLevelDetails;
            return !!details && !details.live;
        }
        return this.#engine === 'native' && Number.isFinite(this.#video.duration);
    }

    /**
     * Stop loading for the user's pause and keep the picture: hls.js stops fetching (stopLoad()) and its
     * MediaSource stays attached, with the paused frame. hls.js would otherwise download a paused live stream
     * on and on. Nothing resumes it: the card's play starts the stream afresh, at the live edge (a go2rtc HLS
     * session expires meanwhile anyway). So the card never suspends a recording (`recording`): a new start would
     * lose its position, and hls.js stops buffering one by itself. Only hls.js that has a frame: the browser's
     * own HLS can stop loading only by dropping its source, and with it the picture and the element's own
     * controls; before the first frame there is nothing to keep, and the card stops the player instead.
     * @returns {boolean} whether loading stopped
     */
    suspend() {
        if (this.#engine !== 'hlsjs' || !this.#hls
            || this.#video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return false;
        this.#hls.stopLoad();
        this.#suspended = true;
        return true;
    }

    /** @returns {?number} where hls.js wants a live stream to play (seconds), null without hls.js */
    get liveSyncPosition() {
        return this.#hls ? this.#hls.liveSyncPosition : null;
    }

    /**
     * Play a playlist, replacing whatever this player played before; only load it while the user has paused the
     * stream (a new go2rtc playlist for a stream the user paused).
     * @param {string} src playlist URL
     * @param {string|string[]} [engines] `native` and / or `hlsjs`, in the order to try them
     */
    start(src, engines) {
        this.stop();
        const native = !!this.#video.canPlayType('application/vnd.apple.mpegurl');
        // hls.js plays through Media Source Extensions, which iPhones before iOS 17.1 lack: not downloaded for
        // nothing there, and the native engine's error stays the one shown
        const mse = !!(window.MediaSource || window.ManagedMediaSource || window.WebKitMediaSource);
        const queue = [].concat(engines || HLS_ENGINES)
            .filter(x => (x !== 'native' || native) && (x !== 'hlsjs' || mse));
        this.#session = {
            src,
            queue,
            // shown only when no engine is left to try at all; every attempt replaces it with its own error
            error: {key: queue.length ? 'hlsError' : 'hlsUnsupported'},
            playedError: null,
            nativeError: null,
            played: false,
            restarted: false,
            failed: false,
        };
        this.#next();
    }

    /** Stop playback and drop every listener, timer and hls.js instance. Idempotent. */
    stop() {
        this.#reset();
        this.#session = null;
        this.#suspended = false;
    }

    /**
     * End the current attempt: shared by an engine switch and stop(), so both leave the same clean `<video>`.
     * @returns {number} token of the attempt that may start now
     */
    #reset() {
        this.#token++;
        if (this.#attempt) {
            this.#attempt.abort();
            this.#attempt = null;
        }
        clearTimeout(this.#watchdog);
        this.#watchdog = 0;
        if (this.#hls) {
            this.#hls.destroy();
            this.#hls = null;
        }
        this.#engine = null;
        const video = this.#video;
        if (video.getAttribute('src')) {
            video.removeAttribute('src');
            video.load();
        }
        return this.#token;
    }

    /**
     * Try the next engine of the queue, or report the last error when none is left.
     * @param {HlsError} [error] why the previous attempt failed
     */
    #next(error) {
        const session = this.#session;
        if (!session) return;
        if (error) session.error = error;
        const token = this.#reset();
        const engine = session.queue.shift();
        if (!engine) {
            session.failed = true;
            this.#onStatus({state: 'error', engine: null, ...session.error});
            return;
        }
        this.#engine = engine;
        this.#attempt = new AbortController();
        const attempt = {token, signal: this.#attempt.signal, played: false, loading: true};
        this.#onStatus({state: 'loading', engine});
        // every 'playing' of the attempt, not just the first: a recovered stall or error shows its badge again
        this.#video.addEventListener('playing', () => {
            attempt.played = true;
            attempt.loading = false;
            session.played = true;
            this.#onStatus({state: 'playing', engine});
        }, {signal: attempt.signal});
        // a picture that stays paused (the user's pause carried over to a restart, the next engine or a renewal;
        // autoplay refused) brings no 'playing' to end the loading status: the badge would say Loading over a
        // loaded picture until the user's play. hls.js keeps loading a paused live stream, so it stays current;
        // for the user's pause the card stops that on this status (suspend())
        this.#video.addEventListener('loadeddata', () => {
            if (!attempt.loading || !this.#video.paused) return;
            attempt.loading = false;
            this.#onStatus({state: 'paused', engine});
        }, {signal: attempt.signal});
        if (engine === 'native') this.#playNative(attempt);
        else this.#playHlsJs(attempt);
    }

    /**
     * Play the current attempt, unless the user has paused the stream: what follows a failure (a restart, the
     * next engine, a new go2rtc playlist) would otherwise end a user's pause at the next network blip.
     */
    #playUnlessPaused() {
        if (!this.#userPaused()) this.#play();
    }

    /**
     * Fail an attempt unless a later one replaced it meanwhile. The error that ended a stream which played
     * stays the one to show: a later engine that cannot even start (hls.js without CORS on Safari) would only
     * hide why the picture stopped.
     * @param {{token: number, played: boolean}} attempt
     * @param {HlsError} error
     */
    #fail(attempt, error) {
        if (attempt.token !== this.#token) return;
        const session = this.#session;
        if (attempt.played) session.playedError = error;
        this.#next(session.playedError || error);
    }

    /**
     * The browser's own HLS. An 'error' after playback started moves on too: the next engine, or the final
     * error instead of a black picture under the HLS badge.
     * @param {{token: number, signal: AbortSignal, played: boolean}} attempt
     */
    #playNative(attempt) {
        const video = this.#video;
        video.addEventListener('error', () => {
            const error = {key: 'hlsError', detail: (video.error && video.error.message) || undefined};
            if (attempt.token === this.#token) this.#session.nativeError = error;
            this.#fail(attempt, error);
        }, {signal: attempt.signal});
        // Chromium says `maybe` too, but its own HLS still fails on some streams that Safari and hls.js play
        // (MP3 audio in TS, 4K with B-frames), sometimes black without an error: no picture in time counts as a
        // failure, when there is an engine to fall back to
        if (IS_CHROMIUM && this.#session.queue.length) this.#watchNative(attempt);
        video.src = freshPlaylistUrl(this.#session.src);
        this.#playUnlessPaused();
    }

    /**
     * Fail a native attempt that does not play: no data within NATIVE_HLS_STARTUP of playback starting, or no
     * progress within NATIVE_HLS_TIMEOUT of having data. Armed on 'play', not at load: a blocked autoplay or a
     * user pause is no failure, and the next 'play' (the user's tap) arms it again, so a black native player
     * still falls back to hls.js. Progress is what the element really played (`played`), not its clock: a seek,
     * such as the jump to the live edge on a return, moves the clock without a picture.
     * @param {{token: number, signal: AbortSignal}} attempt
     */
    #watchNative(attempt) {
        const video = this.#video;
        const played = () => {
            let seconds = 0;
            for (let i = 0; i < video.played.length; i++) seconds += video.played.end(i) - video.played.start(i);
            return seconds;
        };
        let pictured = false;
        const arm = () => {
            if (pictured || this.#watchdog || video.paused) return;
            const start = played();
            const hasData = video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
            this.#watchdog = setTimeout(() => {
                this.#watchdog = 0;
                if (attempt.token !== this.#token) return;
                if (played() > start) pictured = true;
                else if (!video.paused) this.#fail(attempt, {key: 'hlsNoPicture'});
                // paused without progress: wait for the next 'play'
            }, hasData ? NATIVE_HLS_TIMEOUT : NATIVE_HLS_STARTUP);
        };
        video.addEventListener('play', arm, {signal: attempt.signal});
        // the first data ends the wait for data: the shorter wait for progress starts now
        video.addEventListener('loadeddata', () => {
            if (pictured) return;
            clearTimeout(this.#watchdog);
            this.#watchdog = 0;
            arm();
        }, {signal: attempt.signal});
        // a video that was never paused fires no 'play'
        queueMicrotask(() => {
            if (attempt.token === this.#token) arm();
        });
    }

    /**
     * hls.js over MSE. Once the attempt played, a fatal media error gets hls.js's own recovery and a fatal
     * network error restarts hls.js (a dropped link, a rotated token), once each before the error is shown;
     * both budgets come back after the stream has played again for a while (HLS_REARM_*). Before anything
     * played a fatal error moves on at once: there is nothing to recover, and after a codec hls.js cannot play
     * (manifestIncompatibleCodecsError) a recovery would wait forever, since hls.js raises no further event.
     * @param {{token: number, signal: AbortSignal, played: boolean}} attempt
     */
    #playHlsJs(attempt) {
        loadHlsJs().then(Hls => {
            if (attempt.token !== this.#token) return;
            if (!Hls.isSupported()) {
                // an engine that cannot even start says nothing about the stream: the native error does
                this.#fail(attempt, this.#session.nativeError || {key: 'hlsUnsupported'});
                return;
            }
            const video = this.#video;
            const session = this.#session;
            const hls = new Hls({liveSyncDurationCount: 3});
            // before loadSource(): an error raised from inside it must already find this attempt's instance
            this.#hls = hls;
            let recovered = false;
            let rearm = 0;
            attempt.signal.addEventListener('abort', () => clearTimeout(rearm));
            video.addEventListener('playing', () => {
                if (rearm || !(recovered || session.restarted)) return;
                const start = video.currentTime;
                rearm = setTimeout(() => {
                    rearm = 0;
                    if (attempt.token !== this.#token) return;
                    // too little progress (stalled again, paused): the next 'playing' measures anew
                    if (video.currentTime - start < HLS_REARM_PROGRESS) return;
                    recovered = false;
                    session.restarted = false;
                }, HLS_REARM_AFTER);
            }, {signal: attempt.signal});
            hls.on(Hls.Events.ERROR, (event, data) => {
                if (!data.fatal || attempt.token !== this.#token) return;
                if (this.#suspended) {
                    // a recovery, a restart or the next engine would load again while nothing is to load: end the
                    // attempt quietly, and the user's play starts the stream afresh
                    this.#reset();
                    return;
                }
                const network = data.type === Hls.ErrorTypes.NETWORK_ERROR;
                if (data.type === Hls.ErrorTypes.MEDIA_ERROR && attempt.played && !recovered) {
                    recovered = true;
                    hls.recoverMediaError();
                    // re-attaching reloads the element, which leaves it paused, and hls.js itself never plays.
                    // One the user paused keeps its engine badge: no 'playing' would end a loading status before
                    // the user's play, and if hls.js cannot recover its error replaces the badge anyway
                    if (!this.#userPaused()) {
                        attempt.loading = true;
                        this.#onStatus({state: 'loading', engine: 'hlsjs'});
                        this.#play();
                    }
                    return;
                }
                if (network && attempt.played && !session.restarted) {
                    session.restarted = true;
                    // shown if the restart cannot even start: it says why the picture stopped
                    session.playedError = {key: 'hlsError', detail: data.details};
                    session.queue.unshift('hlsjs');
                    this.#next();
                    return;
                }
                // no HTTP status before anything played in this start(): most likely the answer had no CORS
                // headers (no CORS at all, or a refusal such as a region block: a 403 without them looks the same
                // to the page). Not for a timeout (a server down or slow), nor once something played (a dropped
                // connection). The guess keeps hls.js's detail: the real cause if the guess is wrong
                const blocked = network && !session.played && !(data.response && data.response.code)
                    && !/TimeOut$/.test(data.details);
                if (!blocked) {
                    this.#fail(attempt, {key: 'hlsError', detail: data.details});
                } else if (session.nativeError && !IS_CHROMIUM) {
                    // the guess ends with "Safari / iOS may play it", yet this is Safari (or iOS) and its own HLS
                    // has just failed: its error says more
                    this.#fail(attempt, session.nativeError);
                } else {
                    this.#fail(attempt, {key: 'hlsBlocked', detail: data.details});
                }
            });
            hls.loadSource(freshPlaylistUrl(session.src));
            // a fatal error raised synchronously inside loadSource() has already moved on to the next engine
            if (attempt.token !== this.#token) return;
            hls.attachMedia(video);
            this.#playUnlessPaused();
        }, er => {
            // the browser's own text names the URL it tried: what to look for in a manual install
            this.#fail(attempt, {key: 'hlsJsLoad', detail: (er && er.message) || undefined});
        }).catch(er => {
            // hls.js threw while setting up (constructor, loadSource): show its own text, without `Error:`
            this.#fail(attempt, {key: 'hlsError', detail: (er && er.message) || undefined});
        });
    }
}
