/**
 * IframeEmbed - the provider's own embedded player for `iframe` streams (straight from the provider's server: no
 * go2rtc, no WebSocket), with the window 'message' listener that lives exactly as long as the frame, and a muted
 * autoplay handshake for players with a postMessage API.
 */

// Rutube's embed API (rutube.ru/info/embed): messages from and commands to this origin only
const RUTUBE_ORIGIN = 'https://rutube.ru';
// `ready` comes before the stream is known and a play sent then can be lost, so it is repeated on the later steps.
// `ready` comes once per player document, so it also starts the handshake anew
const RUTUBE_AUTOPLAY_STEPS = ['player:ready', 'player:playOptionsLoaded', 'player:canPlay'];
// ...but only this many times: a player that never starts must not be pestered for ever
const RUTUBE_AUTOPLAY_TRIES = 5;
// YouTube's embedded player refuses to play without a Referer (error 153, required since July 2025) and accepts no
// substitute: the `origin` and `widget_referrer` parameters, youtube-nocookie.com and a relay page on another origin
// do not help (Chrome still reports the dashboard's origin to the player through location.ancestorOrigins). So these
// hosts get the dashboard's origin (scheme, host and port; never the path); every other provider gets nothing
const REFERRER_ORIGIN_HOSTS = ['youtube.com', 'youtube-nocookie.com'];

/**
 * The frame's referrer policy for a provider address: the dashboard's origin only for providers that do not play
 * without one, no referrer for all others.
 * @param {string} src an https: address (checked by isHttpsUrl)
 * @returns {string} a referrerPolicy value
 */
export const referrerPolicyFor = src => {
    const host = new URL(src).hostname;
    return REFERRER_ORIGIN_HOSTS.some(h => host === h || host.endsWith('.' + h))
        ? 'strict-origin-when-cross-origin' : 'no-referrer';
};

/**
 * Whether a configured frame address may be loaded: an absolute `https:` URL only. A `javascript:` address
 * would run with Home Assistant's origin, and the providers embed over https anyway.
 * @param {*} value anything from the config; only a string can pass
 * @returns {boolean}
 */
export const isHttpsUrl = value => {
    // a non-string (a YAML list typo) is refused rather than coerced: show() compares it with the frame's src
    // attribute, and a never-equal value would reload the provider's player on every connect
    if (typeof value !== 'string') return false;
    try {
        return new URL(value).protocol === 'https:';
    } catch (e) {
        return false;
    }
};

export class IframeEmbed {
    /** @type {?HTMLIFrameElement} */
    #frame = null;
    /** @type {?AbortController} removes the window 'message' listener together with the frame */
    #messages = null;
    /** @type {?{tries: number, started: boolean}} Rutube autoplay handshake of the current address */
    #autoplay = null;

    /** @returns {boolean} true while a frame is shown */
    get active() {
        return !!this.#frame;
    }

    /**
     * Show the provider's player over the video area, or point the shown one at another address.
     * @param {HTMLElement} container element the frame fills (`.player`)
     * @param {string} src
     * @param {string} title the frame's accessible name (see setTitle)
     * @returns {boolean} false when the address is not https: (nothing is shown then)
     */
    show(container, src, title) {
        if (!isHttpsUrl(src)) {
            this.hide();
            return false;
        }
        let frame = this.#frame;
        if (!frame || frame.parentNode !== container) {
            this.hide();
            frame = this.#frame = document.createElement('iframe');
            frame.className = 'embed';
            frame.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
            frame.allowFullscreen = true;
            this.#messages = new AbortController();
            window.addEventListener('message', ev => this.#onMessage(ev), {signal: this.#messages.signal});
            container.appendChild(frame);
        }
        this.setTitle(title);
        if (frame.getAttribute('src') !== src) {
            // another video: its player starts from scratch, and so does the handshake
            this.#autoplay = {tries: 0, started: false};
            // the frontend's `<meta name="referrer" content="same-origin">` sends a cross-origin frame no referrer;
            // the frame's own policy overrides it either way, so the dashboard's address reaches only a provider
            // that cannot play without it (see referrerPolicyFor). Set before src: the policy applies to the
            // navigation, and a reused frame may switch providers
            frame.referrerPolicy = referrerPolicyFor(src);
            frame.src = src;
        }
        return true;
    }

    /**
     * Name the frame for screen readers, which announce a frame by its title (the provider's document is
     * another origin's, and may not even have one). No-op without a frame.
     * @param {string} title
     */
    setTitle(title) {
        if (this.#frame) this.#frame.title = title;
    }

    /** Remove the frame, so the provider's player stops downloading, and its message listener. Idempotent. */
    hide() {
        if (this.#frame) {
            this.#frame.remove();
            this.#frame = null;
        }
        if (this.#messages) {
            this.#messages.abort();
            this.#messages = null;
        }
        this.#autoplay = null;
    }

    /**
     * Start the provider's player by itself where it has a postMessage API: muted, so a browser lets it play
     * without a tap inside the frame (iOS gives a tap on our stream button no rights in another origin).
     * Rutube: starts desktop browsers; on iOS the player gets the commands but does not start (no state change
     * at all), most likely because WebKit wants a tap inside the frame itself.
     * @param {MessageEvent} ev
     */
    #onMessage(ev) {
        const frame = this.#frame;
        const state = this.#autoplay;
        if (!frame || !state || ev.source !== frame.contentWindow || ev.origin !== RUTUBE_ORIGIN) return;
        if (typeof ev.data !== 'string') return;
        let msg;
        try {
            msg = JSON.parse(ev.data);
        } catch (e) {
            return;
        }
        if (!msg) return;
        // a fresh player document: the frame reloads with the same address when the card is moved in the DOM
        // (masonry columns), and moving an iframe starts its player anew, stopped
        if (msg.type === 'player:ready') {
            state.tries = 0;
            state.started = false;
        }
        // once the player has played, a later stop is the user's pause (or the end): a repeated `canPlay`
        // after it (e.g. a seek) must not start it again
        if (msg.type === 'player:changeState' && msg.data &&
            (msg.data.isPlaying === true || msg.data.state === 'playing')) {
            state.started = true;
        }
        if (state.started || state.tries >= RUTUBE_AUTOPLAY_TRIES || !RUTUBE_AUTOPLAY_STEPS.includes(msg.type)) return;
        state.tries++;
        for (const type of ['player:mute', 'player:play']) {
            frame.contentWindow.postMessage(JSON.stringify({type, data: {}}), ev.origin);
        }
    }
}
