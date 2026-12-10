/**
 * VideoRTCExt - our additions on top of the unmodified upstream VideoRTC
 * (vendor/video-rtc.js: go2rtc v1.10.0, MIT). Nothing here edits the upstream file.
 *
 * - Push-to-talk microphone: the offer carries a sendonly audio transceiver
 *   without a track; the card attaches one on demand (micSender/micTrack),
 *   the live track survives a lost socket and is re-attached on reconnect.
 *   Proposed upstream: go2rtc#2668. Upstream stops the senders' tracks of a
 *   peer connection it drops (go2rtc#2666, in v1.10.0: one that failed or was
 *   lost, one MSE won over) with no 'ended' event: a talk over it ends as the
 *   user's own end of it does (endDroppedTalk()).
 * - Lifecycle: the visibilitychange listener (go2rtc#2667) and the
 *   IntersectionObserver are removed when the element leaves the DOM, plus
 *   onsuspend/onresume hooks (go2rtc#2669). One disconnect timer decides
 *   when it fires, through the overridable `streaming` getter, whether there
 *   is anything to stop; `visible` tells whether the observers allow playback.
 *   `background` keeps a stream running out of view, not out of the DOM.
 *   Nothing connects while the element is not `visible` (a hidden tab:
 *   pageHidden; out of view, or the IntersectionObserver's first report still
 *   to come): upstream connects on connectedCallback whatever the tab and the
 *   scroll position, and its observers act only on a change; a return of the
 *   tab starts only a `visible` element.
 * - Picture-in-picture: an element out of the DOM connects while its video
 *   plays on in the window (playsDetached, onconnect()).
 * - Return to view: the jump to the live edge is an overridable hook (resumePlayhead).
 * - go2rtc HLS: the playlist go2rtc sends goes through an overridable hook
 *   (playHlsPlaylist), so a player other than the browser's own can play it,
 *   also where the browser has no HLS of its own (canPlayHlsWithMse); its
 *   base URL is cut at the `/ws` path segment, not at the first '/ws'.
 * - Autoplay: a play() the browser refuses even muted is recorded
 *   (autoplayRefused); an AbortError of the first play() is not logged.
 * - Pause: a pause the user made survives a return to view and every
 *   reconnect (userPaused): upstream starts playback through play() on each
 *   of them, which leaves such a video paused until the user plays. It also
 *   stops the download (stopForPause(), stopTransport()): upstream would go on
 *   receiving, trim a paused MSE video's buffer past its position and draw
 *   mjpeg / mp4 frames into the poster. Where the stream ran on through a
 *   pause, go2rtc's MSE plays again from the live edge (bindLiveCatchUp()):
 *   upstream goes on from the oldest data it kept and catches up slowly.
 * - No playable mode: upstream leaves an open, idle socket when the browser
 *   supports nothing in `mode`; it is closed (no reconnect) and onnomode() fires.
 * - WebRTC that fails before it plays, with go2rtc's WebSocket still open: upstream's mjpeg fallback starts on
 *   an ICE failure too, not only on go2rtc's offer error, and onwebrtcfail() fires; so it does for a connection
 *   whose ICE has not started ICE_START_TIMEOUT after the answer (no usable candidate), which no event ends, and for
 *   a connected one that brings no frame for MEDIA_START_TIMEOUT (watchPeerMedia()). A peer connection closed on
 *   the offer's error, which upstream keeps, is dropped (onwebrtc()).
 * - Socket lost: upstream drops every peer connection yet to play, as one that can no longer get go2rtc's
 *   signalling. One already connecting or connected needs none: it may still play without the socket, or carry a
 *   talk on (a talk-only `media`), across a network blip or a Home Assistant restart, so it is kept; one whose ICE
 *   has not started is dropped with the microphone kept for the reconnect's offer (onclose()), and so is one that
 *   has nothing to receive where the socket carried the picture beside it (socketCarriesStream): it would block
 *   that socket's reconnect for good. One kept whose first frame comes once upstream's reconnect has found it there
 *   and connected nothing, and loses to the lost socket's MSE, connects anew as it goes (onpcvideo()).
 * - A peer connection left behind blocks upstream's reconnect: closePeerConnection() drops it, also for the
 *   card's close of a connect that failed for good (SpeakeasyCard.closeFailedConnect()).
 * - mjpeg / mp4: upstream turns the video's own controls off on every frame it draws into the poster (onmjpeg(),
 *   onmp4()); they are left to the embedder (the card's `ui: false` relies on them).
 * - MSE whose first data never comes after go2rtc's answer (a source with no key frame): upstream waits for good.
 *   MEDIA_START_TIMEOUT after the answer it is out (watchMseMedia()): upstream's mjpeg fallback starts where MSE was
 *   the first mode, as on go2rtc's 'mse' error, and onmsefail() fires.
 * - mjpeg / mp4 whose first frame never comes after go2rtc's answer: upstream waits for good. MEDIA_START_TIMEOUT
 *   after the answer it is out (watchPosterMedia()): upstream's mjpeg fallback starts where mp4 was the first mode,
 *   and onposterfail() fires. mjpeg, the last fallback, has nothing to fall back to.
 * - MSE whose codecs the browser refuses at go2rtc's answer (no SourceBuffer): upstream closes the socket, and its
 *   reconnect gets the same answer and fails the same way, every RECONNECT_TIMEOUT for good. MSE is out at once on
 *   the socket that stays open (onmse(), fallBackFromMse()), as above but without the wait.
 * - go2rtc's HLS that fails in the browser before it played: go2rtc reports nothing, so upstream's mjpeg fallback,
 *   which follows go2rtc's error, never started. It starts now where `mode` has it (fallBackFromHls()), on the
 *   socket or, where upstream has closed that, with the reconnect, which asks for mjpeg alone (mjpegNext).
 *
 * When an upstream PR is merged and the vendored copy is updated, delete the
 * matching override here (v1.10.0 has go2rtc#2665, #2666, #2553 and #2748,
 * whose overrides are gone). scripts/build.py checks that the upstream code
 * these overrides rely on is still there (UPSTREAM_CONTRACT).
 */
import {VideoRTC} from '../vendor/video-rtc.js';

const HLS_MIME_TYPE = 'application/vnd.apple.mpegurl';

/**
 * How far (s) a go2rtc MSE video may trail the end of its seekable range when it plays again before it is moved
 * there (bindLiveCatchUp()): a smaller gap is the stream's own delay, which upstream catches up with itself at 1.1x
 * in Chromium and Firefox (pinned in UPSTREAM_CONTRACT; WebKit keeps it, as upstream seeks there only past 5 s), and
 * a seek for it would only stall the picture until the next fragment.
 */
const MSE_RESUME_SLACK = 3;

export class VideoRTCExt extends VideoRTC {
    constructor() {
        super();

        /**
         * [internal] Sender of the sendonly audio transceiver of the current pc.
         * @type {RTCRtpSender}
         */
        this.micSender = null;

        /**
         * [internal] Live microphone track while talking.
         * @type {MediaStreamTrack}
         */
        this.micTrack = null;
        /** @type {MediaStream} */
        this.micStream = null;

        /**
         * [internal] Our visibilitychange handler; upstream's own is suppressed in oninit().
         * @type {Function}
         */
        this.visibilityHandler = null;

        /**
         * [internal] Our IntersectionObserver; upstream's own is suppressed in oninit().
         * @type {IntersectionObserver}
         */
        this.intersectionObserver = null;

        /**
         * [internal] The last report of intersectionObserver. False until its
         * first report, which a new observer always delivers.
         * @type {boolean}
         */
        this.intersecting = false;

        /**
         * [internal] go2rtc's HLS of the current connection was offered to MediaSource, not to the
         * browser's own HLS (see onopen).
         * @type {boolean}
         */
        this.mseHls = false;

        /**
         * [internal] The user paused the video: the stream's own play() calls (a return to view, a
         * reconnect, a recovery) leave it paused until the user plays. See isUserPause().
         * @type {boolean}
         */
        this.userPaused = false;

        /**
         * [internal] performance.now() of the pause that set userPaused, 0 while it is clear.
         * @type {number}
         */
        this.userPausedAt = 0;

        /**
         * [internal] The pause in userPaused came as a 'pause' event that isUserPause() took for the user's, not
         * through pauseByUser(): only such a pause can be the browser's own (see dropEventPauseSince()).
         * @type {boolean}
         */
        this.userPausedByEvent = false;

        /**
         * [internal] The browser refused play() even muted (autoplay blocked: Firefox's "Block Audio and Video",
         * iOS Low Power Mode), and the video has not played since: nothing plays it until the user does. Set by
         * play(), cleared by the video's next 'play' (bindUserPause()).
         * @type {boolean}
         */
        this.autoplayRefused = false;

        /**
         * [internal] The modes upstream's onopen() started on the current WebSocket, in its order: mjpeg's fallback
         * follows an error of the first (see onwebrtc()).
         * @type {Array.<string>}
         */
        this.startedModes = [];

        /**
         * How long a peer connection may stay in connectionState 'new' after go2rtc's answer, in ms, before it counts
         * as failed (onwebrtc()): ICE has not started, so no usable candidate came, and the browser would wait for
         * one for good. go2rtc sends its candidates right after the answer.
         * @type {number}
         */
        this.ICE_START_TIMEOUT = 15000;

        /**
         * How long a connected peer connection may go without its first frame (upstream's onpcvideo(), on the
         * first 'loadeddata' of its tracks), go2rtc's MSE without its first data and its mjpeg / mp4 without their
         * first frame after go2rtc's answer, in ms, before it counts as failed (watchPeerMedia(), watchMseMedia(),
         * watchPosterMedia()). go2rtc answers once its source has started, but the picture comes with the camera's
         * next key frame (H.264+ / smart codecs space them out) or after a transcoder's start.
         * @type {number}
         */
        this.MEDIA_START_TIMEOUT = 20000;

        /**
         * [internal] go2rtc's HLS failed in the browser after upstream had closed its socket (fallBackFromHls()):
         * the connect that follows asks go2rtc for mjpeg alone, once. Cleared by a teardown (ondisconnect()) and
         * by WebRTC winning (onpcvideo()).
         * @type {boolean}
         */
        this.mjpegNext = false;

        /**
         * [internal] The handler upstream's answer to the 'mse' request set as this.ondata (its VideoMSE's append),
         * null before the answer: the video plays go2rtc's MSE while this.ondata is still it (playsMse).
         * @type {Function}
         */
        this.mseAppend = null;
    }

    /**
     * Replaces upstream, which mutes for a retry only on NotAllowedError (autoplay with sound blocked) as this
     * does. Upstream starts every playback through here (a return to view, onmse, onpcvideo, onhls), so a pause the
     * user made holds here until the user plays (playByUser(), or the element's own controls), also against a muted
     * retry still pending. A refusal of the muted retry, or of a video muted already, is recorded (autoplayRefused).
     * An AbortError of the first play() (a source change; older Safari refuses autoplay with it too, which neither
     * upstream nor this mutes for) is not logged, its other refusals go to console.debug; the muted retry logs every
     * refusal through console.warn, an AbortError included, as upstream does. scripts/build.py fails when upstream
     * or src/ starts playback anywhere else (PLAY_CALLS).
     */
    play() {
        if (this.userPaused) return;
        this.video.play().catch(er => {
            if (er && er.name === 'NotAllowedError' && !this.video.muted) {
                // the user may have paused while this play() was pending: the muted retry must not undo that
                if (this.userPaused) return;
                this.video.muted = true;
                this.video.play().catch(er2 => {
                    if (er2 && er2.name === 'NotAllowedError') this.noteAutoplayRefused();
                    console.warn(er2);
                });
            } else if (er && er.name === 'NotAllowedError') {
                // muted already: refused outright
                this.noteAutoplayRefused();
            } else if (!er || er.name !== 'AbortError') {
                console.debug(er);
            }
        });
    }

    /**
     * Record that the browser refused to play the video. Not when the video plays by the time the refusal
     * arrives: a later play() (the user's) won, and the policy no longer stands in the way.
     */
    noteAutoplayRefused() {
        if (this.video.paused) this.setAutoplayRefused(true);
    }

    /**
     * @param {boolean} value whether the browser refuses to autoplay the video (see autoplayRefused)
     */
    setAutoplayRefused(value) {
        this.autoplayRefused = value;
    }

    /**
     * Pause at the user's request: kept through returns to view and reconnects until the user plays. The element
     * pauses first, so the frame it stops on is the one stopForPause() keeps (a WebRTC picture freezes before its
     * tracks end). Its 'pause' event is a task that runs later, and finds the pause already recorded.
     */
    pauseByUser() {
        this.video.pause();
        this.setUserPaused(true);
    }

    /** Play at the user's request: ends a pause the user made. */
    playByUser() {
        this.setUserPaused(false);
        this.play();
    }

    /**
     * @param {boolean} value whether the user has paused the video (see userPaused)
     * @param {boolean} [byEvent] the pause came as a 'pause' event (see userPausedByEvent)
     */
    setUserPaused(value, byEvent = false) {
        this.userPaused = value;
        this.userPausedAt = value ? performance.now() : 0;
        this.userPausedByEvent = value && byEvent;
    }

    /**
     * Forget a pause taken from a 'pause' event since `since`: for a browser that pauses the video itself as a
     * presentation ends (the picture-in-picture window's close button, iOS leaving native fullscreen), a pause
     * nothing tells from the one the user makes in that presentation. A pause through pauseByUser() stays: it is
     * the user's beyond doubt, and ending a presentation does not undo it.
     * @param {number} since performance.now() of the presentation's start
     */
    dropEventPauseSince(since) {
        if (this.userPaused && this.userPausedByEvent && this.userPausedAt > since) this.setUserPaused(false);
    }

    /**
     * Whether a 'pause' event of the video is the user's (the element's own controls). Not: a video already
     * playing again (a stale event), the end of a recording ('pause' precedes 'ended'), a video in error (Chrome
     * pauses it on a media error of its source, which another source may replace: WebRTC over a broken MSE
     * stream), an element out of the DOM
     * (the browser pauses a removed video), a hidden page (Chrome on Android pauses a background video, iOS on an
     * app switch) or, where the browser reports it, a pause without a recent user gesture (audio focus lost,
     * headphones unplugged, Chrome pausing a video unmuted without a gesture). A teardown (load(), removing `src`,
     * `srcObject = null`) fires no 'pause' at all. Conservative on purpose: a pause kept by mistake freezes a
     * camera picture, one missed only resumes on the next return or reconnect.
     *
     * That last rule also misses pauses the user makes outside the page: Chrome grants no activation for a pause
     * through the media session (media keys, a headset button, the media notification, Global Media Controls) or
     * from the picture-in-picture window, so there such a stream plays again on the next return or reconnect.
     * Catching them would take navigator.mediaSession 'pause' / 'play' handlers, which are page-wide: one card's
     * handlers would replace those of other cards and of the dashboard, and with a handler set the browser no
     * longer pauses the page's other media itself.
     * @returns {boolean}
     */
    isUserPause() {
        const video = this.video;
        if (!video.paused || video.ended || video.error || !this.isConnected || document.hidden) return false;
        return this.hasUserGesture();
    }

    /**
     * Whether the code runs within the user's recent gesture (transient activation), where the browser reports it;
     * true where it does not, so a browser without the API keeps what the user does.
     * @returns {boolean}
     */
    hasUserGesture() {
        const activation = navigator.userActivation;
        return !activation || activation.isActive;
    }

    /**
     * Replaces upstream (same steps) so the jump to the live edge on a return
     * goes through resumePlayhead(), which a player with its own idea of the
     * live position can override; re-binds the observers of a re-attached element.
     * A video the user paused is neither moved nor played: it keeps the frame
     * the user stopped on. An element that is not `visible` (a hidden tab, out
     * of view, or the IntersectionObserver's first report still to come)
     * neither plays nor connects, and whatever runs stops as on hiding: the
     * tab's showing or the observer's report of it in view starts it
     * (bindObservers()).
     */
    connectedCallback() {
        if (this.disconnectTID) {
            clearTimeout(this.disconnectTID);
            this.disconnectTID = 0;
        }

        // re-attached, not created: its observers go back first (a removed element loses them), so `visible`
        // below counts a new IntersectionObserver whose first report is still to come as out of view
        const attached = !!this.video;
        if (attached) this.bindObservers();
        else this.oninit();

        // upstream connects whatever the tab and the scroll position, and its observers act only on a change: an
        // element created below the fold would connect only for the observer's first report to stop it
        // DISCONNECT_TIMEOUT later, one created in a hidden tab or re-attached out of view (no threshold
        // crossing) would stream unseen with nothing to stop it. It waits for what makes it `visible` (the tab's
        // showing, the observer's report of it in view), and whatever already runs stops as on hiding
        const visible = this.visible;

        // a video removed from the DOM pauses, so it has fallen behind
        if (attached && visible && !this.userPaused) {
            this.resumePlayhead();
            this.play();
        }
        if (visible) this.onconnect();
        else this.disconnectedCallback();
        if (attached) this.onresume();
    }

    /**
     * Upstream's catch-up on a return: jump to the end of the seekable range.
     * Override for playback whose live position is not the end of that range.
     */
    resumePlayhead() {
        const seek = this.video.seekable;
        if (seek.length > 0) {
            this.video.currentTime = seek.end(seek.length - 1);
        }
    }

    /**
     * Whether there is a stream for the disconnect timer to stop. Asked when
     * the timer fires, not when it is armed: a stream may start in between
     * (e.g. a reconnect's delayed connect). Override to add playback that
     * VideoRTC does not track.
     * @returns {boolean}
     */
    get streaming() {
        return this.wsState !== WebSocket.CLOSED || this.pcState !== WebSocket.CLOSED;
    }

    /**
     * Whether the observers would let the stream play now: the element is in
     * the DOM and, unless it plays in the background, the tab is not hidden
     * (visibilityCheck) and the element is not scrolled out of view. A pending
     * first IntersectionObserver report counts as out of view: that report
     * starts the stream anyway.
     * @returns {boolean}
     */
    get visible() {
        if (!this.isConnected) return false;
        if (this.background) return true;
        if (this.pageHidden) return false;
        return !this.intersectionObserver || this.intersecting;
    }

    /**
     * Whether a hidden tab keeps the stream from playing: visibilityCheck is on and nothing (`background`,
     * which picture-in-picture sets too) lets it play unseen.
     * @returns {boolean}
     */
    get pageHidden() {
        return !this.background && this.visibilityCheck && document.hidden === true;
    }

    /**
     * Whether the video keeps playing for the user while the element is out of
     * the DOM (picture-in-picture), so the disconnect timer leaves it alone and onconnect() may still connect.
     * Override where that is known; leaving that state must call
     * disconnectedCallback() again for an element that is still out of the DOM.
     * @returns {boolean}
     */
    get playsDetached() {
        return false;
    }

    /**
     * Replaces upstream: always schedule the timer (so an element removed while
     * already stopped is cleaned up), disconnect only what `streaming` reports,
     * and suspend only when the element really left the DOM. `background` spares
     * a hidden or scrolled-away element, not a removed one: upstream never stops
     * a removed `background` element, which then streams on unseen until the
     * page reloads.
     */
    disconnectedCallback() {
        if (this.disconnectTID || (this.background && this.isConnected)) return;

        this.disconnectTID = setTimeout(() => {
            this.disconnectTID = 0;

            // picture-in-picture may have started after the timer was armed: the
            // stream keeps playing in its window, and leaving it arms the timer again
            if (this.isConnected ? this.background : this.playsDetached) return;

            if (this.streaming) {
                this.ondisconnect();
            }

            if (!this.isConnected) {
                this.unbindObservers();
                this.onsuspend();
            }
        }, this.DISCONNECT_TIMEOUT);
    }

    oninit() {
        // upstream adds an anonymous, never-removed visibilitychange listener
        // and IntersectionObserver; suppress both and install removable ones
        const visibilityCheck = this.visibilityCheck;
        const visibilityThreshold = this.visibilityThreshold;
        this.visibilityCheck = false;
        this.visibilityThreshold = 0;
        super.oninit();
        this.visibilityCheck = visibilityCheck;
        this.visibilityThreshold = visibilityThreshold;
        this.bindObservers();
        this.bindUserPause();
        this.bindLiveCatchUp();
    }

    /**
     * Follow the pauses and plays that reach the video without pauseByUser() / playByUser(): the element's own
     * controls, and whatever else the browser lets through isUserPause(). Bound once: the video lives as long as
     * the element.
     */
    bindUserPause() {
        const video = this.video;
        video.addEventListener('pause', () => {
            // the event of pauseByUser()'s own pause: it is recorded already, as certainly the user's
            if (!this.userPaused && this.isUserPause()) this.setUserPaused(true, true);
        });
        // play() does nothing while userPaused is set, so a play that does reach the video then is the user's.
        // A video paused again by the time the event runs is a stale event: the pause after it decides. One that
        // went through also ends an autoplay refusal: the browser lets the video play now
        video.addEventListener('play', () => {
            if (video.paused) return;
            this.setAutoplayRefused(false);
            this.setUserPaused(false);
        });
    }

    /**
     * Catch up with go2rtc's live MSE when its video plays again after a pause that left the stream running (a talk,
     * picture-in-picture or iOS's native fullscreen, which the card spares; a pause the browser made; autoplay
     * refused until the user plays): upstream leaves a paused video where it is while the data comes on, trims the
     * paused position away once it is far enough behind, and on play goes on from the oldest data left, catching up
     * at 1.1x in Chromium and Firefox (minutes for a pause of one). It is moved to the live edge (resumePlayhead()),
     * as on a return to view, when it trails the end of the seekable range by more than MSE_RESUME_SLACK. Not for
     * another source (WebRTC, HLS, go2rtc's poster modes) or a stream the pause stopped: play connects that anew,
     * and the new MediaSource starts at the live edge. Bound once: the video lives as long as the element.
     */
    bindLiveCatchUp() {
        const video = this.video;
        video.addEventListener('play', () => {
            // a stale event finds the element paused again (bindUserPause)
            if (video.paused || !this.playsMse) return;
            const seek = video.seekable;
            if (seek.length > 0 && seek.end(seek.length - 1) - video.currentTime > MSE_RESUME_SLACK) {
                this.resumePlayhead();
            }
        });
    }

    /**
     * Whether the video plays go2rtc's MSE on the current, open socket: upstream's answer to the 'mse' request
     * set this.ondata to its VideoMSE's append (mseAppend), and neither a fallback (fallBackFromMse()), another
     * mode nor another connection replaced it since.
     * @returns {boolean}
     */
    get playsMse() {
        return !!this.mseAppend && this.ondata === this.mseAppend
            && !!this.ws && this.ws.readyState === WebSocket.OPEN;
    }

    /**
     * Replaces upstream (same steps) so that an element out of the DOM connects while its video plays on for the
     * user (playsDetached), as upstream's reconnect or a play in the picture-in-picture window asks: upstream
     * connects only an element in the DOM.
     * @returns {boolean} true if the connection has started
     */
    onconnect() {
        if (!(this.isConnected || this.playsDetached) || !this.wsURL || this.ws || this.pc) return false;

        // CLOSED or CONNECTING => CONNECTING
        this.wsState = WebSocket.CONNECTING;

        this.connectTS = Date.now();

        const ws = this.ws = new WebSocket(this.wsURL);
        ws.binaryType = 'arraybuffer';
        ws.addEventListener('open', () => {
            if (this.ws === ws) this.onopen();
        });
        ws.addEventListener('close', () => {
            if (this.ws === ws) this.onclose();
        });

        return true;
    }

    /**
     * Upstream offers go2rtc's HLS only where the browser claims HLS of its own
     * (canPlayType), so where it has none (Firefox) `mode: hls` without `mse`
     * plays nothing. When the HLS player can play it through MediaSource
     * instead (canPlayHlsWithMse), upstream's choice runs with canPlayType
     * claiming HLS for this one call, and onhls() asks MediaSource for the
     * codecs. Unchanged where the browser claims HLS or upstream picks MSE.
     * When upstream picks no mode at all (`mode: hls` with only the browser's
     * own HLS in Firefox, `webrtc` without RTCPeerConnection), it asks go2rtc
     * for nothing, and go2rtc sends nothing unasked: the socket is closed
     * instead of idling under "loading", and onnomode() fires.
     * The connect after go2rtc's HLS failed with its socket gone (mjpegNext, fallBackFromHls()) asks for mjpeg
     * alone.
     * @returns {Array.<string>} the modes upstream started; empty: none, the connection is closed
     */
    onopen() {
        const video = this.video;
        // upstream reads `mode` only while it picks, and given mjpeg alone it starts that (pinned in
        // UPSTREAM_CONTRACT): the HLS that failed would only fail again
        const mode = this.mode;
        if (this.mjpegNext) {
            this.mjpegNext = false;
            this.mode = 'mjpeg';
        }
        let modes;
        try {
            this.mseHls = this.mode.includes('hls') && !this.mode.includes('mse')
                && ('MediaSource' in window || 'ManagedMediaSource' in window)
                && !video.canPlayType(HLS_MIME_TYPE) && this.canPlayHlsWithMse();
            if (!this.mseHls) {
                modes = super.onopen();
            } else {
                // an own property shadows the prototype's method; deleting it restores that
                video.canPlayType = type => type === HLS_MIME_TYPE
                    ? 'maybe' : HTMLMediaElement.prototype.canPlayType.call(video, type);
                try {
                    modes = super.onopen();
                } finally {
                    delete video.canPlayType;
                }
            }
        } finally {
            this.mode = mode;
        }
        this.startedModes = modes;
        if (!modes.length) {
            // ondisconnect() marks the socket closed before closing it, so its 'close' starts no reconnect:
            // another socket would only idle the same way
            this.ondisconnect();
            this.onnomode();
        }
        return modes;
    }

    /**
     * Called when the browser can play none of the technologies in `mode`. The connection is already closed and
     * is not retried until the next connect (a return to view, a reconnect).
     */
    onnomode() {
    }

    /**
     * Whether playHlsPlaylist() can play go2rtc's HLS through MediaSource where
     * the browser has no HLS of its own. Upstream's playback is the browser's
     * own HLS: override together with playHlsPlaylist().
     * @returns {boolean}
     */
    canPlayHlsWithMse() {
        return false;
    }

    /**
     * Close go2rtc's connection as upstream's ondisconnect() does, but leave the video its source: the paused
     * frame stays (an attached MediaSource keeps its buffer, a MediaStream whose tracks ended keeps its last
     * frame), and so do the element's own controls, which the browser greys out on an element without a source.
     * The same steps as upstream's body without its last two lines (pinned whole in UPSTREAM_CONTRACT, so an
     * upstream change to them fails the build's check).
     */
    stopTransport() {
        if (this.reconnectTID) {
            clearTimeout(this.reconnectTID);
            this.reconnectTID = 0;
        }

        // marked closed before close(): its 'close' then starts no reconnect (onclose)
        this.wsState = WebSocket.CLOSED;
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }

        this.closePeerConnection();
    }

    /**
     * Close and forget the peer connection as upstream's ondisconnect() does, releasing the microphone and ending
     * the talk (onmicchange()). Upstream's onconnect() connects nothing while `this.pc` is set, which a peer
     * connection left behind (one closed by go2rtc's 'webrtc/offer' error, one still connecting when a connect is
     * given up, which onclose() keeps over a lost socket) would be for good.
     */
    closePeerConnection() {
        this.stopMicrophone();
        this.micSender = null;

        this.pcState = WebSocket.CLOSED;
        if (this.pc) {
            this.pc.getSenders().forEach(sender => {
                if (sender.track) sender.track.stop();
            });
            this.pc.close();
            this.pc = null;
        }
    }

    /**
     * Stop loading the stream for the user's pause (userPaused): a paused go2rtc stream would otherwise go on
     * downloading into the paused element (MSE even trims the paused position away, mjpeg and mp4 keep replacing
     * the poster). Called by the card whenever the pause is set, and when a talk upstream cut off has ended
     * (endDroppedTalk()); the card overrides it with what it must spare (a talk) and how play starts the stream
     * again.
     */
    stopForPause() {
        if (this.userPaused) this.stopTransport();
    }

    ondisconnect() {
        // stream switch / manual reconnect call ondisconnect() directly:
        // a pending automatic reconnect must not fire afterwards
        if (this.reconnectTID) {
            clearTimeout(this.reconnectTID);
            this.reconnectTID = 0;
        }
        // whatever connects next tries the stream's own modes again (fallBackFromHls())
        this.mjpegNext = false;

        this.stopMicrophone();
        this.micSender = null;
        super.ondisconnect();
    }

    /**
     * Upstream's peer connection, with what upstream leaves undone when WebRTC fails before it plays, while
     * go2rtc's WebSocket is still open (it closes once WebRTC plays, onpcvideo):
     * - the connection fails on its own (ICE; go2rtc sends no error): upstream drops it and calls onconnect(),
     *   which connects nothing while the socket is open. The modes upstream started beside WebRTC (MSE, HLS, mp4)
     *   go on by themselves; where WebRTC was the only one, its mjpeg fallback starts as on the offer's error.
     *   onwebrtcfail() then tells the subclass;
     * - the connection never starts: go2rtc answered, but no candidate it sent is usable (all of them UDP under
     *   `webrtc/tcp`, which upstream drops) and ICE has nothing to try; connectionState stays 'new' and no event
     *   ever comes. Still 'new' ICE_START_TIMEOUT after the answer, it is dropped and ends as an ICE failure;
     * - the connection connects but brings no frame (watchPeerMedia()): upstream waits for the first 'loadeddata'
     *   of its tracks for good. MEDIA_START_TIMEOUT after 'connected' it is dropped and ends as an ICE failure;
     * - go2rtc's 'webrtc/offer' error: upstream closes the connection but keeps it as this.pc while the socket stays
     *   open, where it reads as WebRTC still trying (onconnect() connects nothing while there is one; the subclass
     *   renews go2rtc's HLS only without one). It is dropped.
     * Either way the microphone goes with it: no reconnect follows that would carry it on. A talk over a connection
     * upstream drops, which also stops the talk's track, ends as the user's end of it does (endDroppedTalk()), before
     * play or after. An offer go2rtc has yet to answer is left to go2rtc: it answers once its source has started,
     * which may take long, or sends the offer's error.
     */
    onwebrtc() {
        super.onwebrtc();
        const pc = this.pc;
        const ws = this.ws;
        pc.addEventListener('connectionstatechange', () => {
            if (pc.connectionState === 'connected') this.watchPeerMedia(pc, ws);
            // upstream's listener runs first and acts only for this.pc (pinned in UPSTREAM_CONTRACT): it drops it
            // when the connection failed or was lost, after stopping its senders' tracks, and closes it, so its
            // state reads 'closed' here (not 'failed': no check of it, the test stand fakes the state)
            if (this.pc === pc) return;
            this.endDroppedTalk(pc);
            // one that played had the socket closed (onpcvideo, pinned in UPSTREAM_CONTRACT), and upstream's
            // onconnect() was a new connect then; a pause the talk put off has closed it too
            if (!ws || this.ws !== ws) return;
            this.fallBackFromWebRTC();
        });
        let answered = false;
        const handle = this.onmessage['webrtc'];
        this.onmessage['webrtc'] = msg => {
            handle(msg);
            if (msg.type === 'error' && msg.value.includes('webrtc/offer') && this.pc === pc) {
                this.closePeerConnection();
            } else if (msg.type === 'webrtc/answer' && !answered) {
                answered = true;
                setTimeout(() => {
                    // one that started ICE ends by itself, one dropped meanwhile is no longer this.pc, and the
                    // socket is gone once it played. close() fires no 'connectionstatechange': the listener above
                    // stays silent
                    if (this.pc !== pc || !ws || this.ws !== ws || pc.connectionState !== 'new') return;
                    this.closePeerConnection();
                    this.fallBackFromWebRTC();
                }, this.ICE_START_TIMEOUT);
            }
        };
    }

    /**
     * A connected peer connection that brings no frame: upstream hands it to the video only on the first
     * 'loadeddata' of its tracks (onpcvideo()), and nothing ends one whose tracks stay silent (a source that sends
     * nothing, a codec the browser cannot decode, every track refused in go2rtc's answer): "loading" for good, with
     * go2rtc's consumer held. Not yet played MEDIA_START_TIMEOUT after 'connected', it is dropped: with go2rtc's
     * WebSocket open it ends as an ICE failure (fallBackFromWebRTC(): MSE / HLS / mp4 beside it go on, mjpeg
     * where WebRTC was the only mode); with the socket lost meanwhile (onclose() keeps a connected one, which may
     * still play without it) upstream's reconnect, which this connection blocked, connects now. Spared: a talk
     * over it (checked again later), unless the socket lost meanwhile carried the picture beside it
     * (socketCarriesStream): that socket comes back, the microphone kept for its offer, which carries the talk on.
     * Not watched: a connection whose answer left it nothing to receive (receivesMedia()).
     * @param {RTCPeerConnection} pc
     * @param {WebSocket} ws the socket the connection was negotiated over
     */
    watchPeerMedia(pc, ws) {
        // an answer that left nothing to receive (talk only: `media: microphone`, a speaker's stream) has no frame
        // to wait for
        if (!this.receivesMedia(pc)) return;
        const check = () => {
            // played: pcState OPEN (onpcvideo, pinned in UPSTREAM_CONTRACT); lost to MSE or dropped (the user's
            // pause, a stop, a failure): no longer this.pc
            if (this.pc !== pc || this.pcState !== WebSocket.CONNECTING) return;
            const socketLost = !this.ws && this.wsState !== WebSocket.CLOSED;
            if (!this.micTrack) {
                this.closePeerConnection();
            } else if (socketLost && this.socketCarriesStream) {
                // the socket lost meanwhile carried the picture: it comes back, its offer carrying the talk on
                this.dropPeerConnection();
            } else {
                // a talk over it goes on: the microphone needs no picture; checked again once it may have ended
                setTimeout(check, this.MEDIA_START_TIMEOUT);
                return;
            }
            if (ws && this.ws === ws) {
                // go2rtc's socket still open: as an ICE failure (mjpeg fallback, onwebrtcfail())
                this.fallBackFromWebRTC('media');
            } else if (this.wsState !== WebSocket.CLOSED && !this.ws && !this.reconnectTID) {
                // the socket was lost meanwhile and onclose() kept this connection (it could still play): upstream's
                // reconnect found it and connected nothing; it connects now, as upstream's own 'failed' branch does
                this.onconnect();
            }
        };
        setTimeout(check, this.MEDIA_START_TIMEOUT);
    }

    /**
     * WebRTC failed before it played and is dropped, with go2rtc's WebSocket still open (onwebrtc(),
     * watchPeerMedia()): where it was the only mode upstream started, upstream's mjpeg fallback starts, as on
     * go2rtc's error of the offer, and onwebrtcfail() tells the subclass.
     * @param {string} [reason] 'connect' (ICE failed or never started) or 'media' (connected, no frame)
     */
    fallBackFromWebRTC(reason = 'connect') {
        this.startMjpegFallback('webrtc');
        this.onwebrtcfail(reason);
    }

    /**
     * Start upstream's mjpeg fallback now, as its handler does on go2rtc's error of the first mode onopen() started
     * (pinned in UPSTREAM_CONTRACT): for a mode that failed in the browser, which go2rtc does not report. Only where
     * `mode` has mjpeg beside that first mode (the handler is there), and once: upstream's handler would start it
     * again on a later go2rtc error of that mode. go2rtc's mjpeg comes over the socket, so only while it is open.
     * @param {string} first the mode that failed
     * @returns {boolean} mjpeg has started
     */
    startMjpegFallback(first) {
        if (this.startedModes[0] !== first || !this.onmessage || !this.onmessage['mjpeg']
            || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
        delete this.onmessage['mjpeg'];
        this.onmjpeg();
        return true;
    }

    /**
     * go2rtc's HLS failed for good in the browser before it played (the subclass's HLS player gave up on
     * playHlsPlaylist()'s playlist): go2rtc reports no error then, so upstream's mjpeg fallback, which follows
     * go2rtc's error of the first mode, never started, and `hls,mjpeg` ended without mjpeg. Where HLS was that first
     * mode, mjpeg starts now on the socket (startMjpegFallback()). Where upstream has already closed that socket (the
     * browser's own HLS failing fires a media 'error', on which upstream closes it and reconnects), the reconnect
     * asks for mjpeg in place of HLS (mjpegNext): its playlist would only fail again.
     * @returns {boolean} mjpeg has started, or the reconnect starts it
     */
    fallBackFromHls() {
        if (this.startedModes[0] !== 'hls' || !this.onmessage || !this.onmessage['mjpeg']) return false;
        if (this.startMjpegFallback('hls')) return true;
        // marked closed: stopped for good (stopTransport, a teardown), no reconnect follows
        if (this.wsState === WebSocket.CLOSED) return false;
        delete this.onmessage['mjpeg'];
        this.mjpegNext = true;
        return true;
    }

    /**
     * Upstream's MSE, with two changes to its 'mse' handler, where go2rtc's answer creates the SourceBuffer:
     *
     * - A bound on the wait for MSE's first data. go2rtc answers 'mse' once its source has started and sends its
     *   init segment, but the media only from the source's next key frame on, and upstream waits for it for good
     *   ("loading" with go2rtc's consumer held): a source that sends nothing, or no key frame. Armed on that answer,
     *   as watchPeerMedia() is on 'connected' (watchMseMedia()): a request go2rtc has yet to answer is left to
     *   go2rtc, which answers once its source has started (an `exec` source may take up to 30 s) or sends the
     *   request's error. It is armed before upstream's handler, so a throw that escapes the handler still leaves
     *   the wait bounded.
     * - Codecs the browser refuses. Upstream's handler creates the SourceBuffer (VideoMSE.addSourceBuffer(), which
     *   throws such a codec synchronously) in a try whose catch closes the socket (its `fail`), and its reconnect
     *   gets the same answer from go2rtc and fails the same way, every RECONNECT_TIMEOUT for good, with no picture
     *   and no error. Nothing else in that handler or in VideoMSE.addSourceBuffer() (both pinned in
     *   UPSTREAM_CONTRACT) closes the socket, so for that one synchronous call the socket gets a close() of the
     *   card's that only notes the refusal (an own property shadows the prototype's method, as onopen() does with
     *   canPlayType): MSE is out on the socket that stays open (fallBackFromMse('codec')), so the mjpeg fallback or
     *   a WebRTC still connecting takes over, and where none is left the error names the codecs. That comes after
     *   the message's other handlers (a microtask): the subclass's own handler of the same answer must not cover
     *   what onmsefail() shows. The shadow can go once go2rtc offers a hook for its MSE errors. Every MSE error
     *   after the SourceBuffer exists (a parser error, a pending queue over its limit, an append that throws) stays
     *   upstream's: it closes the socket and reconnects.
     *
     * The handler of MSE's data that the answer sets is noted (mseAppend), so a play tells go2rtc's MSE from
     * another source (playsMse, bindLiveCatchUp()).
     */
    onmse() {
        super.onmse();
        const ws = this.ws;
        const handle = this.onmessage['mse'];
        let armed = false;
        this.onmessage['mse'] = msg => {
            if (msg.type !== 'mse') {
                handle(msg);
                return;
            }
            if (!armed) {
                armed = true;
                this.watchMseMedia(ws);
            }
            const ondata = this.ondata;
            let refused = false;
            ws.close = () => {
                refused = true;
            };
            try {
                handle(msg);
            } finally {
                delete ws.close;
            }
            if (!refused) {
                // the SourceBuffer's append, where upstream took the answer
                if (this.ondata !== ondata) this.mseAppend = this.ondata;
                return;
            }
            queueMicrotask(() => {
                // the socket the card stopped or replaced in between has nothing left to fall back on
                if (this.ws === ws && ws.readyState === WebSocket.OPEN) this.fallBackFromMse('codec');
            });
        };
    }

    /**
     * go2rtc's MSE that brings no data: MEDIA_START_TIMEOUT after go2rtc's answer, with the socket still open and
     * nothing buffered, MSE is out (fallBackFromMse()). Spared: a stream that has data (one the browser has yet to
     * play too: MSE buffers a paused element), an MSE already out (its codecs refused at the answer), and one whose
     * socket is gone or closing (the user's pause, a hidden tab's or a removed element's stop, a reconnect, a final
     * error, WebRTC that won: onpcvideo() closes it; an MSE error upstream closed it on, whose reconnect follows its
     * 'close'). The next connect waits afresh.
     * @param {WebSocket} ws the socket MSE was asked for on
     */
    watchMseMedia(ws) {
        setTimeout(() => {
            const video = this.video;
            if (!ws || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
            // out already (fallBackFromMse() clears it): a second fallback would cut the mjpeg the first one started
            if (!this.mseCodecs) return;
            // the element's own `buffered`, which stays readable whatever happened to the SourceBuffer
            if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA || video.buffered.length) return;
            this.fallBackFromMse();
        }, this.MEDIA_START_TIMEOUT);
    }

    /**
     * MSE is out (watchMseMedia(), or its codecs refused: onmse()): it no longer competes with WebRTC (upstream's
     * onpcvideo() would drop a connection that plays for an MSE whose codecs rank higher), its data is dropped
     * (go2rtc's consumer lives as long as the socket: one that starts late would play under a mode that replaced
     * it; upstream's MSE acts only while this.ondata is its own handler), upstream's mjpeg fallback starts where
     * MSE was the first mode (startMjpegFallback()), and onmsefail() tells the subclass.
     * @param {string} [reason] 'media' (no data came) or 'codec' (the browser refused the codecs)
     */
    fallBackFromMse(reason = 'media') {
        const codecs = this.mseCodecs;
        this.mseCodecs = '';
        this.ondata = null;
        this.startMjpegFallback('mse');
        this.onmsefail(reason, codecs);
    }

    /**
     * Called when go2rtc's MSE is out while its WebSocket stays open: it brought no data MEDIA_START_TIMEOUT after
     * go2rtc's answer (watchMseMedia()), or the browser refused the answer's codecs (onmse()). The other modes of
     * the socket (WebRTC still connecting), or the mjpeg fallback just started, may still play; where none is left,
     * nothing will.
     * @param {string} reason 'media' (no data came) or 'codec' (the browser refused the codecs)
     * @param {string} codecs go2rtc's answer: the MIME type with the codecs MSE was asked to play
     */
    onmsefail(reason, codecs) {
    }

    /**
     * Called when WebRTC failed (or never started, or connected without a frame) before it played while go2rtc's
     * WebSocket stays open (see onwebrtc(), watchPeerMedia()). The other modes of the socket, or the mjpeg fallback
     * just started, may still play; where none is left, nothing will.
     * @param {string} reason 'connect' (ICE failed or never started) or 'media' (connected, no frame)
     */
    onwebrtcfail(reason) {
    }

    /**
     * Upstream's, with the peer connection yet to play left to what it can still do. Upstream drops every one
     * (pcState not OPEN, pinned in UPSTREAM_CONTRACT) and stops its senders' tracks, the talk's microphone among
     * them. go2rtc's answer and candidates come over this socket, so one whose ICE has not started (connectionState
     * 'new') never starts it: it is dropped here first, and the microphone stays for the reconnect's offer, which
     * carries a talk on (dropPeerConnection()). One already connecting or connected needs no more of go2rtc's
     * signalling: it plays without the socket, as after onpcvideo(), or carries a talk on (a talk-only `media`, a
     * connection with no frame yet), across a network blip or a Home Assistant restart. For this one call upstream
     * sees it as played (pcState OPEN), and it ends by itself: dropped MEDIA_START_TIMEOUT after 'connected' without
     * a frame, when watchPeerMedia() connects anew; failed, when upstream's listener does.
     * Except one whose answer left it nothing to receive (receivesMedia(): only the microphone matched, as for a
     * camera whose codecs WebRTC cannot carry) beside a socket that carried the picture (socketCarriesStream: MSE,
     * HLS, mp4, mjpeg): it never plays and never ends by itself, and while it is there upstream's reconnect connects
     * nothing, so that picture would not come back (a frozen frame, with upstream's own MSE recovery, a media 'error'
     * or VideoMSE's, closing the socket for a reconnect that never comes). It is dropped as one that has not started,
     * the microphone kept for the reconnect's offer, which carries a talk on.
     * @returns {boolean} true if reconnection has started
     */
    onclose() {
        const pc = this.pc;
        if (!pc || this.wsState === WebSocket.CLOSED || this.pcState !== WebSocket.CONNECTING) return super.onclose();
        // nothing to receive is known only once go2rtc's answer is applied (always so for a real 'connecting')
        const receivesNothing = !!pc.remoteDescription && !this.receivesMedia(pc);
        if (pc.connectionState === 'new' || (receivesNothing && this.socketCarriesStream)) {
            this.dropPeerConnection();
            return super.onclose();
        }
        if (pc.connectionState !== 'connecting' && pc.connectionState !== 'connected') return super.onclose();
        this.pcState = WebSocket.OPEN;
        try {
            return super.onclose();
        } finally {
            // upstream reads pcState once, before it clears this.ws, and changes neither it nor this.pc then
            this.pcState = WebSocket.CONNECTING;
        }
    }

    /**
     * Close and forget a peer connection that has yet to play, for a connect that follows: upstream's onconnect()
     * connects nothing while there is one. Unlike closePeerConnection() the microphone stays, as that connect's offer
     * carries a talk on (createOffer()).
     */
    dropPeerConnection() {
        const pc = this.pc;
        if (!pc) return;
        this.pcState = WebSocket.CLOSED;
        this.pc = null;
        pc.close();
    }

    /**
     * Whether go2rtc's answer left the peer connection something to receive: the tracks upstream waits on for its
     * first frame (onwebrtc()'s listener, pinned in UPSTREAM_CONTRACT). Without one (talk only: `media: microphone`,
     * a speaker's stream, a camera whose codecs WebRTC cannot carry) it never plays.
     * @param {RTCPeerConnection} pc
     * @returns {boolean}
     */
    receivesMedia(pc) {
        return pc.getTransceivers().some(tr => tr.currentDirection === 'recvonly');
    }

    /**
     * Whether go2rtc's WebSocket was asked for a mode of the stream beside WebRTC (MSE, HLS, mp4, mjpeg), which
     * only a new socket brings back once it is lost: a peer connection that cannot play must not block that
     * socket's reconnect (onclose(), watchPeerMedia()). The subclass leaves out the modes go2rtc refused.
     * @returns {boolean}
     */
    get socketCarriesStream() {
        return this.startedModes.some(mode => mode !== 'webrtc');
    }

    /**
     * Replaces upstream: a sendonly audio transceiver without a track instead of
     * getUserMedia() on every connect; a live track is re-attached on reconnect.
     * @param pc {RTCPeerConnection}
     * @return {Promise<RTCSessionDescriptionInit>}
     */
    async createOffer(pc) {
        try {
            if (this.media.includes('microphone')) {
                const tr = pc.addTransceiver('audio', {direction: 'sendonly'});
                this.micSender = tr.sender;
                if (this.micTrack) {
                    if (this.micTrack.readyState === 'live') {
                        await tr.sender.replaceTrack(this.micTrack);
                    } else {
                        this.stopMicrophone();
                    }
                }
            } else if (this.micTrack) {
                this.stopMicrophone();
            }
        } catch (e) {
            console.warn(e);
        }

        for (const kind of ['video', 'audio']) {
            if (this.media.includes(kind)) {
                pc.addTransceiver(kind, {direction: 'recvonly'});
            }
        }

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        return offer;
    }

    /**
     * When MSE wins over WebRTC, upstream closes the pc and stops its senders' tracks, a talk's among them, with no
     * 'ended' event: the talk ends as the user's end of it does (endDroppedTalk()). Where go2rtc's socket was lost
     * before that first frame came (onclose() kept the connection for a talk) and upstream's reconnect has already
     * found it there and connected nothing, MSE "won" on the lost socket's codecs, and nothing else would connect:
     * it connects now, as watchPeerMedia() does. When WebRTC wins, the mjpeg-only connect fallBackFromHls() left for
     * a reconnect (mjpegNext) is void.
     * @param video2 {HTMLVideoElement}
     */
    onpcvideo(video2) {
        const pc = this.pc;
        super.onpcvideo(video2);
        if (pc && !this.pc) {
            this.endDroppedTalk(pc);
            // the socket alive: MSE plays on it; a reconnect still pending connects by itself now that the pc is gone;
            // a pause the talk put off, applied above (stopForPause()), marked the socket closed
            if (this.wsState !== WebSocket.CLOSED && !this.ws && !this.reconnectTID) this.onconnect();
        } else if (pc && this.pcState === WebSocket.OPEN) {
            // WebRTC won (pinned in UPSTREAM_CONTRACT) while the reconnect that would have asked for mjpeg was still
            // waiting for the pc to go. Nothing else clears the flag while the card stays visible and unpaused, so
            // losing that WebRTC later would reconnect to mjpeg alone instead of the stream's own modes
            this.mjpegNext = false;
        }
    }

    /**
     * Replaces upstream (same steps) so the playlist goes through playHlsPlaylist(): upstream hands it to the
     * browser's own HLS, which Chromium also claims since v14x yet refuses for a `data:` playlist like this one,
     * so upstream's go2rtc HLS never plays there. The base URL comes from hlsBaseURL(), and the codecs of an HLS
     * offered to MediaSource (onopen) are the ones MediaSource takes.
     */
    onhls() {
        this.onmessage['hls'] = msg => {
            if (msg.type !== 'hls') return;

            const playlist = msg.value.replace('hls/', this.hlsBaseURL());
            this.playHlsPlaylist('data:application/vnd.apple.mpegurl;base64,' + btoa(playlist));
        };

        const MediaSource = window.ManagedMediaSource || window.MediaSource;
        const isSupported = this.mseHls
            ? type => MediaSource.isTypeSupported(type)
            : type => this.video.canPlayType(type);
        this.send({type: 'hls', value: this.codecs(isSupported)});
    }

    /**
     * Replaces upstream (same steps) without its `this.video.controls = false`: upstream turns the element's own
     * controls off on every frame it draws into the poster, and nothing turns them on again. Whether the element
     * shows them is the embedder's choice (the card's `ui`): with `ui: false` they are the card's only controls,
     * and they stayed off for good, also on the video of a mode that plays after it (WebRTC winning over mp4) and
     * of the next connect. Only JPEGs reach the poster: the fallback from MSE or mp4 (fallBackFromMse(),
     * fallBackFromPoster()) shares the socket with go2rtc's MSE or mp4 consumer. A first JPEG that never comes
     * ends mjpeg (watchPosterMedia()).
     */
    onmjpeg() {
        let framed = false;
        const ondata = this.ondata = data => {
            // a JPEG starts with its SOI marker: a fallback from MSE or mp4 shares the socket with go2rtc's consumer
            // of that mode, whose data comes once its source sends a key frame (fallBackFromMse(),
            // fallBackFromPoster())
            const head = new Uint8Array(data, 0, Math.min(2, data.byteLength));
            if (head[0] !== 0xFF || head[1] !== 0xD8) return;
            framed = true;
            this.video.poster = 'data:image/jpeg;base64,' + VideoRTC.btoa(data);
        };
        this.watchPosterMedia('mjpeg', ['mjpeg'], ondata, () => framed);

        this.send({type: 'mjpeg'});
    }

    /**
     * Replaces upstream (same steps) without its `this.video.controls = false`, as onmjpeg(). The helper video
     * only decodes go2rtc's chunks into the poster: it is never shown, and the user's pause stops its chunks with
     * the socket (stopForPause()). Unlike upstream, a chunk still decoding as its socket goes (a stream switch, a
     * pause, WebRTC winning) or as mp4 is out (fallBackFromPoster()) draws nothing: its frame would land after the
     * switch took the old stream's frame out of the poster (the card's dropOtherStreamFrame()), and stay there till
     * the new stream's first, or over the error or the mjpeg fallback that followed. A first frame that never comes
     * ends mp4 (watchPosterMedia()).
     */
    onmp4() {
        /** @type {HTMLCanvasElement} **/
        const canvas = document.createElement('canvas');
        /** @type {CanvasRenderingContext2D} */
        let context;

        /** @type {HTMLVideoElement} */
        const video2 = document.createElement('video');
        video2.autoplay = true;
        video2.playsInline = true;
        video2.muted = true;

        const ws = this.ws;
        let framed = false;
        video2.addEventListener('loadeddata', () => {
            if (this.ws !== ws || this.ondata !== ondata) return;
            if (!context) {
                canvas.width = video2.videoWidth;
                canvas.height = video2.videoHeight;
                context = canvas.getContext('2d');
            }

            context.drawImage(video2, 0, 0, canvas.width, canvas.height);

            framed = true;
            this.video.poster = canvas.toDataURL('image/jpeg');
        });

        const ondata = this.ondata = data => {
            video2.src = 'data:video/mp4;base64,' + VideoRTC.btoa(data);
        };
        // go2rtc v1.7.0 and later answer the mp4 request as they answer MSE's, with a message of type 'mse'
        // (pinned in UPSTREAM_CONTRACT: upstream asks one socket for only one of the two); go2rtc before v1.7.0
        // answered it with a message of type 'mp4'
        this.watchPosterMedia('mp4', ['mse', 'mp4'], ondata, () => framed);

        this.send({type: 'mp4', value: this.codecs(type => this.video.canPlayType(type))});
    }

    /**
     * go2rtc's mjpeg or mp4 whose first frame never comes: upstream draws each one into the poster as it comes and
     * waits for the first for good ("loading", or the mode's badge over no picture, with go2rtc's consumer held): a
     * source that sends nothing, a transcoder that never starts, mp4 chunks the browser cannot decode. As
     * watchMseMedia() for MSE, the wait is armed on go2rtc's answer to the request (a request go2rtc has yet to
     * answer is left to go2rtc: it answers once its source has started, or sends the request's error), whether the
     * mode came first or as upstream's mjpeg fallback. MEDIA_START_TIMEOUT later, with no frame drawn, the mode is out
     * (fallBackFromPoster()). Spared: a frame that came, a socket gone or closing (the user's pause, a hidden tab's
     * or a removed element's stop, a stream switch, a final error, WebRTC that won: onpcvideo() closes it), a mode
     * another one replaced (this.ondata no longer its handler: the mjpeg fallback that followed mp4). Checked again
     * later while the user's pause holds on an open socket (a talk spares it) or the element is not `visible` (a
     * hidden tab or a scroll out of view whose stop is still to come): the stream is not to blame for no picture.
     * @param {string} mode 'mjpeg' or 'mp4'
     * @param {string[]} answers the types of go2rtc's answer to the mode's request
     * @param {Function} ondata the mode's handler of go2rtc's binary data, this.ondata while the mode is on
     * @param {function(): boolean} framed whether the mode has drawn a frame into the poster
     */
    watchPosterMedia(mode, answers, ondata, framed) {
        const ws = this.ws;
        const check = () => {
            if (!ws || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
            if (this.ondata !== ondata || framed()) return;
            if (this.userPaused || !this.visible) {
                setTimeout(check, this.MEDIA_START_TIMEOUT);
                return;
            }
            this.fallBackFromPoster(mode);
        };
        let armed = false;
        // a key of its own: upstream's mjpeg fallback handler holds 'mjpeg' (startMjpegFallback() deletes it)
        this.onmessage[`${mode}/answer`] = msg => {
            if (!answers.includes(msg.type) || armed) return;
            armed = true;
            setTimeout(check, this.MEDIA_START_TIMEOUT);
        };
    }

    /**
     * go2rtc's mjpeg or mp4 brought no frame (watchPosterMedia()): its data is dropped (go2rtc's consumer lives as
     * long as the socket, and a frame that comes late would land over what replaced it), upstream's mjpeg fallback
     * starts where mp4 was the first mode (startMjpegFallback(), as on go2rtc's error of mp4), and onposterfail()
     * tells the subclass. mjpeg is the last fallback: nothing follows it.
     * @param {string} mode 'mjpeg' or 'mp4'
     */
    fallBackFromPoster(mode) {
        this.ondata = null;
        if (mode === 'mp4') this.startMjpegFallback('mp4');
        this.onposterfail(mode);
    }

    /**
     * Called when go2rtc's mjpeg or mp4 is out while its WebSocket stays open: it drew no frame MEDIA_START_TIMEOUT
     * after go2rtc's answer (watchPosterMedia()). The other modes of the socket (WebRTC still connecting), or the
     * mjpeg fallback just started after mp4, may still play; where none is left, nothing will.
     * @param {string} mode 'mjpeg' or 'mp4'
     */
    onposterfail(mode) {
    }

    /**
     * go2rtc's HTTP address for its HLS files: the WebSocket URL with an http(s) scheme, cut before its `/ws`
     * path segment (the query goes too), as upstream builds it. Upstream cuts at the first '/ws' in the whole
     * string, which also matches a host name starting with `ws` (wss://wshome.example.com/...).
     * @returns {string} ending in `/hls/`
     */
    hlsBaseURL() {
        const url = new URL(this.wsURL);
        url.protocol = url.protocol === 'wss:' || url.protocol === 'https:' ? 'https:' : 'http:';
        const at = url.pathname.search(/\/ws(?:\/|$)/);
        if (at >= 0) url.pathname = url.pathname.substring(0, at);
        url.search = '';
        url.hash = '';
        return url.href.replace(/\/$/, '') + '/hls/';
    }

    /**
     * Play go2rtc's HLS playlist: upstream's way, the browser's own HLS. Override to play it otherwise.
     * @param {string} src the master playlist as a `data:` URL; its variant URL is absolute (go2rtc's server)
     */
    playHlsPlaylist(src) {
        this.video.src = src;
        this.play();
    }

    /**
     * Called when the element left the DOM (after DISCONNECT_TIMEOUT), not on a hidden tab.
     */
    onsuspend() {
    }

    /**
     * Called when an initialised element is attached to the DOM again.
     */
    onresume() {
    }

    /**
     * Called whenever the microphone starts or stops, including on disconnect.
     * @param {boolean} active
     */
    onmicchange(active) {
    }

    /**
     * Stop talking: end the track and detach it from the sender. Idempotent.
     */
    stopMicrophone() {
        const track = this.micTrack;
        const stream = this.micStream;
        this.micTrack = null;
        this.micStream = null;

        if (track) {
            try { track.stop(); } catch (e) {}
        }
        if (stream) {
            try { stream.getTracks().forEach(t => t.stop()); } catch (e) {}
        }
        if (this.micSender && this.pc && this.pc.signalingState !== 'closed') {
            this.micSender.replaceTrack(null).catch(() => {});
        }

        this.onmicchange(false);
    }

    /**
     * Upstream dropped `pc` and stopped its senders' tracks (onwebrtc()'s listener, onpcvideo()): a talk over it has
     * lost its track with no 'ended' event, which only the track's source fires, so nothing else would end it. It
     * ends as the user's end of it does: the microphone is released (onmicchange(false)) and a pause the talk put off
     * stops the stream now (stopForPause()). Only where the talk's sender is on that connection.
     * @param {RTCPeerConnection} pc the connection upstream dropped
     */
    endDroppedTalk(pc) {
        const sender = this.micSender;
        // a closed connection still lists its transceivers
        if (!sender || !pc.getTransceivers().some(tr => tr.sender === sender)) return;
        const talked = !!this.micTrack;
        this.stopMicrophone();
        this.micSender = null;
        if (talked) this.stopForPause();
    }

    /**
     * Pause the stream while the page is hidden (visibilityCheck) or the element
     * is scrolled out of view (visibilityThreshold), as upstream does. Idempotent.
     */
    bindObservers() {
        if (this.background) return;

        if (!this.visibilityHandler && 'hidden' in document && this.visibilityCheck) {
            this.visibilityHandler = () => {
                if (document.hidden) {
                    this.disconnectedCallback();
                } else if (this.visible) {
                    // not for an element the IntersectionObserver reports out of view, or has yet to report on
                    // (created in a hidden tab): upstream would start it there, and only a crossing of the
                    // threshold would stop it again. That report starts it once it is in view
                    this.connectedCallback();
                }
            };
            document.addEventListener('visibilitychange', this.visibilityHandler);
        }

        if (!this.intersectionObserver && 'IntersectionObserver' in window && this.visibilityThreshold) {
            this.intersectionObserver = new IntersectionObserver(entries => {
                entries.forEach(entry => {
                    // the observer reports only on threshold crossings: remember the state for `visible`
                    this.intersecting = entry.isIntersecting;
                    if (!entry.isIntersecting) {
                        this.disconnectedCallback();
                    } else if (this.isConnected) {
                        this.connectedCallback();
                    }
                });
            }, {threshold: this.visibilityThreshold});
            this.intersectionObserver.observe(this);
        }
    }

    /**
     * Remove what bindObservers() installed, so a removed element is not kept
     * alive by the document or the observer. Idempotent.
     */
    unbindObservers() {
        if (this.visibilityHandler) {
            document.removeEventListener('visibilitychange', this.visibilityHandler);
            this.visibilityHandler = null;
        }
        if (this.intersectionObserver) {
            this.intersectionObserver.disconnect();
            this.intersectionObserver = null;
            this.intersecting = false;
        }
    }
}
