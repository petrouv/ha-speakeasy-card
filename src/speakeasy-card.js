/**
 * Speakeasy - doorbell, intercom and camera card for Home Assistant.
 *
 * Based on WebRTC Camera by AlexxIT (https://github.com/AlexxIT/WebRTC, MIT).
 * Layout needs CSS container queries and color-mix(): Chrome 111+, Safari 16.2+, Firefox 113+.
 */
import {VideoRTCExt} from './video-rtc-ext.js';
import {DigitalPTZ} from '../vendor/digital-ptz.js';
import {HLS_ENGINES, HlsPlayer, IS_CHROMIUM, isPlaylistUrl} from './hls-player.js';
import {IframeEmbed, isHttpsUrl} from './iframe-embed.js';

const VERSION = '0.4.1';

/**
 * UI strings. English is the fallback; the language follows the Home Assistant
 * user profile (hass.locale.language), then the browser.
 */
const STRINGS = {
    en: {
        talk: 'Talk',
        listen: 'Listen',
        connecting: 'Connecting…',
        quality: 'Quality',
        play: 'Pause / Play',
        volume: 'Sound',
        actionFailed: 'Action failed',
        reconnect: 'Reload stream',
        screenshot: 'Snapshot',
        info: 'Stream info',
        pip: 'Picture-in-picture',
        fullscreen: 'Fullscreen',
        more: 'More',
        statsHint: 'Stream stats (tap to hide)',
        videoPlayer: 'Video player',
        noData: 'No data',
        micNoHttps: 'Microphone unavailable: browsers allow microphone access only over HTTPS.',
        micUnsupported: 'Microphone unavailable: the browser does not support getUserMedia or it is blocked by settings.',
        micNotConnected: 'The WebRTC stream is not connected yet. Wait for the video (RTC mode) and try again.',
        micPaused: 'The stream is paused: press play to talk',
        micNoChannel: 'This session has no audio channel for the microphone. Add `microphone` to the `media` option.',
        micNoBackchannel: 'The server does not accept microphone audio: the camera or go2rtc has no audio backchannel for this stream.',
        micNoTrack: 'The captured stream has no audio track',
        micReconnected: 'The connection was re-established, please try again',
        micDenied: 'Microphone access denied. Allow the microphone for Home Assistant in the browser or companion app settings.',
        micNotFound: 'No microphone found on this device.',
        micFailed: 'Failed to start the microphone: ',
        preset: 'Preset',
        noPresets: 'No presets',
        cameraControls: 'Camera controls',
        ptz_left: 'Left',
        ptz_up: 'Up',
        ptz_down: 'Down',
        ptz_right: 'Right',
        ptz_zoom_in: 'Zoom in',
        ptz_zoom_out: 'Zoom out',
        ptz_home: 'Home',
        record: 'Record',
        recordStop: 'Stop recording',
        recordStarting: 'Starting recording…',
        recordSaving: 'Saving the recording…',
        recordStartLost: 'Connection lost while starting. If the recording started, the card shows it once reconnected',
        recordStartOffline: 'Recording not started: no connection to Home Assistant; try again',
        recordStopLost: 'Connection lost while saving. If the file is saved, it will be in Media',
        recordStopOffline: 'Recording not stopped: no connection to Home Assistant; try again',
        recordSaved: 'Recording saved: ',
        recordWhere: 'Find it in Media → ',
        recordFailed: 'Recording failed: ',
        recordNoData: 'Recording failed: the file could not be saved',
        recordDataKept: 'Recording not saved yet: its data is kept, and saving is tried again when Home Assistant restarts or the integration reloads, if the recordings folder is unchanged',
        recordNotLoaded: 'Recording is unavailable: the Speakeasy integration is not loaded right now, e.g. while Home Assistant starts or the integration reloads; try again shortly',
        recordDiskLow: 'Recording is unavailable: not enough free disk space',
        recordNoStream: 'Recording failed: go2rtc cannot open the stream. ',
        recordCameraAsleep: 'Recording failed: the camera did not answer. It may be asleep or offline; try again',
        recordStartStopped: 'Recording not started: it was stopped, or Home Assistant was stopping, before the camera sent data',
        recordNoMediaDir: 'Recording is unavailable: Home Assistant has no local media folder',
        recordWrongServer: 'Recording is unavailable: this card\'s server is not the go2rtc address set in the Speakeasy integration',
        recordFolderNotWritable: 'Recording failed: cannot write to the recordings folder. ',
        recordEnded_disk_low: 'Recording stopped: not enough free disk space',
        recordEnded_stalled: 'Recording stopped: the camera stopped sending data',
        recordEnded_stream_ended: 'Recording stopped: the stream ended',
        recordEnded_error: 'Recording stopped because of an error',
        recordEnded_shutdown: 'Recording stopped: Home Assistant stopped or restarted, or the Speakeasy integration was reloaded, disabled or removed',
        recordEndedUnseen: 'The recording ended while the connection was down. If it was saved, the file is in Media',
        recordAlreadyEnded: 'The recording had already ended. If it was saved, the file is in Media',
        hlsError: 'HLS error',
        hlsUnsupported: 'HLS is not supported in this browser',
        modeUnsupported: 'This browser cannot play the stream\'s mode',
        hlsNoPicture: 'HLS: no picture',
        hlsBlocked: 'Stream blocked for this page (no CORS?); Safari / iOS may play it',
        hlsJsLoad: 'hls.js did not load',
        iframeNotHttps: 'The `iframe` address must be an https:// URL',
        loading: 'Loading',
        error: 'error',
        unableToConnect: 'unable to connect',
        videoError: 'Video error',
        webrtcFailed: 'WebRTC connection failed',
        webrtcNoMedia: 'WebRTC connected, but no video or audio arrived',
        mseNoMedia: 'MSE started, but no video or audio arrived',
        mjpegNoMedia: 'MJPEG started, but no picture arrived',
        mp4NoMedia: 'MP4 started, but no picture arrived',
        mseCodecRefused: 'The browser cannot play these MSE codecs',
        signRetry: 'Home Assistant is unavailable, retrying',
        paused: 'Paused',
        screenshotBlocked: 'Snapshot unavailable: the browser does not let the card save this stream\'s picture',
        snapshotFrom: 'Snapshot from stream ',
        snapshotDenied: 'Snapshot unavailable: your user may not get a frame of this stream from the server',
        snapshotTimeout: 'Snapshot unavailable: the server sent no frame within 30 s',
        snapshotNoFrame: 'Snapshot unavailable: no frame to save yet',
    },
    ru: {
        talk: 'Говорить',
        listen: 'Слушать',
        connecting: 'Подключение…',
        quality: 'Качество',
        play: 'Пауза / Воспроизведение',
        volume: 'Звук',
        actionFailed: 'Не удалось выполнить',
        reconnect: 'Перезагрузить поток',
        screenshot: 'Снимок',
        info: 'Информация о потоке',
        pip: 'Картинка в картинке',
        fullscreen: 'Полный экран',
        more: 'Ещё',
        statsHint: 'Статистика потока (нажмите, чтобы скрыть)',
        videoPlayer: 'Видеоплеер',
        noData: 'Нет данных',
        micNoHttps: 'Микрофон недоступен: браузер разрешает доступ к микрофону только по HTTPS.',
        micUnsupported: 'Микрофон недоступен: браузер не поддерживает getUserMedia или он заблокирован настройками.',
        micNotConnected: 'Поток WebRTC ещё не подключён. Дождитесь появления видео (режим RTC) и повторите.',
        micPaused: 'Поток на паузе: нажмите воспроизведение, чтобы говорить',
        micNoChannel: 'В текущей сессии нет аудиоканала для микрофона. Добавьте `microphone` в параметр `media`.',
        micNoBackchannel: 'Сервер не принимает звук с микрофона: камера или go2rtc не поддерживают обратный аудиоканал для этого потока.',
        micNoTrack: 'В полученном потоке нет аудиодорожки',
        micReconnected: 'Соединение было переподключено, попробуйте ещё раз',
        micDenied: 'Доступ к микрофону запрещён. Разрешите микрофон для Home Assistant в настройках браузера или мобильного приложения.',
        micNotFound: 'Микрофон не найден на этом устройстве.',
        micFailed: 'Ошибка включения микрофона: ',
        preset: 'Пресет',
        noPresets: 'Нет пресетов',
        cameraControls: 'Управление камерой',
        ptz_left: 'Влево',
        ptz_up: 'Вверх',
        ptz_down: 'Вниз',
        ptz_right: 'Вправо',
        ptz_zoom_in: 'Приблизить',
        ptz_zoom_out: 'Отдалить',
        ptz_home: 'Домой',
        record: 'Запись',
        recordStop: 'Остановить запись',
        recordStarting: 'Запуск записи…',
        recordSaving: 'Сохранение записи…',
        recordStartLost: 'Связь прервалась во время запуска. Если запись началась, карточка покажет её после переподключения',
        recordStartOffline: 'Запись не начата: нет связи с Home Assistant; попробуйте ещё раз',
        recordStopLost: 'Связь прервалась во время сохранения. Если файл сохранится, он будет в Медиа',
        recordStopOffline: 'Запись не остановлена: нет связи с Home Assistant; попробуйте ещё раз',
        recordSaved: 'Запись сохранена: ',
        recordWhere: 'Файл в Медиа → ',
        recordFailed: 'Не удалось записать: ',
        recordNoData: 'Не удалось записать: файл не сохранился',
        recordDataKept: 'Запись пока не сохранена: данные остались, сохранение повторится при перезапуске Home Assistant или перезагрузке интеграции, если папка записей не изменится',
        recordNotLoaded: 'Запись недоступна: интеграция Speakeasy сейчас не загружена, например пока Home Assistant запускается или интеграция перезагружается; попробуйте ещё раз чуть позже',
        recordDiskLow: 'Запись недоступна: мало свободного места на диске',
        recordNoStream: 'Не удалось записать: go2rtc не открывает поток. ',
        recordCameraAsleep: 'Не удалось записать: камера не ответила. Возможно, она спит или недоступна; попробуйте ещё раз',
        recordStartStopped: 'Запись не начата: её остановили или Home Assistant останавливался до того, как камера прислала данные',
        recordNoMediaDir: 'Запись недоступна: в Home Assistant нет локальной папки «Медиа»',
        recordWrongServer: 'Запись недоступна: server этой карточки не совпадает с адресом go2rtc в настройках интеграции Speakeasy',
        recordFolderNotWritable: 'Не удалось записать: нет доступа на запись в папку записей. ',
        recordEnded_disk_low: 'Запись остановлена: мало свободного места на диске',
        recordEnded_stalled: 'Запись остановлена: камера перестала присылать данные',
        recordEnded_stream_ended: 'Запись остановлена: поток закончился',
        recordEnded_error: 'Запись остановлена из-за ошибки',
        recordEnded_shutdown: 'Запись остановлена: Home Assistant остановился или перезапустился, либо интеграцию Speakeasy перезагрузили, отключили или удалили',
        recordEndedUnseen: 'Запись завершилась, пока не было связи. Если файл сохранился, он в Медиа',
        recordAlreadyEnded: 'Запись уже завершилась. Если файл сохранился, он в Медиа',
        hlsError: 'Ошибка HLS',
        hlsUnsupported: 'Браузер не поддерживает HLS',
        modeUnsupported: 'Браузер не может воспроизвести режим потока',
        hlsNoPicture: 'HLS: нет изображения',
        hlsBlocked: 'Поток закрыт для этой страницы (нет CORS?); в Safari / iOS он может воспроизводиться',
        hlsJsLoad: 'Не удалось загрузить hls.js',
        iframeNotHttps: 'Адрес `iframe` должен начинаться с https://',
        loading: 'Загрузка',
        error: 'ошибка',
        unableToConnect: 'не удалось подключиться',
        videoError: 'Ошибка видео',
        webrtcFailed: 'не удалось установить соединение WebRTC',
        webrtcNoMedia: 'WebRTC подключился, но ни видео, ни звук не пришли',
        mseNoMedia: 'MSE запущен, но ни видео, ни звук не пришли',
        mjpegNoMedia: 'MJPEG запущен, но кадр не пришёл',
        mp4NoMedia: 'MP4 запущен, но кадр не пришёл',
        mseCodecRefused: 'Браузер не может воспроизвести эти кодеки MSE',
        signRetry: 'Home Assistant недоступен, повторная попытка',
        paused: 'Пауза',
        screenshotBlocked: 'Снимок недоступен: браузер не даёт карточке сохранить кадр этого потока',
        snapshotFrom: 'Снимок с потока ',
        snapshotDenied: 'Снимок недоступен: у вашего пользователя нет прав получить кадр этого потока с сервера',
        snapshotTimeout: 'Снимок недоступен: сервер не прислал кадр за 30 с',
        snapshotNoFrame: 'Снимок недоступен: кадра пока нет',
    },
};

/** Default quality labels for streams without an explicit `name`. */
const DEFAULT_STREAM_LABELS = ['HD', 'SD', 'LD'];

/** Default card mode: an intercom needs talkback, and talkback works only over WebRTC. */
const DEFAULT_MODE = 'webrtc';

/**
 * Badge of an `hls` stream by the engine that plays it: it names the engine (an issue report needs it, and the
 * stats panel shows the badge), and it differs from go2rtc's `mode: hls`, whose badge stays 'HLS' (its stats
 * name the engine instead).
 */
const HLS_BADGES = {native: 'NATIVE HLS', hlsjs: 'HLS.JS'};

/**
 * Badges of states with no <video> playback to wait for: an error, a poster only (IMG), go2rtc's mjpeg / mp4
 * (frames drawn into the poster, never a 'playing'), a provider frame and a load the user's pause stopped
 * (stopForPause). They end the loading spinner.
 */
const SPINNERLESS_MODES = ['error', 'IMG', 'MJPEG', 'MP4', 'IFRAME', 'paused'];

/**
 * Toolbar actions that act on the card's own <video>: a provider frame has its own controls instead. Snapshot
 * stays usable over a frame when the card has a go2rtc stream to take a frame from on the server
 * (unavailableTools).
 */
const VIDEO_TOOLS = ['play', 'volume', 'screenshot', 'info', 'pip', 'fullscreen'];

/**
 * How long (ms) a snapshot waits for a frame from the server (serverFrame), the signature included: the WebRTC
 * Camera integration has taken up to 24 s to answer, waking a camera that sleeps. Overridable per card
 * (`SNAPSHOT_TIMEOUT`), like upstream's RECONNECT_TIMEOUT.
 */
const SNAPSHOT_TIMEOUT = 30000;

/**
 * How long (ms) the blob: URL of a saved file lives after its download's click (downloadBlob). The companion app on
 * Android fetches it asynchronously after the click (Home Assistant's own frontend waits 10 s there); a revoke
 * before that would leave an empty file, a later one only holds the picture's memory a while longer.
 */
const DOWNLOAD_URL_LIFETIME = 60000;

/**
 * Default `media`: VideoRTC's own default, fixed here because this.media later holds the current stream's value,
 * which must not become the default of the next setConfig.
 */
const DEFAULT_MEDIA = 'video,audio';

/**
 * How far (s) an hls.js playhead may trail hls.js's live position on a return to view before it is moved there:
 * a smaller gap is ordinary drift, and a seek for it would only flash the spinner.
 */
const HLS_RESUME_SLACK = 1;

/**
 * First delay (ms) before `auth/sign_path` is asked again after it failed; each further failure doubles it, up to
 * upstream's RECONNECT_TIMEOUT (see scheduleSignRetry).
 */
const SIGN_RETRY_FIRST = 1000;

/** Default video aspect ratio as a CSS `aspect-ratio` value. */
const DEFAULT_ASPECT_RATIO = '16 / 9';

/**
 * YAML 1.1 parses unquoted `16:9` as a base-60 number (16 * 60 + 9 = 969),
 * so map the common ones back to their ratios.
 */
const SEXAGESIMAL_RATIOS = {969: '16 / 9', 184: '3 / 4', 243: '4 / 3', 61: '1 / 1'};

/**
 * Convert `aspect_ratio` config values ('16:9', '16/9', '1920x1080', 1.5)
 * into a CSS `aspect-ratio` value. Anything unparsable falls back to the default.
 * @param {string|number} value
 * @return {string}
 */
const parseAspectRatio = value => {
    if (value === undefined || value === null || value === '') return DEFAULT_ASPECT_RATIO;
    if (typeof value === 'number') {
        if (SEXAGESIMAL_RATIOS[value]) return SEXAGESIMAL_RATIOS[value];
        return value > 0 ? String(value) : DEFAULT_ASPECT_RATIO;
    }
    const parts = String(value).trim().toLowerCase().split(/\s*[:/x]\s*/);
    const nums = parts.map(Number);
    if (nums.some(n => !(n > 0))) return DEFAULT_ASPECT_RATIO;
    if (nums.length === 1) return String(nums[0]);
    if (nums.length === 2) return `${nums[0]} / ${nums[1]}`;
    return DEFAULT_ASPECT_RATIO;
};

/** Tools of the control bar, in display order. `tools` selects a subset. */
/** Entities a chip runs instead of toggling: domain -> [service domain, service]. */
const ACTION_SERVICES = {
    script: ['script', 'turn_on'],
    button: ['button', 'press'],
    input_button: ['input_button', 'press'],
    scene: ['scene', 'turn_on'],
};

const ALL_TOOLS = ['play', 'volume', 'reconnect', 'screenshot', 'record', 'info', 'pip', 'fullscreen'];

/**
 * Tools that move into the "more" menu when the bar is too narrow, least needed first.
 * The camera panel toggle is left out on purpose: it opens talk, PTZ and presets, too much to
 * hide behind "more", so it always stays in the row (and "more" itself is never a candidate).
 */
const OVERFLOW_ORDER = ['info', 'pip', 'reconnect', 'screenshot', 'play', 'volume', 'record', 'fullscreen'];

/** Control bar geometry the layout is computed from; the CSS below is built from these values. */
const BAR = {button: 40, toolGap: 2, groupGap: 8, primaryGap: 10};

/** Version of the Speakeasy integration protocol the card speaks (`speakeasy/info`). */
const RECORD_PROTOCOL = 1;

/** Toolbar look of the record button per state: icon and label key. */
const RECORD_STATES = {
    idle: ['mdi:record-circle-outline', 'record'],
    starting: ['mdi:record-circle-outline', 'recordStarting'],
    recording: ['mdi:record', 'recordStop'],
    saving: ['mdi:content-save-outline', 'recordSaving'],
};

/**
 * Reasons a recording ends without a Stop that the user should hear about. 'shutdown' (HA stopping,
 * the entry unloading) too: on a reload nothing else on the page says why the recording ended.
 */
const RECORD_END_REASONS = ['disk_low', 'stalled', 'stream_ended', 'error', 'shutdown'];

/**
 * Stop errors that tell how the recording ended, as notices. Already over, and Stop may have beaten
 * the reconnect `list`, which then no longer tells about it: not_found, stopped elsewhere or ended
 * while the card was offline; unknown_command, a restarted HA has not loaded the integration (yet);
 * not_configured, no loaded entry, and an unload stops every recording. no_data and data_kept: the
 * `failed` event, on this card or another of this source, has usually told it already.
 */
const STOP_ERROR_NOTICES = new Map([
    ['not_found', 'recordAlreadyEnded'],
    ['unknown_command', 'recordAlreadyEnded'],
    ['not_configured', 'recordAlreadyEnded'],
    ['no_data', 'recordNoData'],
    ['data_kept', 'recordDataKept'],
]);

/** True for home-assistant-js-websocket's ERR_CONNECTION_LOST, bare or wrapped in an error result. */
const isConnectionLost = err => err === 3 || !!(err && err.error && err.error.code === 3);

/**
 * Recordings whose ending this page has told, by id: one ending, one notice. Every card of a source
 * hears the same event (HA would show the same toast once per card), and a stop's reply, an event
 * and a reconnect `list` may each tell the same ending, in different words; the first wins. Only the
 * latest RECORD_NOTICES_KEPT are kept, oldest out first: a page left open for months must not grow,
 * and an ending is told within moments, long before that many newer ones come.
 */
const recordNoticesTold = new Set();
const RECORD_NOTICES_KEPT = 200;

/**
 * Why recordings now saving ended, by id, held from the stopping a card of their source heard
 * until their stopped or failed, so a save that fails gives one notice, not two. Per page, not per
 * card: a card removed or re-added meanwhile (another view, a closed popup) must not lose it, so
 * whichever card hears the outcome tells it, and a `list` without the recording tells it too.
 * Held with the camera's name as that card calls it: {reason, name}.
 */
const recordEndsUntold = new Map();

/** Cards following the recordings; when the last one stops, nothing would hear the held outcomes. */
const recordFollowers = new Set();

/** `speakeasy/info` per Home Assistant connection, so many cards make one call: {promise, failedFor}. */
const recorderInfo = new WeakMap();

/**
 * Integration info if it supports recording (protocol RECORD_PROTOCOL, feature `record`),
 * null otherwise. Not asked while the integration is not loaded (not installed, no enabled
 * config entry yet, or a starting HA has not got to it); any error gives null too. Those two
 * nulls are cached until a `recheck` call sees another config than the one they were asked
 * with; any answer is cached until a reconnect drops the cache.
 * @param {boolean} recheck pass true only with a fresh hass: an old one would undo a valid null
 * @return {Promise<Object|null>}
 */
const getRecorderInfo = (hass, recheck) => {
    const conn = hass.connection;
    let cache = recorderInfo.get(conn);
    if (!cache) {
        cache = {promise: null, failedFor: null};
        recorderInfo.set(conn, cache);
        // The Connection outlives a Home Assistant restart, which may add or remove the integration.
        // Added before any card's own 'ready' listener (initRecording), so cards re-ask after the drop.
        conn.addEventListener('ready', () => { cache.promise = null; });
    }
    // The frontend gets a new config object when an integration loads (also for a config entry
    // added while the page is open) and, right after a reconnect, when its get_config returns:
    // until then it passes the old config. Config changes are rare, so this does not flood HA.
    if (recheck && cache.failedFor && cache.failedFor !== hass.config) cache.promise = null;
    if (!cache.promise) {
        const config = hass.config;
        cache.failedFor = null;
        if (!config.components.includes('speakeasy')) {
            cache.failedFor = config;
            cache.promise = Promise.resolve(null);
        } else {
            const asked = cache.promise = hass.callWS({type: 'speakeasy/info'}).then(
                info => info && info.protocol === RECORD_PROTOCOL
                    && (info.features || []).includes('record') ? info : null,
                () => {
                    if (cache.promise === asked) cache.failedFor = config;
                    return null;
                },
            );
        }
    }
    return cache.promise;
};

/** Seconds as m:ss, or h:mm:ss from an hour on. */
const formatDuration = seconds => {
    const s = Math.max(0, Math.floor(seconds));
    const mmss = String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    return s >= 3600 ? Math.floor(s / 3600) + ':' + mmss : mmss;
};

/** Media folder of a `media-source://media_source/<dir>/<path>` id, for "Media → folder" hints. */
const mediaFolder = mediaContentId => {
    const parts = mediaContentId.replace(/^media-source:\/\/media_source\/[^/]+\/?/, '').split('/');
    parts.pop();
    return parts.join('/');
};

/** File name of a snapshot taken now: `snapshot_<UTC yyyymmddThhmmss>.jpeg`. */
const snapshotName = () => `snapshot_${new Date().toISOString().substring(0, 19).replace(/[-:]/g, '')}.jpeg`;

/**
 * Save the file at `url` on this device as `name`: an `<a download>` click, as Home Assistant's own frontend saves a
 * camera snapshot (fileDownload()). The companion apps take that too: iOS 17+ shows a download sheet, then the
 * share sheet; Android's DownloadManager saves to Downloads. window.open() saves nothing in either app (of a data:
 * or blob: URL it does nothing at all). A URL of another origin would only be opened: a browser keeps `download`
 * for its own.
 * @param {string} url
 * @param {string} name
 */
const downloadURL = (url, name) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    // in the document while clicked, as fileDownload() does: the form the companion apps' web views are known to take
    a.style.display = 'none';
    document.body.append(a);
    a.click();
    a.remove();
};

/**
 * Save a file on this device as `name`: its blob: URL through downloadURL(), let go of only DOWNLOAD_URL_LIFETIME
 * later.
 * @param {Blob} blob
 * @param {string} name
 */
const downloadBlob = (blob, name) => {
    const url = URL.createObjectURL(blob);
    downloadURL(url, name);
    setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME);
};

/**
 * The bytes of a base64 `data:` URL (a canvas's toDataURL(), go2rtc's mjpeg / mp4 frames) as a Blob of its type.
 * Decoded here rather than fetched: a Content-Security-Policy may leave `data:` out of `connect-src`.
 * @param {string} url
 * @returns {Blob}
 */
const dataUrlBlob = url => {
    const comma = url.indexOf(',');
    const bytes = atob(url.slice(comma + 1));
    const array = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) array[i] = bytes.charCodeAt(i);
    return new Blob([array], {type: url.slice(5, comma).split(';')[0]});
};

/** PTZ buttons of the camera bar, in display order: [config path, icon]. */
const PTZ_BAR_BUTTONS = [
    ['left', 'mdi:chevron-left'],
    ['up', 'mdi:chevron-up'],
    ['down', 'mdi:chevron-down'],
    ['right', 'mdi:chevron-right'],
    ['zoom_out', 'mdi:minus'],
    ['zoom_in', 'mdi:plus'],
    ['home', 'mdi:home-outline'],
];

/** Escape a value for insertion into an HTML attribute / text node. */
const escapeHTML = value => String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

class SpeakeasyCard extends VideoRTCExt {
    constructor() {
        super();

        /** [internal] true while `auth/sign_path` is in flight. */
        this._connecting = false;
        /** [internal] incremented on every connect/disconnect to drop stale callWS results. */
        this._connectSeq = 0;
        /** [internal] consecutive `auth/sign_path` failures of the current connect: the next retry's delay. */
        this._signFailures = 0;
        /** [internal] timer of the next `auth/sign_path` attempt after a failure (scheduleSignRetry). */
        this._signRetryTID = 0;
        /** [internal] connection whose 'ready' calls onSignReady, from a failed `auth/sign_path` until it succeeds or the connect is dropped. */
        this._signReadyConn = null;
        this.onSignReady = this.onSignReady.bind(this);
        /** [internal] true while getUserMedia / replaceTrack is in flight. */
        this._micPending = false;
        /**
         * [internal] the user's pause stopped the stream (stopForPause): nothing connects until the user plays,
         * which starts it afresh (restartStream).
         */
        this._pauseStopped = false;
        /** [internal] stats overlay timer id. */
        this._statsInterval = 0;
        /** True while this card's video is in picture-in-picture (see bindPictureInPicture). */
        this.inPictureInPicture = false;
        /** [internal] performance.now() of entering picture-in-picture (bindPictureInPicture). */
        this._pipEnteredAt = 0;
        /** [internal] performance.now() of entering iOS's native video fullscreen (bindNativeFullscreen). */
        this._fullscreenEnteredAt = 0;
        /**
         * [internal] from entering iOS's native video fullscreen until the pause leaving it brings has been dropped
         * (bindNativeFullscreen): stopForPause() waits for that.
         */
        this._nativeFullscreen = false;
        /** @type {DigitalPTZ} */
        this._digitalPTZ = null;
        /** [internal] `speakeasy/info` result: undefined while asking, null when recording is unavailable. */
        this._recordInfo = undefined;
        /** [internal] the getRecorderInfo() promise asked last; _recordInfo is its answer once set. */
        this._recordInfoAsked = null;
        /** [internal] true when `set hass` came while initRecording could not ask; connectedCallback rechecks. */
        this._recheckPending = false;
        /** [internal] recordings of every source, by id, from `speakeasy/record/subscribe`. */
        this._recordings = new Map();
        /**
         * [internal] promise of the unsubscribe function (resolving to null if subscribing failed), set
         * from the subscribe request until dropSubscription(), so initRecording does not subscribe twice.
         */
        this._recordUnsub = null;
        /** [internal] a config entry is loaded, so a recording can start: from `info`, then every `list`. */
        this._recordConfigured = false;
        /** [internal] connection whose 'ready' calls onReconnect, from the first subscribe until the card is removed. */
        this._readyConn = null;
        this.onReconnect = this.onReconnect.bind(this);
        /** [internal] 'starting' or 'stopping' while this card waits for the integration. */
        this._recordBusy = null;
        /** [internal] recording timer id. */
        this._recordTimer = 0;
        /** [internal] delayed unsubscribeRecordings() after the card left the DOM. */
        this._unsubTimer = 0;
        /**
         * How long a snapshot waits for a frame from the server, in ms (SNAPSHOT_TIMEOUT).
         * @type {number}
         */
        this.SNAPSHOT_TIMEOUT = SNAPSHOT_TIMEOUT;
        /** [internal] a frame from the server is on its way (saveScreenshot): Snapshot is busy till it ends. */
        this._snapshotBusy = false;
        /**
         * Player of `hls` streams and of go2rtc's HLS (`mode: hls`), created with the first one (it needs
         * this.video); `engine` tells which engine plays.
         * @type {?HlsPlayer}
         */
        this.hlsPlayer = null;
        /**
         * [internal] go2rtc's current HLS playlist has played, so its failure may ask go2rtc for a new one; one
         * that never played ends the connect instead (endGo2rtcHls).
         */
        this._go2rtcHlsPlayed = false;
        /** [internal] engine of the last status of go2rtc's current HLS playlist. */
        this._go2rtcHlsEngine = null;
        /** [internal] the WebSocket go2rtc's current HLS playlist came over (endGo2rtcHls). */
        this._go2rtcHlsSocket = null;
        /** [internal] the browser's own HLS failed on this go2rtc stream: its next playlists skip it. */
        this._go2rtcNativeFailed = false;
        /**
         * [internal] the HLS player's final error found the element playing, and no 'pause' came since: a 'play'
         * event that follows was queued before that error (bindRestartOnPlay).
         */
        this._failedUnpaused = false;
        /**
         * [internal] the badge shows an error that ended the current connect (setStatus): go2rtc's 'error', unable to
         * connect, a WebSocket the browser refused, no playable `mode`, the HLS player's final error, a media error
         * of go2rtc's MSE source (bindMediaError). Cleared by any
         * other badge (a mode that plays after all, the next connect's loading) and by a teardown (ondisconnect).
         * go2rtc's 'error' and a media error end the connect only once no mode is left trying (`_pendingModes`,
         * streamFailed).
         */
        this._errorShown = false;
        /**
         * [internal] go2rtc modes of the current WebSocket still trying to play (onopen, noteModeError): an error
         * of one of them is not final while another may still play (`webrtc,mse`, upstream's mjpeg fallback).
         * @type {string[]}
         */
        this._pendingModes = [];
        /** [internal] every go2rtc mode the current WebSocket asked for, the mjpeg fallback included. */
        this._askedModes = [];
        /** [internal] the modes of the current WebSocket go2rtc's 'error' named (noteModeError): refused by go2rtc. */
        this._refusedModes = [];
        /**
         * [internal] the card paused the element as a go2rtc error ended the connect (onStreamError), or as
         * go2rtc's side closed the socket while upstream's reconnect waits (holdForReconnect): like a teardown's
         * pause, the next connect plays it (playIntended). Cleared by the next 'play' and by a teardown.
         */
        this._failurePaused = false;
        /**
         * [internal] go2rtc's mjpeg / mp4 draws this connection's frames into the poster (onmjpeg / onmp4): the
         * <video> itself never plays. Until WebRTC wins over them (onpcvideo) or the next socket opens (onopen).
         */
        this._posterMode = false;
        /**
         * [internal] the poster as this connection's mjpeg / mp4 started (onmjpeg / onmp4): until its first frame
         * replaces it, a frame there is an earlier connection's of the same stream, not one to save (posterFrame).
         * @type {?string}
         */
        this._posterBefore = null;
        /**
         * [internal] frameSourceKey() of the go2rtc stream whose mjpeg / mp4 frames the poster may hold (onmjpeg /
         * onmp4), until a switch to another one takes its last frame out (dropOtherStreamFrame()).
         * @type {?string}
         */
        this._posterSource = null;
        /**
         * [internal] the paused frame freezeFrame() drew into the poster before the stream's source went: the
         * poster attribute it set and the one it replaced, until the stream starts again (thawFrame()). For go2rtc's
         * mjpeg / mp4, whose frame was in the poster already, `before` is that frame: nothing to put back.
         * @type {?{frame: string, before: ?string}}
         */
        this._frozenPoster = null;
        /** [internal] reconnect()'s delayed connect. */
        this._reconnectDelayTID = 0;
        /** Provider frame of `iframe` streams. */
        this.iframeEmbed = new IframeEmbed();
        /**
         * [internal] removes the listeners renderCustomUI() put on the <video> and the card, which outlive the
         * shadow DOM it rebuilds on a live setConfig.
         * @type {?AbortController}
         */
        this._uiListeners = null;
        /** [internal] ResizeObserver of the control bar, from observeControls(). @type {?ResizeObserver} */
        this._barResize = null;
    }

    /**
     * Step 1. Called by the Hass, when config changed.
     * @param {Object} config
     */
    setConfig(config) {
        if (!config.url && !config.entity && !config.iframe && !config.hls && !config.streams) {
            throw new Error('Missing `url` or `entity` or `hls` or `iframe` or `streams`');
        }
        if (config.streams !== undefined) {
            if (!Array.isArray(config.streams) || config.streams.length === 0) {
                throw new Error('`streams` must be a non-empty list');
            }
            config.streams.forEach((stream, i) => {
                if (!stream || (!stream.url && !stream.entity && !stream.iframe && !stream.hls)) {
                    throw new Error(`streams[${i}]: missing \`url\` or \`entity\` or \`hls\` or \`iframe\``);
                }
            });
        }

        [config, ...(config.streams || [])].forEach((item, i) => {
            const where = item === config ? '' : `streams[${i - 1}]: `;
            // one source per entry: the card would show only one of them (iframe before hls before url /
            // entity) and never tell the user why the other one does not play
            if (item.iframe && (item.hls || item.url || item.entity)) {
                throw new Error(`${where}\`iframe\` cannot be combined with \`hls\`, \`url\` or \`entity\` in one entry`);
            }
            if (item.hls && (item.url || item.entity)) {
                throw new Error(`${where}\`hls\` cannot be combined with \`url\` or \`entity\` in one entry`);
            }
            if (item.iframe && !isHttpsUrl(item.iframe)) {
                throw new Error(`${where}\`iframe\` must be an https:// URL`);
            }
            if (item.hls && !isPlaylistUrl(item.hls)) {
                throw new Error(`${where}\`hls\` must be an http(s) URL or a path on this server`);
            }
            if (item.hls_engine === undefined) return;
            const list = [].concat(item.hls_engine);
            if (!list.length || list.some(x => !HLS_ENGINES.includes(x))) {
                throw new Error(`${where}\`hls_engine\` must be ${HLS_ENGINES.join(' or ')}, or a list of them`);
            }
        });

        if (config.toggles !== undefined) {
            if (!Array.isArray(config.toggles)) throw new Error('`toggles` must be a list');
            config.toggles.forEach((item, i) => {
                if (!item || (typeof item !== 'string' && !item.entity)) {
                    throw new Error(`toggles[${i}]: missing \`entity\``);
                }
            });
        }
        if (config.indicators !== undefined) {
            if (!Array.isArray(config.indicators)) throw new Error('`indicators` must be a list');
            config.indicators.forEach((item, i) => {
                if (!item || (typeof item !== 'string' && !item.entity)) {
                    throw new Error(`indicators[${i}]: missing \`entity\``);
                }
            });
        }
        if (config.tools !== undefined && !Array.isArray(config.tools)) {
            throw new Error('`tools` must be a list');
        }
        if (config.talk !== undefined && !['bar', 'panel', false].includes(config.talk)) {
            throw new Error('`talk` must be `bar`, `panel` or `false`');
        }
        if (config.preset !== undefined && typeof config.preset !== 'string') {
            throw new Error('`preset` must be a select entity id');
        }
        if (config.record_url !== undefined && typeof config.record_url !== 'string') {
            throw new Error('`record_url` must be a go2rtc source');
        }

        // HA's card editor calls setConfig again on a live element (its preview): oninit() has rendered the old
        // config by then, and a stream of it may be playing
        const live = !!(this.video && this.config);
        const before = live ? {
            source: this.streamSourceKey(),
            observers: this.observersKey(),
            poster: this.config.poster,
            muted: !!this.config.muted,
            index: this.streamID,
        } : null;

        // the editor may turn it off again; a video in picture-in-picture keeps playing whatever the config says
        this.background = !!config.background || !!this.inPictureInPicture;

        if (config.intersection === 0) this.visibilityThreshold = 0;
        else this.visibilityThreshold = config.intersection || 0.75;

        /**
         * @type {{
         *     url: string,
         *     entity: string,
         *     iframe: string,
         *     hls: string,
         *     mode: string,
         *     media: string,
         *
         *     streams: Array<{
         *         name: string,
         *         url: string,
         *         entity: string,
         *         iframe: string,
         *         hls: string,
         *         mode: string,
         *         media: string,
         *     }>,
         *
         *     aspect_ratio: string|number,
         *     title: string,
         *     poster: string,
         *     poster_remote: boolean,
         *     muted: boolean,
         *     intersection: number,
         *     ui: boolean,
         *     style: string,
         *     background: boolean,
         *
         *     server: string,
         *     record_url: string,
         *
         *     digital_ptz:{
         *         mouse_drag_pan: boolean,
         *         mouse_wheel_zoom: boolean,
         *         mouse_double_click_zoom: boolean,
         *         touch_pinch_zoom: boolean,
         *         touch_drag_pan: boolean,
         *         touch_tap_drag_zoom: boolean,
         *         persist: boolean|string,
         *     },
         *     ptz:{
         *         opacity: number|string,
         *         position: 'overlay'|'bar',
         *         service: string,
         *         data_left, data_up, data_right, data_down, data_zoom_in, data_zoom_out, data_home
         *     },
         *     preset: string,
         *     toggles: Array<string|{
         *         entity:string, icon:string, name:string,
         *         options:Object<string,string>, icons:Object<string,string>, on_states:string[],
         *     }>,
         *     shortcuts:Array<{ name:string, icon:string, more_info:string, service:string, service_data:Object }>,
         * }} config
         */
        this.aspectRatio = parseAspectRatio(config.aspect_ratio);
        this.style.setProperty('--aic-aspect-ratio', this.aspectRatio);

        this.config = Object.assign({
            mode: DEFAULT_MODE,
            media: DEFAULT_MEDIA,
            streams: [{url: config.url, entity: config.entity, iframe: config.iframe, hls: config.hls}],
            poster_remote: config.poster && (config.poster.indexOf('://') > 0 || config.poster.charAt(0) === '/'),
            ui: config.ui !== false,
        }, config);

        // a live card stays on the stream it shows while that index still exists
        const index = live && before.index >= 0 && before.index < this.config.streams.length ? before.index : 0;
        this.streamID = index - 1;
        this.nextStream(false);

        if (live) this.applyLiveConfig(before);
    }

    /**
     * What the current stream connects to: when this changes, the stream must be reconnected.
     * @returns {string}
     */
    streamSourceKey() {
        const c = this.config;
        const engines = this.hlsEngines === undefined ? null : [].concat(this.hlsEngines);
        return JSON.stringify([c.url, c.entity, c.iframe, c.hls, engines, this.mode, this.media, c.server]);
    }

    /**
     * The go2rtc stream the current stream shows (`url` / `entity` on `server`): whose picture its mjpeg / mp4
     * frames are. Unlike streamSourceKey() not the way it connects (`mode`, `media`, which onopen() may narrow for
     * one connect): another mode of the same stream draws the same camera.
     * @returns {string}
     */
    frameSourceKey() {
        const c = this.config;
        return JSON.stringify([c.url, c.entity, c.server]);
    }

    /**
     * What the visibility observers depend on: when this changes, they must be installed again.
     * @returns {string}
     */
    observersKey() {
        return JSON.stringify([this.background, this.visibilityCheck, this.visibilityThreshold]);
    }

    /**
     * Apply a new config to an initialised card: rebuild the UI, re-bind the observers when background /
     * intersection changed, and reconnect only when the current stream's source changed.
     * @param {{source: string, observers: string, poster: string, muted: boolean, index: number}} before the
     *     previous config's streamSourceKey(), observersKey(), `poster`, `muted` and stream index
     */
    applyLiveConfig(before) {
        if (this.config.poster !== before.poster) {
            // renderMain sets a remote poster; a go2rtc one is signed on the next go2rtc connect
            this.video.poster = '';
        }
        if (!!this.config.muted !== before.muted) this.applyMuted();
        this.rerender();

        // not on every edit: a new IntersectionObserver reports at once, and that runs connectedCallback
        const rebound = this.observersKey() !== before.observers;
        if (rebound) {
            this.unbindObservers();
            // a detached card binds them again when it comes back (connectedCallback)
            if (this.isConnected) this.bindObservers();
            // a timer the old observers armed (hidden tab, out of view) would stop a stream that the new set lets
            // play, and none of them would start it again. Kept while a new IntersectionObserver has yet to
            // report (`visible` is false until then): that report cancels it if the card is in view
            if (this.disconnectTID && this.visible) {
                clearTimeout(this.disconnectTID);
                this.disconnectTID = 0;
            }
        }

        // a frame cannot be moved into the rebuilt player: moving an iframe reloads it anyway
        const changed = this.streamSourceKey() !== before.source || this.iframeEmbed.active;
        if (changed) {
            // another source starts playing, as on a new card: a pause belonged to the old one (reconnect() drops
            // it too, but a stopped card out of sight only gets ondisconnect() below)
            this.setUserPaused(false);
            if (this.streaming || this.visible) {
                // reconnect() starts the new source only while the card is visible; out of sight it only stops the
                // old one, and whatever brings the card back starts the new one
                this.reconnect();
            } else {
                // stopped by the disconnect timer (hidden tab, out of view, detached): whatever brings the card
                // back (visibilitychange, the IntersectionObserver, connectedCallback) starts the new source
                this.ondisconnect();
            }
        } else if (rebound && !this.streaming && this.visible && !this.intersectionObserver) {
            // the old observers stopped it, and the new set (background, or no intersection check) will never
            // report a return; a new IntersectionObserver would, with its first report
            this.onconnect();
        }
    }

    /**
     * Follow a change of `muted` on a live card. Sound may cost the autoplay permission: Chrome pauses an element
     * that autoplayed muted once it is unmuted without a user gesture, and play()'s fallback then mutes it again
     * and plays on, as at the start.
     */
    applyMuted() {
        const video = this.video;
        const playing = !video.paused;
        video.muted = !!this.config.muted;
        if (playing && video.paused) this.play();
    }

    set hass(hass) {
        // The UI language, not just `lang`: labels follow it even when the card's strings stay `en`.
        const lang = this.uiLang;
        this._hass = hass;
        if (this.uiLang !== lang) this.applyLabels();
        this.updateCameraBar();
        this.updateIndicators();
        this.initRecording(true);
    }

    connectedCallback() {
        clearTimeout(this._unsubTimer);
        super.connectedCallback();
        // a card waiting to come into view (VideoRTCExt.connectedCallback) loads nothing: no spinner from the
        // render over it, as over one the observers stopped. A card created partly in view, below `intersection`,
        // would show it until scrolled further in. The connect's play() and its source's events show it again
        if (!this.streaming && !this.visible) this.showSpinner(false);
        // a recheck only for a hass set while detached (hui-card sets it before appending): a cached
        // view comes back with its old hass, the fresh one follows
        this.initRecording(this._recheckPending);
        this._recheckPending = false;
        // re-arm the recording timer: updateRecordButton() does not start it while the card is detached
        this.updateRecordButton();
    }

    disconnectedCallback() {
        // one timer for every kind of stream: `streaming` (below) tells it about `hls` and `iframe`
        super.disconnectedCallback();
        if (this.shadowRoot) this.closeMoreMenu();
        // VideoRTCExt's observers also call this on a hidden tab or a card scrolled out of view: keep following
        if (this.isConnected) return;
        // and a re-parented card (masonry columns) comes back soon: keep the subscription and the tray.
        // Not via onsuspend(): a removed card whose video is in picture-in-picture is suspended only once
        // that window closes, yet it must stop following, or its leftover copy would toast every recording event.
        clearTimeout(this._unsubTimer);
        this._unsubTimer = setTimeout(() => {
            if (!this.isConnected) this.unsubscribeRecordings();
        }, this.DISCONNECT_TIMEOUT);
    }

    /** Home Assistant UI language code (`de` for `de-CH`), whether or not the card is translated into it. */
    get uiLang() {
        const hass = this._hass;
        const code = (hass && ((hass.locale && hass.locale.language) || hass.language)) || navigator.language || 'en';
        return String(code).toLowerCase().split('-')[0];
    }

    /** UI language code with a STRINGS entry, 'en' otherwise. */
    get lang() {
        const lang = this.uiLang;
        return STRINGS[lang] ? lang : 'en';
    }

    /**
     * Localized UI string.
     * @param {string} key
     * @return {string}
     */
    t(key) {
        return STRINGS[this.lang][key] || STRINGS.en[key];
    }

    /**
     * A config text that may be localized: a string, or {en: '…', ru: '…'}.
     * The UI language comes first even if the card's own strings are not translated into it:
     * a user's labels may cover languages the card does not.
     * @param {string|Object<string,string>} value
     * @return {string}
     */
    loc(value) {
        if (!value || typeof value !== 'object') return value === undefined || value === null ? '' : String(value);
        return value[this.uiLang] || value[this.lang] || value.en || Object.values(value)[0] || '';
    }

    /** Where the talk button lives: 'bar', 'panel' or false (no microphone in `media` hides it anyway). */
    get talkPlace() {
        return this.config.talk === undefined ? 'bar' : this.config.talk;
    }

    /** Apply the current language to the static controls rendered in renderGUI(). */
    applyLabels() {
        if (!this.shadowRoot) return;
        // only querySelector is redirected to the shadow root (see renderMain)
        this.shadowRoot.querySelectorAll('[data-i18n]').forEach(el => {
            const text = this.t(el.dataset.i18n);
            el.title = text;
            el.setAttribute('aria-label', text);
        });
        const talk = this.querySelector('.talk');
        if (talk) {
            this.setTalkState(talk.classList.contains('active') ? 'active'
                : talk.classList.contains('pending') ? 'pending' : 'idle');
        }
        const modeEl = this.querySelector('.mode');
        if (modeEl && modeEl.dataset.mode) modeEl.innerText = this.modeLabel(modeEl.dataset.mode);
        const statusEl = this.querySelector('.status');
        if (statusEl && statusEl.dataset.key) statusEl.innerText = this.statusText(this.statusValue);
        this.iframeEmbed.setTitle(this.frameTitle);
    }

    /**
     * Accessible name of the provider frame: the card's title says which camera or channel it is, the stream's
     * own name (often just HD / SD) only stands in without one.
     * @returns {string}
     */
    get frameTitle() {
        const stream = this.config.streams[this.streamID];
        return this.loc(this.config.title) || this.loc(stream && stream.name) || this.t('videoPlayer');
    }

    get hass() {
        return this._hass;
    }

    /**
     * Called by the Hass Sections view: full width, height follows the content.
     */
    getGridOptions() {
        return {
            columns: 12,
            rows: 'auto',
            min_columns: 1,
            min_rows: 1,
        };
    }

    /**
     * Called by the Hass masonry view to estimate card height (x 50px).
     */
    getCardSize() {
        const [w, h] = (this.aspectRatio || DEFAULT_ASPECT_RATIO).split('/').map(parseFloat);
        // the control bar sits under the video: one row on wide cards, two on narrow ones
        const bar = this.config && this.config.ui ? 2 + (this.hasCameraBar ? 1 : 0) : 0;
        if (w > 0 && h > 0) return Math.round(10 * h / w) + bar;
        if (w > 0) return Math.round(10 / w) + bar;
        return 6 + bar;
    }

    /**
     * Called by the Hass to get default card config
     * @return {{url: string}}
     */
    static getStubConfig() {
        // a placeholder that passes setConfig(): the card picker inserts it as a YAML skeleton
        return {url: 'intercom', media: 'video,audio,microphone'};
    }

    /**
     * Set the badge and the status line.
     * @param {string} mode badge: a technology (RTC, MSE, HLS…), 'Loading..', 'Loading...' or 'error'
     * @param {string|Error|Object|{key: string, detail: (string|undefined)}} [status] status line text; a card-made
     *     text comes as a STRINGS key (+ an untranslated detail), so applyLabels() can re-translate it
     * @param {boolean} [force] show an error even when the badge is not loading: a final error (no mode of the
     *     connection left trying), which may follow a mode that played; go2rtc's errors that leave a mode trying
     *     may come from a mode that lost the race to one that plays
     */
    setStatus(mode, status, force = false) {
        const modeEl = this.querySelector('.mode');
        if (!modeEl) return;
        const divMode = modeEl.dataset.mode;
        if (mode === 'error' && !force && divMode !== 'Loading..' && divMode !== 'Loading...') return;

        if (SPINNERLESS_MODES.includes(mode)) this.showSpinner(false);
        // the shown text is translated; the checks above and rerender() need the mode itself
        modeEl.dataset.mode = mode;
        modeEl.innerText = this.modeLabel(mode);
        // with the toolbar on, the technology badge (RTC, MSE...) is noise: info / reconnect cover it
        modeEl.classList.toggle('tech', !!mode && mode !== 'error' && mode.indexOf('Loading') < 0);
        const statusEl = this.querySelector('.status');
        if (status && typeof status.key === 'string') {
            statusEl.dataset.key = status.key;
            statusEl.dataset.detail = status.detail || '';
        } else {
            // go2rtc's, Home Assistant's and the browser's texts come in one language and stay in it
            delete statusEl.dataset.key;
            delete statusEl.dataset.detail;
            if (status && typeof status === 'object') status = status.message || status.code || String(status);
        }
        statusEl.innerText = this.statusText(status);
        const failed = mode === 'error';
        if (failed !== this._errorShown) {
            this._errorShown = failed;
            // an element still waiting for data (MSE) is not paused: a 'play' that follows without a 'pause'
            // between was queued before the error (bindRestartOnPlay)
            if (failed) this._failedUnpaused = !this.video.paused;
            this.updatePlayButton();
        }
    }

    /**
     * Shown text of a status line value: a STRINGS key is translated, its detail appended as it came.
     * @param {*} status see setStatus(), after an Error / Object was reduced to its text
     * @returns {string}
     */
    statusText(status) {
        if (status && typeof status.key === 'string') {
            return this.t(status.key) + (status.detail ? `: ${status.detail}` : '');
        }
        return status || '';
    }

    /**
     * The status line's current value as setStatus() takes it: its key while it holds a card-made text.
     * @returns {string|{key: string, detail: string}}
     */
    get statusValue() {
        const statusEl = this.querySelector('.status');
        if (!statusEl) return '';
        if (statusEl.dataset.key) return {key: statusEl.dataset.key, detail: statusEl.dataset.detail};
        return statusEl.innerText;
    }

    /**
     * Badge text of a mode: technologies are names and stay as they are; loading and error are words.
     * @param {string} mode see setStatus()
     * @returns {string}
     */
    modeLabel(mode) {
        if (mode === 'error') return this.t('error');
        if (mode === 'paused') return this.t('paused');
        // the dots tell the two loading steps apart (before / after go2rtc's WebSocket opened)
        if (mode && mode.startsWith('Loading')) return this.t('loading') + mode.slice('Loading'.length);
        return mode || '';
    }

    /**
     * Show a non-blocking message to the user (HA toast), with a console fallback.
     * @param {string} message
     */
    notify(message) {
        console.warn('speakeasy-card:', message);
        this.toast({message});
    }

    /** Show an HA toast; `hass-notification` is handled on `home-assistant`. */
    toast(detail) {
        // a card detached meanwhile (e.g. the user switched views during an await) is not
        // under `home-assistant`, so its event would reach no one
        const target = this.isConnected ? this : (document.querySelector('home-assistant') || this);
        target.dispatchEvent(new CustomEvent('hass-notification', {
            detail,
            bubbles: true,
            composed: true,
        }));
    }

    /**
     * @param {number} [index] stream index, defaults to the current one
     * @return {string} label shown on the quality badge
     */
    streamLabel(index) {
        if (index === undefined) index = this.streamID;
        const stream = this.config.streams[index];
        return (stream && stream.name) || DEFAULT_STREAM_LABELS[index] || `S${index + 1}`;
    }

    /** @param reload {boolean} */
    nextStream(reload) {
        this.streamID = (this.streamID + 1) % this.config.streams.length;

        const stream = this.config.streams[this.streamID];
        this.config.url = stream.url;
        this.config.entity = stream.entity;
        this.config.iframe = stream.iframe;
        this.config.hls = stream.hls;
        this.hlsEngines = stream.hls_engine || this.config.hls_engine;
        this._go2rtcNativeFailed = false;
        this.media = stream.media || this.config.media;
        this.mode = stream.mode || this.config.mode;

        this.updateStreamSwitcher();
        this.updateTalkButton();

        if (reload) {
            const statsEl = this.querySelector('.stats-overlay');
            if (statsEl) statsEl.innerText = `${this.streamLabel()} ${this.t('connecting')}`;
            this.reconnect();
        }
    }

    /** @param index {number} stream index to switch to */
    selectStream(index) {
        if (index === this.streamID || !this.config.streams[index]) return;
        this.streamID = index - 1;
        this.nextStream(true);
    }

    /**
     * Tear the current connection down and connect again (same stream). Only the user's requests come here
     * (Reload stream, the badge, a stream switch, a new source, play after the final HLS error): the stream they
     * ask for plays, even one the user had paused.
     */
    reconnect() {
        // restartStream() below starts it again: not twice through setUserPaused()
        this._pauseStopped = false;
        this.setUserPaused(false);
        const iconEl = this.querySelector('.reconnect ha-icon');
        if (iconEl) {
            iconEl.style.transform = 'rotate(360deg)';
            iconEl.style.transition = 'transform 0.4s ease';
            setTimeout(() => {
                iconEl.style.transform = '';
                iconEl.style.transition = '';
            }, 400);
        }
        this.restartStream();
    }

    /**
     * Tear the current connection down and connect again: reconnect(), and the user's play after a pause stopped
     * the stream (setUserPaused), which so plays from the live edge with nothing stale in the buffer. Also for a
     * card out of the DOM whose video plays on in picture-in-picture (playsForUser): the play there may be the
     * window's own, on a stream the pause stopped before the window opened, or one an error ended.
     */
    restartStream() {
        this._pauseStopped = false;
        this.ondisconnect();
        // Checked when it fires: a disconnect timer (hidden tab, out of view) that fires in between finds nothing
        // streaming and stops nothing, so a connect after it would play out of sight until the next return. The
        // observers start the stream when the card comes back
        this._reconnectDelayTID = setTimeout(() => {
            this._reconnectDelayTID = 0;
            if (this.playsForUser) this.onconnect();
        }, 150);
    }

    oninit() {
        super.oninit();
        this.bindPictureInPicture();
        this.bindNativeFullscreen();
        this.bindRestartOnPlay();
        this.bindMediaError();
        this.renderAll();
    }

    /**
     * Where the page has no element fullscreen (iPhone), fullscreen is the video's own (renderCustomUI's button,
     * or the native controls with `ui: false`), and iOS pauses the video as it leaves it, a pause that comes with
     * the user's tap. As with picture-in-picture, such a pause made in fullscreen goes and the stream plays again;
     * one made before it stays (play() keeps a user's pause). Until then a pause does not stop the stream
     * (stopForPause): the one leaving brings would otherwise blank the picture and connect anew every time. Bound
     * once to the <video>, not in renderCustomUI: with `ui: false` that pause would otherwise be kept as the user's.
     */
    bindNativeFullscreen() {
        const video = this.video;
        if (Element.prototype.requestFullscreen || !video.webkitEnterFullscreen) return;
        video.addEventListener('webkitbeginfullscreen', () => {
            this._fullscreenEnteredAt = performance.now();
            this._nativeFullscreen = true;
        });
        video.addEventListener('webkitendfullscreen', () => {
            setTimeout(() => {
                this._nativeFullscreen = false;
                this.dropEventPauseSince(this._fullscreenEnteredAt);
                // a pause that stays stops the stream now
                this.stopForPause();
                this.play();
            }, 1000);
        });
    }

    /**
     * A play that reaches the <video> directly after a final error (streamFailed) means what the play button
     * means then: try the stream again. The card's own play() does nothing then, so any 'play' comes from outside
     * the card (the video's own controls, the picture-in-picture window); left alone it would turn an element
     * without a source, or with an MSE source that waits for nothing, into a "playing" one. Chrome greys out its
     * own play button (and ignores its keys) on an element without a source (the HLS player's reset, go2rtc's
     * WebRTC that never played, mjpeg / mp4, a connect that failed), so with `ui: false` the badge is what tries
     * again there (renderMain); go2rtc's error over MSE leaves the element its source, paused (onStreamError),
     * as does a media error of that source (bindMediaError; one before the first frame leaves none, and the card
     * gives the element an empty one, replaceFailedSource()), and that button works. Bound once: the <video>
     * outlives every render.
     *
     * Except a 'play' the card's own play() queued before the error: an attempt that fails within milliseconds
     * (hls.js missing, go2rtc's answer) can beat the event of a play() on the element (a return to view, the
     * IntersectionObserver's first report, upstream's onmse()). The error finds such an element playing
     * (`_failedUnpaused`), and a 'play' that follows without a 'pause' between cannot be a new one.
     *
     * Without a final error, a play while a connect waits on its timer (awaitingReconnect: go2rtc's side closed the
     * socket, holdForReconnect) connects at once. A play while that connect's request to sign is in flight asks
     * nothing more (the request is the connect); if it fails, the element is held again (holdForReconnect()).
     */
    bindRestartOnPlay() {
        const video = this.video;
        video.addEventListener('pause', () => {
            this._failedUnpaused = false;
        });
        video.addEventListener('play', () => {
            // a stale event finds the element paused again (bindUserPause)
            if (!video.paused) this._failurePaused = false;
            if (!this.streamFailed) {
                // go2rtc's side closed the socket and upstream's reconnect still waits (holdForReconnect)
                if (!video.paused && this.awaitingReconnect) this.connectNow();
                return;
            }
            if (this._failedUnpaused) return;
            this.reconnect();
        });
    }

    /**
     * Upstream's, then hold the element for the reconnect it started (holdForReconnect()).
     * @returns {boolean} true if reconnection has started
     */
    onclose() {
        const reconnects = super.onclose();
        if (reconnects) this.holdForReconnect();
        return reconnects;
    }

    /**
     * go2rtc's side closed the WebSocket (a network blip, a go2rtc or Home Assistant restart) and upstream reconnects
     * only once RECONNECT_TIMEOUT has passed since the connect (up to 15 s). The MSE element keeps a source that gets
     * nothing more: it stalls, still "playing", so the video's own controls (`ui: false`) offer pause, and a press
     * there was the user's pause, which cancels that reconnect: a second press was needed to play again. Paused by
     * the card instead, keeping its frame, and not as the user's (isUserPause): the controls offer play, and one press
     * connects at once (bindRestartOnPlay, connectNow()); left alone, upstream's reconnect plays it (playIntended, so
     * the card's own button still offers pause, as while any connect loads). The badge says the card loads again.
     * So too beside a peer connection still connecting (`webrtc,mse`): VideoRTCExt.onclose() keeps it, as it may play
     * without the socket, but the MSE source stalls all the same. Left alone, that connection plays over it
     * (onpcvideo()), or its failure or upstream's reconnect connects anew; one press drops it and connects at once.
     * One with nothing to receive (only the microphone matched) it drops at once, so the reconnect is not blocked.
     * Not over an error already shown (it keeps its text and its own play path), a pause of the user's, go2rtc's HLS
     * (it plays on from Home Assistant without the socket, until the reconnect's new playlist), a peer connection
     * that plays, mjpeg / mp4 (nothing in the element), nor an element without a source (the socket closed before any
     * mode started; WebRTC alone, still connecting).
     * Again when a request to sign the reconnect's address fails after a play resumed the element (one made while
     * the request was in flight, or one that asked at once: connectNow()); the text then keeps saying the card waits
     * for Home Assistant.
     */
    holdForReconnect() {
        const video = this.video;
        if (this._errorShown || this.userPaused || !this.awaitingReconnect || this._posterMode) return;
        if (!(video.getAttribute('src') || video.srcObject)) return;
        // after a failed request to sign (scheduleSignRetry) the text keeps saying what the card waits for
        this.setStatus('Loading..', this._signFailures ? this.statusValue : undefined);
        if (!video.paused) {
            this._failurePaused = true;
            video.pause();
        }
        this.updatePlayButton();
    }

    /**
     * A go2rtc connect waits on a timer: upstream's reconnect after go2rtc's side closed the socket, or the next
     * request to sign its address while Home Assistant restarts (scheduleSignRetry), which that reconnect may
     * lead to. Nothing else connects, plays or brings data meanwhile: no socket, no request in flight, no HLS player
     * (it plays on without the socket), and no peer connection but one yet to play beside a source of the element's
     * own (`webrtc,mse`, holdForReconnect()): that source stalls while it may still connect.
     * @returns {boolean}
     */
    get awaitingReconnect() {
        const video = this.video;
        // a peer connection counts, unless it has yet to play beside a source of the element's own
        const peer = !!this.pc && !(this.pcState === WebSocket.CONNECTING
            && (video.getAttribute('src') || video.srcObject));
        return !!(this.reconnectTID || this._signRetryTID) && !this.ws && !peer && !this._connecting
            && !this.hlsActive;
    }

    /**
     * VideoRTCExt's, without the modes go2rtc refused (its 'error' named them, noteModeError): a new socket would
     * get the same refusal (a speaker's stream has nothing for MSE), so a call over a connection with nothing to
     * receive goes on without one. A mode the browser failed (a media error, MSE that is out) still counts: the
     * reconnect tries it again, as upstream's own recovery does.
     * @returns {boolean}
     */
    get socketCarriesStream() {
        return this._askedModes.some(mode => mode !== 'webrtc' && !this._refusedModes.includes(mode));
    }

    /**
     * A play that reaches the element while a connect waits on its timer (awaitingReconnect) connects at once, as
     * the user asks: the source left from before only stalls. A peer connection yet to play beside it goes first
     * (dropPeerConnection(): onconnect() connects nothing while there is one; the connect starts WebRTC anew).
     * onconnect() drops a pending sign retry itself. Only while a connect would play for the user.
     */
    connectNow() {
        if (!this.playsForUser) return;
        clearTimeout(this.reconnectTID);
        this.reconnectTID = 0;
        this.dropPeerConnection();
        this.onconnect();
    }

    /**
     * A media error of go2rtc's MSE source (data the browser cannot append or decode) ends the attempt as
     * go2rtc's own error does (streamFailed). Upstream closes go2rtc's WebSocket on it and reconnects only
     * once RECONNECT_TIMEOUT has passed since the connect; until then the element keeps a source that gets
     * nothing more, and a play (the card's button, the video's own controls with `ui: false`) would only turn
     * it into a frozen "playing" frame, a second press into the user's pause, which cancels that reconnect.
     * Shown instead: one press of play tries again at once (bindRestartOnPlay; an error before the first frame
     * leaves no source, and replaceFailedSource() gives the element an empty one for the video's own button), and
     * left alone upstream's reconnect still follows (endFailedAttempt() keeps it: the socket upstream closed is
     * not marked closed).
     * Not the HLS player's source (it handles its own errors), nor an element with no source left, nor once
     * go2rtc's socket is gone.
     *
     * Final only once no mode is left trying, as for go2rtc's error: a WebRTC that already connects (`webrtc,mse`)
     * goes on without the socket and plays over the broken source (VideoRTCExt.onclose() keeps it, upstream's
     * onpcvideo() takes the element), so it is neither closed nor counted out; until then the error is shown only
     * where the badge still loads. One whose answer left it nothing to receive (only the microphone matched) is
     * dropped there instead, its talk carried on by upstream's reconnect, which follows as after a lost socket
     * (holdForReconnect). Every other mode signals over the socket, and so does a WebRTC whose ICE has not
     * started. Bound once: the <video> outlives every render.
     */
    bindMediaError() {
        const video = this.video;
        video.addEventListener('error', () => {
            if (!this.ws || this.hlsActive || !this._askedModes.includes('mse')) return;
            if (!video.error || !(video.getAttribute('src') || video.srcObject)) return;
            const pc = this.pc;
            const rtcGoesOn = !!pc && ['connecting', 'connected'].includes(pc.connectionState);
            this._pendingModes = this._pendingModes.filter(mode => mode === 'webrtc' && rtcGoesOn);
            // an error already shown (go2rtc's own) keeps its text
            if (!this._errorShown) {
                this.setStatus('error', {key: 'videoError', detail: video.error.message || undefined},
                    !this._pendingModes.length);
            }
            this.endFailedAttempt(true);
        });
    }

    /**
     * Keep the stream playing while the video is in picture-in-picture, and stop it as usual once the window
     * closes. Bound once to the <video>, not in renderCustomUI: native controls (`ui: false`) open the window
     * too, and setConfig reads `background` from the picture-in-picture state either way. That state is a flag
     * of its own: `document.pictureInPictureElement` names the outermost shadow host, never this video inside
     * Home Assistant's shadow roots.
     */
    bindPictureInPicture() {
        const video = this.video;
        if (!video.requestPictureInPicture) return;
        video.addEventListener('enterpictureinpicture', () => {
            this.inPictureInPicture = true;
            this.background = true;
            this._pipEnteredAt = performance.now();
        });
        video.addEventListener('leavepictureinpicture', () => {
            this.inPictureInPicture = false;
            this.background = !!this.config.background;
            // the window's close button pauses the video, and nothing tells that pause from one made with the
            // window's own pause button: such a pause since the window opened goes. One made before it stays, and
            // so does one made with the card's own button while it was open ('back to tab' does not pause at all)
            this.dropEventPauseSince(this._pipEnteredAt);
            // a pause that stays stops the stream now: stopForPause() spares the window for a pause taken from the
            // video's events, which the close button's cannot be told from, and the browser's own HLS
            this.stopForPause();
            // a provider frame disables the button only once the window that opened it has closed
            this.updateStreamTools();
            // a live setConfig during picture-in-picture unbinds them and cannot bind them for a background card
            if (this.isConnected) this.bindObservers();
            if (this.visible) {
                // undo the close button's pause (play() keeps a pause the user made that is still recorded)
                this.play();
            } else {
                // the disconnect timer let the stream play on in the window; with the window closed, a card that
                // is gone, in a hidden tab or out of view stops as usual (a new IntersectionObserver's first
                // report cancels this if the card is in view after all)
                this.disconnectedCallback();
            }
        });
    }

    /**
     * A removed card keeps its stream while its video is in picture-in-picture: the window is still on screen.
     * Leaving it calls disconnectedCallback() for a card that is gone (bindPictureInPicture).
     * @returns {boolean}
     */
    get playsDetached() {
        return this.inPictureInPicture;
    }

    /**
     * Whether a connect would play for the user now: the card is `visible`, or out of the DOM while its video plays
     * on in picture-in-picture (playsDetached). What decides whether a delayed connect (restartStream(), the sign
     * retry) goes ahead: a play in the window of a removed card restarts it, and Home Assistant coming back
     * resumes what the window shows.
     * @returns {boolean}
     */
    get playsForUser() {
        return this.visible || this.playsDetached;
    }

    /** Render everything the config shapes, into an empty shadow root. */
    renderAll() {
        this.renderMain();
        this.renderDigitalPTZ();
        this.renderPTZ();
        this.renderCustomUI();
        this.renderCameraBar();
        this.renderIndicators();
        this.renderShortcuts();
        this.renderStyle();
    }

    /**
     * Rebuild the UI of an initialised card from the current config. The <video> and its stream survive: the
     * video is moved into the new player within the same task, so it does not pause.
     */
    rerender() {
        const modeEl = this.querySelector('.mode');
        const badge = (modeEl && modeEl.dataset.mode) || '';
        const tech = !!modeEl && modeEl.classList.contains('tech');
        const status = this.statusValue;

        // what the old render left outside its shadow DOM: listeners, observers, timers
        this.closeMoreMenu();
        this.stopStats();
        clearTimeout(this._indicatorTimer);
        clearInterval(this._recordTimer);
        this._recordTimer = 0;
        if (this._digitalPTZ) {
            this._digitalPTZ.destroy();
            this._digitalPTZ = null;
        }
        if (this._uiListeners) this._uiListeners.abort();
        if (this._barResize) this._barResize.disconnect();
        if (this._barMutations) this._barMutations.disconnect();
        // iOS: renderCustomUI gave the card its own requestFullscreen; without this the next render would take
        // it for the native one
        if (Object.prototype.hasOwnProperty.call(this, 'requestFullscreen')) delete this.requestFullscreen;
        this._overflowKey = undefined;
        // renderCustomUI turns them off again when `ui` is on
        this.video.controls = true;
        this.video.style.pointerEvents = '';

        this.renderAll();

        // the new markup starts from its defaults: bring it to the state of the running stream
        // a technology badge carries the title, which the new config may have changed
        if (badge) this.setStatus(badge, tech ? this.loc(this.config.title) : status, true);
        const video = this.video;
        const icon = selector => this.querySelector(selector + ' ha-icon') || {};
        icon('.volume').icon = video.muted ? 'mdi:volume-off' : 'mdi:volume-high';
        if (this.inPictureInPicture) icon('.pictureinpicture').icon = 'mdi:rectangle';
        const volume = this.querySelector('.volume');
        if (volume && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) volume.hidden = !this.hasAudio;
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) this.showSpinner(false);
        this.onmicchange(!!this.micTrack);
        this.updateRecordButton();
        // renderCustomUI starts them; a detached card gets them back from onresume()
        if (!this.isConnected) this.stopStats();
    }

    onsuspend() {
        super.onsuspend();
        this.stopStats();
    }

    onresume() {
        super.onresume();
        this.startStats();
    }

    onconnect() {
        if (!this.config || !this.hass) return false;
        // a connect that comes first (a return to view) replaces a restart's delayed one: while that is pending
        // play() does nothing (see play()), so this connect's source would stay paused
        clearTimeout(this._reconnectDelayTID);
        this._reconnectDelayTID = 0;
        if (this.config.iframe || this.config.hls) {
            // only a remote poster (a URL) applies to these streams. A go2rtc poster (a stream name) is signed on
            // every go2rtc connect: the last one would stay on a stream it does not show, and a card without
            // go2rtc streams has nothing to sign it with. A remote one is set again over anything else left there
            // (the switch itself takes a go2rtc mjpeg/mp4 frame out: dropOtherStreamFrame()).
            // Not over the frame a stream the user's pause keeps stopped shows (freezeFrame(), the gate below)
            if (!this._frozenPoster) this.video.poster = this.config.poster_remote ? this.config.poster : '';
        }
        if (this.config.iframe) {
            // the provider's own player, straight from its server: no go2rtc, no WebSocket
            const player = this.querySelector('.player');
            if (!this.isConnected || !player) return false;
            if (this.iframeEmbed.show(player, this.config.iframe, this.frameTitle)) {
                this.toggleAttribute('iframe', true);
                this.setStatus('IFRAME', this.loc(this.config.title));
            } else {
                this.setStatus('error', {key: 'iframeNotHttps'}, true);
            }
            this.updateStreamTools();
            return true;
        }
        // the user's pause stopped the stream: a return to view leaves it stopped, on its paused frame; the user's
        // play starts it again (restartStream)
        if (this.userPaused && this._pauseStopped) return false;
        if (this.config.hls) {
            // the browser plays the provider's playlist itself: no go2rtc, no WebSocket
            if (!(this.isConnected || this.playsDetached) || this.hlsActive) return false;
            this.toggleAttribute('hls', true);
            this.startHlsPlayer(this.config.hls);
            return true;
        }
        // out of the DOM only for a video that plays on in picture-in-picture (restartStream)
        if (!(this.isConnected || this.playsDetached) || this.ws || this.pc || this._connecting) return false;

        // a return to view or a manual reconnect asks at once: the pending retry would only repeat this request
        clearTimeout(this._signRetryTID);
        this._signRetryTID = 0;
        this._connecting = true;
        const seq = ++this._connectSeq;
        // an error before the WebSocket opens (unable to connect, a socket the browser refuses) leaves no mode
        this._pendingModes = [];
        this._askedModes = [];
        this._refusedModes = [];

        // while retrying, keep saying what the card waits for instead of a bare "Loading.."
        this.setStatus('Loading..', this._signFailures ? this.statusValue : undefined);

        // go2rtc's integration (WebRTC Camera 3.7.0 and later) takes a signature only with every query parameter
        // signed in it: so the stream and the poster are signed with theirs, each its own path, at the same time
        const params = this.go2rtcParams();
        let poster = this.config.poster && !this.config.poster_remote
            ? this.signPath({poster: this.config.poster}) : null;
        // a poster that cannot be signed is no reason to keep the stream waiting; alone, it is retried like one
        if (poster && params) poster = poster.catch(() => null);
        Promise.all([params ? this.signPath(params) : null, poster]).then(([url, posterURL]) => {
            if (seq !== this._connectSeq) return; // superseded by a reconnect / disconnect
            this._connecting = false;
            this._signFailures = 0;
            this.unwatchSignReady();

            if (posterURL) this.video.poster = posterURL;

            if (!url) {
                this.setStatus('IMG');
                return;
            }
            this.wsURL = 'ws' + url.substring(4);

            if (super.onconnect()) {
                this.setStatus('Loading...');
            } else {
                this.setStatus('error', {key: 'unableToConnect'});
            }
        }, er => {
            // only a refused request is asked again: a fault after signing would fail the same way every time
            if (seq !== this._connectSeq) return;
            this._connecting = false;
            this.scheduleSignRetry(er);
            // a play while held (one meanwhile found this request in flight, one asked it at once: connectNow())
            // left the element playing a source that gets nothing more: held again, so the video's own controls
            // offer play once more rather than a pause that would be the user's
            this.holdForReconnect();
        }).catch(er => {
            // a fault after signing (a WebSocket URL the browser refuses...)
            if (seq !== this._connectSeq) return;
            this._connecting = false;
            this.setStatus('error', er);
        });

        return true;
    }

    /**
     * The query of the WebRTC Camera integration's `/api/webrtc/ws` for this stream: what go2rtc plays and,
     * with `server`, which go2rtc. Null when the stream names nothing to play.
     * @returns {?Object<string, string>}
     */
    go2rtcParams() {
        const params = {};
        if (this.config.entity) params.entity = this.config.entity;
        else if (this.config.url) params.url = this.config.url;
        else return null;
        if (this.config.server) params.server = this.config.server;
        return params;
    }

    /**
     * A signed URL of the WebRTC Camera integration's `/api/webrtc/ws` with `params` in its query. The parameters
     * go into the signed path: from 3.7.0 the integration checks the signature through Home Assistant, which
     * refuses a parameter added after signing (403); earlier versions take either form.
     * @param {Object<string, string>} params
     * @returns {Promise<string>} absolute http(s) URL
     */
    signPath(params) {
        const query = Object.entries(params)
            .map(([key, value]) => key + '=' + encodeURIComponent(value)).join('&');
        return this.hass.callWS({type: 'auth/sign_path', path: '/api/webrtc/ws?' + query})
            .then(data => this.hass.hassUrl(data.path));
    }

    /**
     * Ask `auth/sign_path` again after it failed. A restarting Home Assistant drops the frontend's connection,
     * and upstream's reconnect (go2rtc's WebSocket runs through Home Assistant and closes with it) then lands
     * here while no request can get through; any error of a starting Home Assistant is passing too. The delay
     * doubles from SIGN_RETRY_FIRST up to RECONNECT_TIMEOUT, so it asks no more often than upstream reconnects,
     * and, like upstream's reconnect, for as long as it fails; the frontend's connection coming back ('ready')
     * asks at once (onSignReady). The attempt runs only while a connect would play for the user (playsForUser:
     * `visible`, always with `background`, or out of the DOM while the video plays on in picture-in-picture):
     * whatever brings it back (visibilitychange, the IntersectionObserver, connectedCallback) asks at once, and
     * the disconnect timer (also the one closing the window of a removed card arms) stops a pending retry
     * (`streaming`) through ondisconnect(), as a stream switch and a new config do. A stream the user paused stays
     * paused once it connects (VideoRTCExt.play()).
     * @param {*} er callWS's rejection: ERR_CONNECTION_LOST (bare or wrapped) or Home Assistant's {code, message}
     */
    scheduleSignRetry(er) {
        this._signFailures++;
        const err = (er && er.error) || er;
        // Home Assistant's own reason is worth showing; a lost connection is what the text already says
        const detail = isConnectionLost(er) ? undefined : String((err && (err.message || err.code)) || err);
        this.setStatus('Loading..', {key: 'signRetry', detail});
        const delay = Math.min(SIGN_RETRY_FIRST * 2 ** Math.min(this._signFailures - 1, 4), this.RECONNECT_TIMEOUT);
        const retry = () => {
            // a retry due out of sight waits rather than lapse: dropped, it would leave the disconnect timer
            // nothing to stop (`streaming`), and the backoff and the waiting text would outlive the stop
            if (!this.playsForUser) {
                this._signRetryTID = setTimeout(retry, delay);
                return;
            }
            this._signRetryTID = 0;
            this.onconnect();
        };
        this._signRetryTID = setTimeout(retry, delay);
        const conn = this.hass.connection;
        if (conn && conn !== this._signReadyConn) {
            this.unwatchSignReady();
            conn.addEventListener('ready', this.onSignReady);
            this._signReadyConn = conn;
        }
    }

    /**
     * Home Assistant's connection is back: by the time a restart is over the backoff is at RECONNECT_TIMEOUT, so
     * ask now rather than up to that long later. A retry that would play for no one (playsForUser) keeps waiting:
     * the return asks at once.
     * Stays bound (unwatchSignReady() runs later): removing a listener while 'ready' fires skips the next one.
     */
    onSignReady() {
        if (!this._signRetryTID || !this.playsForUser) return;
        // clears the pending retry; `_connecting` keeps a second request from starting meanwhile
        this.onconnect();
    }

    /** Stop listening for the connection's 'ready' (scheduleSignRetry): signed, or the connect was dropped. */
    unwatchSignReady() {
        if (this._signReadyConn) this._signReadyConn.removeEventListener('ready', this.onSignReady);
        this._signReadyConn = null;
    }

    /**
     * Drop a go2rtc connect that has yet to open its WebSocket: a signed address still to come (dropped when it
     * arrives), a sign retry, a reconnect's delayed connect.
     */
    cancelConnect() {
        this._connectSeq++;
        this._connecting = false;
        // a stream switch or a stop supersedes a reconnect still waiting to connect
        clearTimeout(this._reconnectDelayTID);
        this._reconnectDelayTID = 0;
        // a stream switch, a new config or the disconnect timer ends the retrying too
        clearTimeout(this._signRetryTID);
        this._signRetryTID = 0;
        this._signFailures = 0;
        this.unwatchSignReady();
    }

    /**
     * Only the disconnect timer (and a connect that found no playable mode) comes here while the user's pause
     * holds: every other caller ends that pause first (reconnect(), restartStream(), setConfig). It frees a
     * removed card's suspended hls.js (`streaming`), and in a hidden tab or out of view it ends a stream the pause
     * spared (a conversation) or did not stop (the browser's own HLS, an HLS recording). Such a stream stays
     * stopped until the user plays, as one stopForPause() stopped: a return to view would otherwise load it under
     * the pause, where MSE downloads on, trimming the paused position away. It keeps its paused frame in the poster
     * (freezeFrame()), under the paused badge (nothing else says so with `ui: false`, and the badge restarts it).
     */
    ondisconnect() {
        const keepStopped = this.userPaused && !!this.config && !this.config.iframe;
        if (keepStopped) this.freezeFrame();
        else this.thawFrame();
        // a stream switch or a new source: config holds the new one by now
        this.dropOtherStreamFrame();
        this.cancelConnect();
        // a hidden card or a stream switch drops the frame, so the provider's player stops downloading
        this.iframeEmbed.hide();
        this.toggleAttribute('iframe', false);
        if (this.hlsPlayer) this.hlsPlayer.stop();
        this.toggleAttribute('hls', false);
        this._errorShown = false;
        this._pendingModes = [];
        this._askedModes = [];
        this._refusedModes = [];
        this._failurePaused = false;
        this._posterMode = false;
        this._pauseStopped = keepStopped;
        this.updateStreamTools();
        super.ondisconnect();
        if (keepStopped) this.setStatus('paused', this.loc(this.config.title));
        // the teardown paused the element without a 'pause' event, and whatever connects next plays it
        this.updatePlayButton();
    }

    /**
     * True while the HLS player is on (an `hls` stream or go2rtc's HLS): playing, trying an engine, or showing
     * its final error.
     */
    get hlsActive() {
        return !!(this.hlsPlayer && this.hlsPlayer.active);
    }

    /** True after the HLS player's last engine failed (its final error is shown), until a restart or a stop. */
    get hlsFailed() {
        return !!(this.hlsPlayer && this.hlsPlayer.failed);
    }

    /**
     * Nothing to play after a final error (streamFailed): the card's own calls (connectedCallback on a return to
     * view, a closed picture-in-picture window, iOS leaving fullscreen) would only turn an element without a
     * source, or with an MSE source that waits for nothing, into a "playing" one, under a pause icon and with a
     * press of play that pauses it. A user's play restarts the stream instead (the play button,
     * bindRestartOnPlay). A pause the user made holds in VideoRTCExt.play().
     *
     * Nor while a restart waits to connect (restartStream, reconnect): the connect plays the new source, and
     * play() on the element the teardown took the source from fails with a 'pause' (Chrome), which the user's
     * gesture behind the restart (play after a pause stopped the stream) would make the user's pause.
     */
    play() {
        if (this.streamFailed || this._reconnectDelayTID) return;
        super.play();
    }

    /**
     * True while the stream shows an error that only a new connect clears: the HLS player's final error, a
     * go2rtc `mode` the browser cannot play (onnomode), a connect that failed, or go2rtc's error, a media error of
     * its MSE source (bindMediaError), MSE that is out (onmsefail) or mjpeg / mp4 with no frame (onposterfail) once
     * no mode of the connection is left trying (`_pendingModes`).
     * Nothing plays then, and pressing play tries again.
     * @returns {boolean}
     */
    get streamFailed() {
        return this.hlsFailed || (this._errorShown && !this._pendingModes.length);
    }

    /**
     * Also not after a final error (streamFailed): nothing plays then, and the pause is the card's own
     * (onStreamError), which the user's recent gesture (a reconnect that failed again at once) would otherwise
     * make the user's. Nor the card's own pause of an element it holds for a reconnect (`_failurePaused`,
     * holdForReconnect), which a recent gesture would otherwise make the user's.
     * @returns {boolean}
     */
    isUserPause() {
        return !this.streamFailed && !this._failurePaused && super.isUserPause();
    }

    /**
     * Whether the stream plays, or is about to without the user's help: the play button then shows pause, and a
     * press of it is the user's pause. Never after a final error (streamFailed) or while the user's pause holds.
     * Besides an element that plays, that is one paused only because the card has yet to give it a source (a
     * reconnect, a stream switch, a new config, the wait for a signed address, the first load): the connect that
     * gives it one plays it. A paused element with a source stays paused until someone plays it (the browser
     * paused it, or refused autoplay). Not `video.paused` alone: a teardown pauses the element without a 'pause'
     * event, so a press meant as a pause would count as a play, and the stream would play once it connects.
     * @returns {boolean}
     */
    get playIntended() {
        if (this.streamFailed || this.userPaused) return false;
        // go2rtc's mjpeg / mp4 draw their frames into the poster: the element itself never plays, and the
        // frames need no autoplay permission
        if (this._posterMode) return true;
        const video = this.video;
        if (!video.paused) return true;
        // paused by the card as go2rtc's error ended the connect, which upstream's reconnect follows after an error
        // from Home Assistant's side or a media error (closeFailedConnect), or as go2rtc's side closed the socket
        // (holdForReconnect): that connect plays it, as one after a teardown
        if (this._failurePaused) return true;
        // a browser that refused autoplay will refuse the connect's play() too
        return !this.autoplayRefused
            && [HTMLMediaElement.NETWORK_EMPTY, HTMLMediaElement.NETWORK_NO_SOURCE].includes(video.networkState);
    }

    /** @returns {string} the play button's icon: pause while playIntended, play otherwise */
    get playButtonIcon() {
        return this.playIntended ? 'mdi:pause' : 'mdi:play';
    }

    /**
     * The play button's icon: pause while the stream plays or is about to (playIntended), play wherever pressing
     * it plays or tries again. Called on every change of that: the element's 'play' / 'pause', a load or a new
     * source (renderCustomUI), the user's pause (setUserPaused), a teardown, an error.
     */
    updatePlayButton() {
        // in the bar or in the "more" menu; absent without the tool or the `ui`
        const iconEl = this.querySelector('.play ha-icon');
        if (iconEl) iconEl.icon = this.playButtonIcon;
    }

    /**
     * Also bring the play button to it: a refusal fires no event on the video.
     * @param {boolean} value
     */
    setAutoplayRefused(value) {
        super.setAutoplayRefused(value);
        this.updatePlayButton();
    }

    /**
     * Also bring the play button to it: pauseByUser() on an element that a teardown has already paused fires no
     * 'pause', and neither does a play() the element refuses. The one place every pause and play of the user's
     * passes (the play button, the element's own controls, a pause dropped as a presentation ends): a pause stops
     * the stream (stopForPause), and the end of a pause that stopped it starts the stream again, as Reload stream
     * does. The browser's own HLS, which a pause does not stop, catches up with live instead (resumePlayhead(),
     * which leaves a recording where it is): it would go on from the paused position, behind live or, once the
     * playlist's window has moved past it, nowhere.
     * @param {boolean} value
     * @param {boolean} [byEvent]
     */
    setUserPaused(value, byEvent = false) {
        const resumed = this.userPaused && !value;
        super.setUserPaused(value, byEvent);
        this.updatePlayButton();
        if (value) this.stopForPause();
        else if (this._pauseStopped) this.restartStream();
        else if (resumed && this.hlsActive && this.hlsPlayer.engine === 'native') this.resumePlayhead();
    }

    /**
     * Stop the stream for the user's pause, keeping the paused frame (stopTransport, HlsPlayer.suspend()). Spared,
     * and stopped once that ends if the pause still holds: a conversation (closing the peer connection ends it),
     * a pause taken from the video's events in picture-in-picture or iOS's native fullscreen (leaving either
     * pauses the video, a pause the card drops again: stopping for it would blank the picture and connect anew;
     * bindPictureInPicture, bindNativeFullscreen); go2rtc's MSE spared so plays again from the live edge
     * (bindLiveCatchUp()). A pause through the card's button stays when the window closes, so it stops the stream
     * at once, the window keeping the paused frame. Not stopped at all: a provider frame
     * (its own player pauses) and an HLS recording (play goes on from where it paused, which a new start would
     * lose; nothing live runs away meanwhile, and the player stops buffering by itself). The browser's own HLS
     * once it has a frame stops loading only by dropping its source, and the picture with it: WebKit's (Safari,
     * iOS) loads a paused live stream on, so there the frame goes into the poster first (freezeFrame()). Kept
     * loading where that frame cannot be kept (another origin's playlist), where the element's own controls
     * play (`ui: false`: they grey out without a source), in the picture-in-picture window until it closes, and
     * in Chromium, whose own HLS loads nothing while paused. Play then catches up with live (setUserPaused); for
     * go2rtc's HLS kept loading the WebSocket stays open too, as go2rtc would otherwise end the playlist's
     * session under it.
     */
    stopForPause() {
        if (!this.userPaused || this._pauseStopped || !this.config || this.config.iframe) return;
        if (this.micTrack || this._micPending || this._nativeFullscreen) return;
        if (this.inPictureInPicture && this.userPausedByEvent) return;
        if (this.hlsActive && this.hlsPlayer.recording) return;
        if (this.hlsActive && !this.hlsPlayer.suspend()) {
            if (this.hlsPlayer.engine === 'native' && this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
                && (IS_CHROMIUM || !this.config.ui || this.inPictureInPicture || !this.freezeFrame())) {
                return;
            }
            // nothing loaded yet, nothing left to load, or the frame kept in the poster
            this.hlsPlayer.stop();
        }
        // a signed address still to come, a sign retry, a reconnect's delayed connect
        this.cancelConnect();
        this.stopTransport();
        this._pauseStopped = true;
        // a pause during a load or a reconnect: nothing would end "Loading" now
        const modeEl = this.querySelector('.mode');
        if (modeEl && (modeEl.dataset.mode || '').startsWith('Loading')) {
            this.setStatus('paused', this.loc(this.config.title));
        }
        this.showSpinner(false);
    }

    /**
     * Keep the paused frame of a stream whose source goes (ondisconnect, the browser's own HLS in stopForPause()):
     * draw it into the poster, which the element shows once it has no source, as a JPEG that a snapshot of the
     * paused card saves (saveScreenshot). go2rtc's mjpeg / mp4 have their last frame in the poster already: it is
     * only marked as the paused one, which posterFrame would no longer take once ondisconnect() ends poster mode
     * (a pause that spared a talk, then a hidden tab's teardown). Only a frame the page may read: a canvas the
     * frame taints (the browser's own HLS from another origin) throws, and the picture goes as it would without
     * this. A frame the browser drew as nothing (WebKit has done so with its own HLS) leaves the canvas
     * transparent and is not kept either. The stream's next start puts the poster back (thawFrame()).
     * @returns {boolean} whether the poster shows the frame now
     */
    freezeFrame() {
        if (this._frozenPoster) return true;
        const video = this.video;
        if (this._posterMode && video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
            const frame = this.posterFrame;
            if (!frame) return false;
            this._frozenPoster = {frame, before: frame};
            return true;
        }
        if (this._posterMode || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
            || !video.videoWidth || !video.videoHeight) return false;
        try {
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const context = canvas.getContext('2d');
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            if (!context.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3]) return false;
            const frame = canvas.toDataURL('image/jpeg');
            this._frozenPoster = {frame, before: video.getAttribute('poster')};
            video.setAttribute('poster', frame);
            return true;
        } catch (e) {
            return false;
        }
    }

    /**
     * Put back the poster freezeFrame() replaced, as the stream starts again (ondisconnect). Not over one set
     * since (a new `poster` in setConfig): that one stays. A go2rtc mjpeg / mp4 frame it only marked replaced
     * nothing: it stays until the next frame, as their last frame does on any stop of the same stream (a switch to
     * another takes it out: dropOtherStreamFrame()).
     */
    thawFrame() {
        const frozen = this._frozenPoster;
        if (!frozen) return;
        this._frozenPoster = null;
        const video = this.video;
        if (video.getAttribute('poster') !== frozen.frame || frozen.before === frozen.frame) return;
        if (frozen.before === null) video.removeAttribute('poster');
        else video.setAttribute('poster', frozen.before);
    }

    /**
     * Take the last go2rtc mjpeg / mp4 frame out of the poster once the card shows another stream (ondisconnect,
     * after a stream switch or a new source in setConfig changed frameSourceKey()): it is no picture of that one,
     * yet it would stay until that stream's first frame, and for as long as one that draws none there (MSE,
     * WebRTC, HLS, a provider frame) plays. Also the frame the user's pause kept: the switch ends that pause. The
     * configured poster comes back: a remote one at once, a go2rtc one once the new connect has signed it
     * (onconnect), none otherwise. A reconnect of the same stream (Reload stream, upstream's reconnect, play after
     * the pause stopped it, another `mode` of it) keeps the frame till its next: it is a picture of that stream,
     * which posterFrame does not save.
     */
    dropOtherStreamFrame() {
        const source = this._posterSource;
        if (source === null || source === this.frameSourceKey()) return;
        this._posterSource = null;
        // no frame there: none yet (the configured poster stays, a signed go2rtc one too), or gone already (a new
        // `poster` in setConfig, a remote one renderMain set again, a go2rtc one a reconnect signed over it)
        if (!(this.video.getAttribute('poster') || '').startsWith('data:')) return;
        this.video.poster = this.config.poster_remote ? this.config.poster : '';
    }

    /**
     * Play a playlist, creating the player on first use.
     * @param {string} src playlist URL
     * @param {string|string[]} [engines] engine order; the current stream's `hls_engine` order by default
     */
    startHlsPlayer(src, engines = this.hlsEngines) {
        if (!this.hlsPlayer) {
            this.hlsPlayer = new HlsPlayer(this.video, {
                play: () => this.play(),
                userPaused: () => this.userPaused,
                onStatus: status => this.onHlsStatus(status),
            });
        }
        this.hlsPlayer.start(src, engines);
    }

    /**
     * go2rtc's HLS (`mode: hls` without `mse`): upstream picks it wherever the browser claims native HLS, and
     * Chromium does since v14x, yet its own HLS refuses every `data:` playlist (DEMUXER_ERROR_COULD_NOT_PARSE).
     * So Chromium skips the native engine here unless it is the only one configured (its error is then shown).
     * Trying it first would not just cost a step: its media 'error' also reaches upstream's video listener,
     * which closes the WebSocket that is still open for HLS (a reconnect, a new playlist and the same refusal
     * every RECONNECT_TIMEOUT; with `webrtc,hls` the signalling channel gone mid-negotiation). Safari and iOS
     * keep the stream's `hls_engine` order and play natively from the same `data:` URL as before, until their own
     * HLS fails on the stream once: that error closed the WebSocket too, and the playlist upstream's reconnect
     * brings would replace a working fallback with the same native failure, so later playlists skip it. The variant
     * and segments come from Home Assistant's own origin, so hls.js needs no CORS. ondisconnect() stops the
     * player (a stream started again plays, unless the user paused it: userPaused holds through every connect),
     * and a reconnect's new playlist replaces the old one: it is only
     * loaded while the user has paused the stream (HlsPlayer's `userPaused`), whether the card's renewal
     * (renewGo2rtcHls) or go2rtc's side closed the WebSocket (a go2rtc or Home Assistant restart, the browser
     * changing networks). A browser without HLS of its own (Firefox) gets the playlist only through
     * canPlayHlsWithMse(), and the player has no native engine to try there.
     * @param {string} src go2rtc's master playlist as a `data:` URL
     */
    playHlsPlaylist(src) {
        this._go2rtcHlsPlayed = false;
        this._go2rtcHlsEngine = null;
        this._go2rtcHlsSocket = this.ws;
        let engines = [].concat(this.hlsEngines || HLS_ENGINES);
        if (IS_CHROMIUM || this._go2rtcNativeFailed) {
            const others = engines.filter(engine => engine !== 'native');
            if (others.length) engines = others;
        }
        this.startHlsPlayer(src, engines);
    }

    /**
     * go2rtc's HLS where the browser has none of its own (Firefox): playHlsPlaylist() plays it with hls.js, when
     * the stream's `hls_engine` allows hls.js. With `native` only, the card leaves it to upstream, which does not
     * offer HLS there.
     * @returns {boolean}
     */
    canPlayHlsWithMse() {
        return [].concat(this.hlsEngines || HLS_ENGINES).includes('hlsjs');
    }

    /**
     * What the disconnect timer must stop, besides go2rtc's WebSocket / peer: an `hls` player and a provider frame
     * (VideoRTC knows neither), and a go2rtc connect still waiting for its signed URL, which would otherwise open
     * the WebSocket after the card has gone, or waiting to ask for it again after a failure (scheduleSignRetry):
     * ondisconnect() then cancels the retry and resets its backoff. An hls.js the user's pause suspended loads
     * nothing, and a hidden or scrolled-away card keeps it with its paused frame; a removed card still frees it,
     * keeping that frame in the poster (ondisconnect).
     * @returns {boolean}
     */
    get streaming() {
        return super.streaming || (this.hlsActive && (!this.hlsPlayer.suspended || !this.isConnected))
            || this.iframeEmbed.active || this._connecting || !!this._signRetryTID;
    }

    /**
     * hls.js plays a hold-back behind the live edge; upstream's jump to the end of the seekable range would put it
     * at the edge of its buffer (a stall, then a rebuffer at every segment). Catch up to hls.js's live position
     * instead, and only when the playhead really fell behind it. Native HLS and go2rtc keep upstream's jump, except
     * on a native recording (a finite duration; live HLS reports Infinity): its end is where playback stops.
     */
    resumePlayhead() {
        if (!this.hlsPlayer || this.hlsPlayer.engine !== 'hlsjs') {
            if (!(this.hlsActive && Number.isFinite(this.video.duration))) super.resumePlayhead();
            return;
        }
        const live = this.hlsPlayer.liveSyncPosition;
        if (typeof live === 'number' && live - this.video.currentTime > HLS_RESUME_SLACK) {
            this.video.currentTime = live;
        }
    }

    /**
     * Show what the `hls` player reports; its texts are STRINGS keys, the details come untranslated.
     * @param {HlsStatus} status
     */
    onHlsStatus(status) {
        // the engine decides the snapshot, and it changes with every attempt
        this.updateStreamTools();
        if (!this.config.hls) {
            // a native attempt followed by anything but its own 'playing': the native engine gave up on go2rtc's
            // playlist (see playHlsPlaylist)
            if (this._go2rtcHlsEngine === 'native' && status.engine !== 'native') this._go2rtcNativeFailed = true;
            this._go2rtcHlsEngine = status.engine;
        }
        if (status.state === 'loading') {
            // go2rtc's HLS comes after its WebSocket opened: the second loading step
            this.setStatus(this.config.hls ? 'Loading..' : 'Loading...');
        } else if (status.state === 'playing' || status.state === 'paused') {
            // only a playlist that played arms the renewal: one loaded paused may still be a dead one
            if (!this.config.hls && status.state === 'playing') this._go2rtcHlsPlayed = true;
            // go2rtc's HLS keeps go2rtc's own badge; updateStats() names its engine
            const badge = (this.config.hls && HLS_BADGES[status.engine]) || 'HLS';
            this.setStatus(badge, this.loc(this.config.title));
            // an attempt that loaded under the user's pause (the next engine after the browser's own HLS, which
            // a pause does not stop) stops loading now that it has a frame to keep
            if (status.state === 'paused') this.stopForPause();
        } else {
            // the last engine failed and nothing plays: the error replaces any badge, or the card stays black
            // under a stale one
            this.setStatus('error', {key: status.key, detail: status.detail}, true);
            this._failedUnpaused = !this.video.paused;
            if (!this.config.hls) this.endGo2rtcHls();
        }
        // the only signal of a final error, whose reset paused the element without a 'pause' event, and of the
        // restart that clears it
        this.updatePlayButton();
    }

    /**
     * go2rtc's HLS failed for good (the player's last engine): HLS is out of the connection's modes
     * (`_pendingModes`). A playlist that played asks go2rtc for a new one (renewGo2rtcHls). One that never played
     * would fail the same way again, so once no other mode is trying the connect has failed (streamFailed): its
     * WebSocket, idle since go2rtc sent the playlist, is closed at once and without a reconnect
     * (endFailedAttempt), as after go2rtc's own error, and play, Reload stream or a return to view tries again.
     * A WebRTC of `webrtc,hls` still trying keeps the socket for its signalling, and its own failure ends the
     * connect (onwebrtcfail). The reconnect upstream started on the browser's own HLS error (any media 'error'
     * closes the socket) goes too: with that engine alone (`hls_engine: native`, which Chromium refuses for
     * go2rtc's playlist) every reconnect brought the same failure, once per RECONNECT_TIMEOUT. Where `mode` has
     * mjpeg after HLS (`hls,mjpeg`), a playlist that never played starts that mjpeg instead (fallBackFromHls).
     */
    endGo2rtcHls() {
        // a playlist of a socket that has been replaced since (go2rtc's side closed it, or upstream did on the
        // browser's own HLS error): the new socket has asked go2rtc for HLS again, and its playlist starts the player
        // anew. Its failure must not end that socket, nor start mjpeg beside the HLS it waits for
        if (this.ws && this.ws !== this._go2rtcHlsSocket) return;
        this._pendingModes = this._pendingModes.filter(mode => mode !== 'hls');
        if (this._go2rtcHlsPlayed) this.renewGo2rtcHls();
        else if (!this.fallBackFromHls() && !this._pendingModes.length) this.endFailedAttempt();
    }

    /**
     * Also take the HLS player off the stream once mjpeg takes over (`hls,mjpeg`): its final error would count as
     * the stream's (hlsFailed, streamFailed: play blocked, the play icon, a press of it a restart). mjpeg is trying
     * from now on, or from the reconnect upstream has started; the error stays shown until mjpeg's badge replaces it,
     * as after go2rtc's own error of HLS. Not under the user's pause (one stopForPause() spared: the browser's own
     * HLS with a frame to keep): mjpeg would draw over the paused frame, and the user's play tries HLS again.
     * @returns {boolean} mjpeg has started, or the reconnect starts it
     */
    fallBackFromHls() {
        if (this.userPaused || !super.fallBackFromHls()) return false;
        this.hlsPlayer.stop();
        if (!this._pendingModes.includes('mjpeg')) this._pendingModes.push('mjpeg');
        this.updateStreamTools();
        return true;
    }

    /**
     * After go2rtc's HLS failed for good, ask go2rtc for a new playlist: the player's own restart reloads the
     * same one, whose variant names a go2rtc HLS session that go2rtc drops a few seconds after its last
     * request, so a longer outage ends in 404s. The WebSocket survives such an outage idle, and hls.js errors
     * fire no media 'error' to make upstream reconnect. Closing it runs upstream's reconnect, rate-limited to
     * RECONNECT_TIMEOUT as for a broken MSE stream. Bounded to once per playlist that played: one that fails
     * again before it plays keeps its error, and its socket is closed (endGo2rtcHls). Not while a peer connection
     * is alive (`webrtc,hls`): upstream reconnects only once it is gone, so the card would be left with neither.
     * A stream the user had paused stays paused: the new playlist is only loaded (playHlsPlaylist).
     */
    renewGo2rtcHls() {
        if (this.config.hls || !this._go2rtcHlsPlayed || !this.ws || this.pc) return;
        this._go2rtcHlsPlayed = false;
        this.ws.close();
    }

    /**
     * Whether the frame on screen can be read for a snapshot (screenFrame()): never from a provider frame (another
     * origin's document), from an `hls` stream only when its engine leaves the canvas readable, always from
     * go2rtc (same origin as Home Assistant), its HLS too: the player sees that playlist only as a `data:` URL,
     * whose origin it cannot vouch for, yet the segments come from Home Assistant. Where it cannot, a snapshot
     * comes from the server (snapshotSource).
     * @returns {boolean}
     */
    get canScreenshot() {
        if (this.iframeEmbed.active) return false;
        if (this.hlsActive && this.config.hls) return this.hlsPlayer.canvasReadable;
        return true;
    }

    /**
     * The go2rtc stream a snapshot takes a frame of on the server when the screen has none to save (serverFrame()):
     * the shown stream if it is a go2rtc one, else the card's first go2rtc stream (the one Record records), as its
     * index and the `poster` the WebRTC Camera integration takes for it. Null without a go2rtc stream, and with
     * `server`: the integration answers a `poster` from its own go2rtc whatever `server` says, so the frame could
     * be of another camera. Not checked: whether this user may have the frame (WebRTC Camera 3.7.0 refuses a user
     * who is not an administrator anything but `camera.*` and `image.*` posters); the card cannot know, so it asks
     * and says what came back.
     * @returns {?{index: number, poster: string}}
     */
    get snapshotSource() {
        if (this.config.server) return null;
        const streams = this.config.streams;
        const go2rtc = stream => !!(stream && (stream.url || stream.entity));
        const index = go2rtc(streams[this.streamID]) ? this.streamID : streams.findIndex(go2rtc);
        if (index < 0) return null;
        const stream = streams[index];
        // a `url` trimmed, as recordSource keeps it
        return {index, poster: stream.entity || String(stream.url).trim()};
    }

    /**
     * Toolbar actions the current stream cannot serve. Record is never among them: it records the first go2rtc
     * stream (or `record_url`) whatever is shown, and updateRecordButton() decides whether it exists. Nor is
     * Snapshot while the card has a go2rtc stream to take a frame from on the server (snapshotSource), even over a
     * provider frame: it is dimmed only when neither the screen nor the server can give one.
     * @returns {Set<string>}
     */
    get unavailableTools() {
        const snapshot = this.canScreenshot || !!this.snapshotSource;
        if (this.iframeEmbed.active) {
            const tools = new Set(VIDEO_TOOLS);
            // the way out of a fullscreen or picture-in-picture entered on an earlier stream stays usable;
            // fullscreenchange and leavepictureinpicture disable it once that has ended
            if (this.inFullscreen) tools.delete('fullscreen');
            if (this.inPictureInPicture) tools.delete('pip');
            if (snapshot) tools.delete('screenshot');
            return tools;
        }
        return new Set(snapshot ? [] : ['screenshot']);
    }

    /**
     * Whether the card itself is fullscreen. Not `document.fullscreenElement === this`: inside Home Assistant's
     * shadow roots that names the outermost shadow host.
     * @returns {boolean}
     */
    get inFullscreen() {
        try {
            return this.matches(':fullscreen');
        } catch (e) {
            return false; // a browser without the pseudo-class (iOS fullscreens the video itself)
        }
    }

    /**
     * Disable the tools the current stream cannot serve and enable the others. Really `disabled` (out of the tab
     * order, no keyboard activation), not just dimmed; dimmed, not hidden, so the bar keeps its width. Runs
     * whenever the stream, or the engine of an `hls` stream, changes, after every render, and as a snapshot from
     * the server starts and ends: Snapshot is disabled and `aria-busy` meanwhile, so a second press does nothing.
     */
    updateStreamTools() {
        const unavailable = this.unavailableTools;
        const focused = this.shadowRoot && this.shadowRoot.activeElement;
        for (const action of VIDEO_TOOLS) {
            const button = this.querySelector(`.controls [data-action="${action}"]`); // in the bar or in "more"
            if (!button) continue;
            const busy = action === 'screenshot' && this._snapshotBusy;
            button.disabled = unavailable.has(action) || busy;
            if (busy) button.setAttribute('aria-busy', 'true');
            else button.removeAttribute('aria-busy');
        }
        // a disabled button drops the focus to <body>: a keyboard user would lose their place in the bar. Not a
        // busy Snapshot: its neighbour would take the second press it is meant to ignore, and saveScreenshot()
        // gives the focus back once it is done
        if (focused && focused.disabled && !focused.hasAttribute('aria-busy')) this.focusNeighbour(focused);
        // the stats float over the picture, and a frame shows none of ours: an open panel would cover the
        // provider's player, with the info button disabled to close it
        if (unavailable.has('info')) this.toggleStats(false);
    }

    /**
     * Move the focus from a tool that has just been disabled to the nearest enabled one beside it (in the bar
     * or in the open "more" menu, wherever it sits), or to reconnect, which every stream keeps.
     * @param {HTMLElement} button
     */
    focusNeighbour(button) {
        const usable = el => el && el !== button && el.tagName === 'BUTTON' && !el.disabled && !el.hidden;
        const row = button.parentElement ? [...button.parentElement.children] : [];
        const at = row.indexOf(button);
        const next = row.slice(at + 1).find(usable) || row.slice(0, at).reverse().find(usable)
            || [this.querySelector('.controls [data-action="reconnect"]')].find(usable);
        // preventScroll: a stream that fails while the card is off-screen must not pull the page back to it
        if (next) next.focus({preventScroll: true});
    }

    onopen() {
        // a new socket picks its mode again: onmjpeg() / onmp4() set it, now or on a fallback to mjpeg
        this._posterMode = false;
        const result = super.onopen();
        this._askedModes = [...result];
        this._pendingModes = [...result];
        this._refusedModes = [];

        this.onmessage['stream'] = msg => {
            switch (msg.type) {
                case 'error':
                    this.onStreamError(msg.value);
                    break;
                case 'hls':
                    // the player has the playlist already (upstream's 'hls' handler runs first): its 'playing'
                    // sets the badge, as for an `hls` stream, not the playlist's arrival under a black picture
                    if (this.hlsActive) break;
                // falls through
                case 'mse':
                case 'mp4':
                case 'mjpeg':
                    this.setStatus(this.answerBadge(msg.type), this.loc(this.config.title));
                    break;
            }
        };

        return result;
    }

    /**
     * The badge of go2rtc's answer to a mode's request. go2rtc v1.7.0 and later answer mp4 as they answer MSE, with a
     * message of type `mse` (the content type of its codecs); upstream asks one socket for only one of MSE, HLS and
     * mp4 (pinned in UPSTREAM_CONTRACT), so an `mse` answer on a socket that asked for mp4 is mp4's: its badge is
     * MP4, which also names it in the stats and ends the loading spinner over its frames (SPINNERLESS_MODES).
     * go2rtc before v1.7.0 answered mp4 with a message of type `mp4`, MP4 as it is.
     * @param {string} type the answer's type: 'hls', 'mse', 'mp4' or 'mjpeg'
     * @returns {string} the badge
     */
    answerBadge(type) {
        if (type === 'mse' && this._askedModes.includes('mp4')) return 'MP4';
        return type.toUpperCase();
    }

    /**
     * go2rtc's 'error': final once no mode of the connection is left trying (noteModeError, streamFailed). A final
     * one replaces any badge, also after the stream played (an error from Home Assistant's side, or the last mode
     * out under the badge of one that went out before); one that leaves a mode trying is shown only while the
     * badge still loads (setStatus), as it may come from a mode that lost the race. A final one pauses the
     * element where it claims to play (an MSE source still waiting for data, or one that played and gets nothing
     * more), so the video's own controls offer play, as after the final HLS error, and one press of it tries
     * again (bindRestartOnPlay); its connection is closed at once (closeFailedConnect), for upstream's reconnect
     * only where the error names no mode (Home Assistant's side).
     * @param {string} value go2rtc's error text
     */
    onStreamError(value) {
        const named = this.noteModeError(value);
        // an error already shown keeps its text. A final one replaces a technology badge too: the mode that set it
        // is out (an error naming no mode, from Home Assistant's side, ends them all), so nothing plays on under it.
        // One that leaves a mode trying stays off a badge that plays: a mode losing the race to it (webrtc,mse)
        if (!this._errorShown) this.setStatus('error', value, !this._pendingModes.length);
        this.endFailedAttempt(!named);
    }

    /**
     * Once a go2rtc connect has failed (streamFailed: go2rtc's error, a WebRTC failing on its own, a media error,
     * MSE that is out (onmsefail), mjpeg / mp4 with no frame (onposterfail), or go2rtc's HLS failing for good before
     * it played, endGo2rtcHls),
     * pause the element where it claims to play (onStreamError), close the connection (closeFailedConnect), give an
     * element whose source failed one its own play button works on (replaceFailedSource), and bring the play button
     * to it.
     * @param {boolean} [reconnects] upstream's reconnect follows: an error from Home Assistant's side, a media
     *     error (closeFailedConnect)
     */
    endFailedAttempt(reconnects = false) {
        if (this.streamFailed && !this.video.paused) {
            // a 'play' event still queued from before is not a new one; this pause's event ends that
            this._failedUnpaused = true;
            this._failurePaused = true;
            this.video.pause();
        }
        if (this.streamFailed) {
            this.closeFailedConnect(reconnects);
            this.replaceFailedSource();
        }
        // a final error after one already shown changes nothing setStatus() sees
        this.updatePlayButton();
    }

    /**
     * After a final error, an MSE source that failed before its first frame (data the browser cannot parse or
     * decode while it has no metadata yet) leaves the element without a source: MEDIA_ERR_SRC_NOT_SUPPORTED,
     * NETWORK_NO_SOURCE. Chrome greys out the video's own play button then, and a play() rejects without a 'play'
     * event, so with `ui: false` only the badge would try again. An empty MediaSource waits for data instead, and
     * a press of that button reaches bindRestartOnPlay, which tries again; the next connect replaces it (upstream's
     * ondisconnect() and onmse()). Not an element with no source (nothing to replace), nor the HLS player's
     * (it handles its own errors); where the browser has no MediaSource (an iPhone's ManagedMediaSource only), the
     * badge stays the way back.
     */
    replaceFailedSource() {
        const video = this.video;
        if (!window.MediaSource || this.hlsActive || !video.error
            || video.networkState !== HTMLMediaElement.NETWORK_NO_SOURCE
            || !(video.getAttribute('src') || video.srcObject)) return;
        const ms = new MediaSource();
        const url = URL.createObjectURL(ms);
        // as upstream's onmse(): once open, the element holds it
        ms.addEventListener('sourceopen', () => URL.revokeObjectURL(url), {once: true});
        if (video.srcObject) video.srcObject = null;
        video.src = url;
    }

    /**
     * Close a go2rtc connect that has failed for good (streamFailed). go2rtc keeps its WebSocket open after its own
     * error (each request fails on its own), and so it stays after a WebRTC that fails on its own, and after its
     * HLS playlist failed in the player (go2rtc sends nothing more once it sent it): idle until the disconnect
     * timer or the user's play. Closed without a reconnect (stopTransport): another attempt would fail
     * the same way, and play, Reload stream or a return to view tries again. The element keeps its source, so an
     * MSE element keeps the play button of its own controls (`ui: false`, bindRestartOnPlay; replaceFailedSource()
     * where that source failed).
     * Where upstream's reconnect follows, the socket is closed unmarked, so its 'close' runs upstream's onclose(),
     * rate-limited to RECONNECT_TIMEOUT from the connect: an error from Home Assistant's side names no mode (the
     * WebRTC Camera integration cannot reach go2rtc), and Home Assistant closes the socket after it, so that
     * reconnect follows whatever the server does; on a media error upstream has closed it already
     * (bindMediaError). The peer connection goes first: upstream's onconnect() connects nothing while one is set,
     * upstream leaves it set on any error but its offer's, and the socket's close keeps one that connects
     * (VideoRTCExt.onclose()).
     * @param {boolean} reconnects upstream's reconnect follows (endFailedAttempt)
     */
    closeFailedConnect(reconnects) {
        if (!reconnects) {
            this.stopTransport();
            return;
        }
        this.closePeerConnection();
        if (this.ws) this.ws.close();
    }

    /**
     * WebRTC failed on its own before it played (ICE, the connection, ICE that never started after go2rtc's
     * answer, or a connection that brought no frame for MEDIA_START_TIMEOUT; go2rtc reports no error) while
     * go2rtc's WebSocket stays open (VideoRTCExt.onwebrtc(), watchPeerMedia()): it is out of the attempt, as on
     * go2rtc's 'webrtc/offer' error (noteModeError). Once no mode is left trying (an mjpeg fallback that started is
     * one), the attempt has failed (streamFailed): an error over any badge where nothing else said so, the idle
     * socket closed (closeFailedConnect), and play tries again.
     * @param {string} reason 'connect' (ICE failed or never started) or 'media' (connected, no frame)
     */
    onwebrtcfail(reason) {
        super.onwebrtcfail(reason);
        if (!this._pendingModes.includes('webrtc')) return;
        this._pendingModes = this._pendingModes.filter(mode => mode !== 'webrtc');
        if (this._pendingModes.length) return;
        // final (no mode left): over any badge, as go2rtc's final error (onStreamError); a badge of a mode that
        // went out before (MSE's error while WebRTC still tried) would otherwise stay over a stream that has ended
        if (!this._errorShown) {
            this.setStatus('error', {key: reason === 'media' ? 'webrtcNoMedia' : 'webrtcFailed'}, true);
        }
        this.endFailedAttempt();
    }

    /**
     * go2rtc's MSE brought no data MEDIA_START_TIMEOUT after go2rtc's answer, or the browser refused the answer's
     * codecs (VideoRTCExt.watchMseMedia(), onmse()): it is out of the attempt, as on go2rtc's 'mse' error
     * (noteModeError). Once no mode is left trying (an mjpeg fallback that started is one, so is a WebRTC still
     * connecting), the attempt has failed (streamFailed): the error over the MSE badge go2rtc's answer set (for
     * refused codecs it names them), the idle socket closed without a retry (closeFailedConnect), the element paused
     * with its source, and play tries again.
     * @param {string} reason 'media' (no data came) or 'codec' (the browser refused the codecs)
     * @param {string} codecs go2rtc's answer: the MIME type with the codecs MSE was asked to play
     */
    onmsefail(reason, codecs) {
        super.onmsefail(reason, codecs);
        if (!this._pendingModes.includes('mse')) return;
        this._pendingModes = this._pendingModes.filter(mode => mode !== 'mse');
        if (this._pendingModes.length) return;
        if (!this._errorShown) {
            this.setStatus('error', reason === 'codec' ? {key: 'mseCodecRefused', detail: codecs}
                : {key: 'mseNoMedia'}, true);
        }
        this.endFailedAttempt();
    }

    /**
     * go2rtc's mjpeg or mp4 drew no frame MEDIA_START_TIMEOUT after go2rtc's answer (VideoRTCExt.watchPosterMedia()):
     * it is out of the attempt, as on go2rtc's error of it (noteModeError). Once no mode is left trying (the mjpeg
     * fallback after mp4 is one, so is a WebRTC still connecting), the attempt has failed (streamFailed): the error,
     * naming the mode, over the badge go2rtc's answer set, the idle socket closed without a retry
     * (closeFailedConnect), and play tries again.
     * @param {string} mode 'mjpeg' or 'mp4'
     */
    onposterfail(mode) {
        super.onposterfail(mode);
        if (!this._pendingModes.includes(mode)) return;
        this._pendingModes = this._pendingModes.filter(pending => pending !== mode);
        if (this._pendingModes.length) return;
        if (!this._errorShown) this.setStatus('error', {key: mode === 'mp4' ? 'mp4NoMedia' : 'mjpegNoMedia'}, true);
        this.endFailedAttempt();
    }

    /**
     * Take a go2rtc error off the modes still trying (`_pendingModes`). go2rtc starts an error with the request
     * that failed ('mse: …', 'webrtc/offer: …'), and WebRTC gives up only on its offer's error, as upstream's
     * handler does. An error that names none of the modes (Home Assistant's side of the connection) ends them
     * all. Where `mode` has mjpeg, upstream falls back to it on an error of the first mode it started: mjpeg is
     * then trying.
     * @param {string} value go2rtc's error text
     * @returns {boolean} the error names a mode the connection asked for: go2rtc's own, not Home Assistant's side
     */
    noteModeError(value) {
        const text = String(value || '');
        const asked = this._askedModes;
        const named = asked.some(mode => text.indexOf(mode) === 0);
        if (named) {
            this._pendingModes = this._pendingModes.filter(mode => text.indexOf(mode) !== 0
                || (mode === 'webrtc' && !text.includes('webrtc/offer')));
            this._refusedModes.push(...asked.filter(mode => mode !== 'webrtc' && text.indexOf(mode) === 0));
        } else {
            this._pendingModes = [];
        }
        const first = asked[0];
        if (this.mode.includes('mjpeg') && first && first !== 'mjpeg' && text.indexOf(first) === 0) {
            if (!asked.includes('mjpeg')) asked.push('mjpeg');
            if (!this._pendingModes.includes('mjpeg')) this._pendingModes.push('mjpeg');
        }
        return named;
    }

    /**
     * The browser can play none of the stream's `mode` (go2rtc's `mode: hls` with `hls_engine: native` in
     * Firefox, `webrtc` where WebRTC is turned off): an error instead of "Loading...". An HLS mode gets the text
     * an `hls` stream shows there; any other names the mode. Not retried: another connect would fail the same
     * way, so only the user's Reconnect or play, or a return to view tries again (streamFailed; the next
     * connect's ondisconnect() clears it).
     */
    onnomode() {
        super.onnomode();
        const key = this.mode.includes('hls') ? 'hlsUnsupported' : 'modeUnsupported';
        this.setStatus('error', {key, detail: key === 'modeUnsupported' ? this.mode : undefined}, true);
    }

    /**
     * mjpeg: frames into the poster, the element never plays (playIntended) until WebRTC wins (onpcvideo). Started
     * late as upstream's fallback (an error of the first mode, a WebRTC, MSE, mp4 or go2rtc's HLS that failed on its
     * own), it is trying from now on.
     */
    onmjpeg() {
        // a fallback from mp4 keeps that mode's frames as this connection's
        if (!this._posterMode) this._posterBefore = this.video.getAttribute('poster');
        this._posterMode = true;
        this._posterSource = this.frameSourceKey();
        if (!this._askedModes.includes('mjpeg')) this._askedModes.push('mjpeg');
        if (!this._pendingModes.includes('mjpeg')) this._pendingModes.push('mjpeg');
        super.onmjpeg();
        this.updatePlayButton();
    }

    /** mp4: frames into the poster, the element never plays (playIntended) until WebRTC wins (onpcvideo). */
    onmp4() {
        if (!this._posterMode) this._posterBefore = this.video.getAttribute('poster');
        this._posterMode = true;
        this._posterSource = this.frameSourceKey();
        super.onmp4();
        this.updatePlayButton();
    }

    /**
     * Upstream's, which picks between WebRTC's first frame and the socket's mode (pcState OPEN: WebRTC won and the
     * socket is closed; CLOSED: MSE kept, the peer connection dropped), then the card's side of that outcome.
     * @param {HTMLVideoElement} ev upstream's helper video, on the first 'loadeddata' of the connection's tracks
     */
    onpcvideo(ev) {
        super.onpcvideo(ev);

        if (this.pcState === WebSocket.CLOSED) {
            // lost to MSE (its codecs rank higher) and dropped: no longer trying, so MSE's own failure ends the
            // attempt (onmsefail(), go2rtc's 'mse' error)
            this._pendingModes = this._pendingModes.filter(mode => mode !== 'webrtc');
        } else {
            // WebRTC won (upstream closed go2rtc's socket): the mp4 frames, or the mjpeg fallback, drew into the
            // poster until now; from here the element itself plays, may be paused or refused (playIntended), and
            // its frame is the one to keep (freezeFrame())
            this._posterMode = false;
            if (this.hlsActive && !this.config.hls) {
                // WebRTC won over go2rtc's HLS (`mode: webrtc,hls`): upstream only puts its stream over the
                // playlist, while the player would keep downloading (hls.js) and report over the RTC badge.
                // Stopping it reloads the element, which leaves it paused
                this.hlsPlayer.stop();
                this.play();
            }
            this.setStatus('RTC', this.loc(this.config.title));
            // the 'play' of upstream's play() brings the icon too, but a refused or held one brings no event
            this.updatePlayButton();
        }
    }

    renderMain() {
        // a rebuild (setConfig on a live card) replaces the whole content of the existing root
        const first = !this.shadowRoot;
        const shadow = this.shadowRoot || this.attachShadow({mode: 'open'});
        shadow.innerHTML = `
        <style>
            :host {
                display: flex;
                flex-direction: column;
                /* pinned to a fixed-height slot (Sections rows); height stays auto, so a stack still
                   stretches it: a % height would block that, a % min/max is ignored when indefinite */
                min-height: 100%;
                max-height: 100%;
            }
            ha-card {
                width: 100%;
                height: 100%;
                box-sizing: border-box; /* the border stays inside, so the card is exactly as wide as the tray */
                /* in a fixed-height slot the card, and the player in it, give way to the open tray */
                flex: 1 1 auto;
                min-height: 0;
                z-index: 1; /* over the status tray that slides out from under it */
                margin: auto;
                overflow: hidden;
                position: relative;
                display: flex;
                flex-direction: column;
            }
            ha-icon {
                color: white;
                cursor: pointer;
            }
            [hidden] {
                display: none !important;
            }
            .player {
                background-color: black;
                width: 100%;
                flex: 0 1 auto;
                min-height: 0;
                aspect-ratio: var(--aic-aspect-ratio, 16 / 9); /* reserve height before the video loads */
                position: relative; /* important for Safari */
                overflow: hidden;
            }
            .player:active {
                cursor: move; /* important for zoom-controller */
            }
            .player .ptz-transform {
                width: 100%;
                height: 100%;
            }
            .player iframe.embed {
                position: absolute;
                inset: 0;
                width: 100%;
                height: 100%;
                border: 0;
                background: black;
            }
            :host([iframe]) .player .ptz-transform {
                visibility: hidden;
            }
            .header {
                position: absolute;
                top: 10px;
                left: 10px;
                right: 10px;
                display: flex;
                justify-content: space-between;
                align-items: flex-start;
                gap: 8px;
                pointer-events: none;
            }
            .status, .mode {
                color: rgba(255, 255, 255, 0.92);
                background: rgba(28, 28, 30, 0.45);
                backdrop-filter: blur(20px) saturate(180%);
                -webkit-backdrop-filter: blur(20px) saturate(180%);
                border: 0.5px solid rgba(255, 255, 255, 0.16);
                border-radius: 999px;
                padding: 3px 9px;
                font: 600 11px/16px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
                letter-spacing: 0.2px;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                min-width: 0;
            }
            .indicators {
                display: flex;
                flex-wrap: wrap;
                gap: 6px;
                min-width: 0;
            }
            .indicator {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                padding: 3px 10px 3px 7px;
                border-radius: 999px;
                color: #fff;
                background: color-mix(in srgb, var(--aic-indicator, #db4437) 82%, transparent);
                backdrop-filter: blur(20px) saturate(180%);
                -webkit-backdrop-filter: blur(20px) saturate(180%);
                font: 600 11px/16px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
                letter-spacing: 0.2px;
                white-space: nowrap;
                animation: aic-badge-in 0.25s ease-out;
            }
            .indicator ha-icon {
                --mdc-icon-size: 14px;
                color: inherit;
                cursor: default;
            }
            @keyframes aic-badge-in {
                from { opacity: 0; transform: translateY(-4px); }
                to { opacity: 1; transform: none; }
            }
            @media (prefers-reduced-motion: reduce) {
                .indicator { animation: none; }
            }
            .status:empty, .mode:empty, .ui-on .mode.tech {
                display: none;
            }
            .mode {
                margin-left: auto;
                cursor: pointer;
                pointer-events: auto;
            }
            video {
                width: 100% !important;
                height: 100% !important;
                aspect-ratio: var(--aic-aspect-ratio, 16 / 9);
                display: block;
                object-fit: contain;
                background: black;
            }
            :host(:fullscreen) ha-card, :fullscreen ha-card {
                /* repeats flex/min-height at (0,2,1): a config ha-card rule, inserted later, cannot override these two in fullscreen */
                flex: 1 1 auto;
                min-height: 0;
                border-radius: 0;
                background: black;
            }
            :host(:fullscreen) .player, :fullscreen .player {
                flex: 1 1 auto;
                height: auto;
                min-height: 0;
                aspect-ratio: unset;
            }
            :host(:fullscreen) video, :fullscreen video {
                width: 100% !important;
                height: 100% !important;
                object-fit: contain !important;
                aspect-ratio: unset !important;
                border-radius: 0 !important;
                background: black !important;
            }
        </style>
        <ha-card class="card">
            <div class="player">
                <div class="ptz-transform"></div>
            </div>
            <div class="header">
                <div class="status"></div>
                <div class="mode"></div>
            </div>
        </ha-card>
        `;

        this.querySelector = selectors => this.shadowRoot.querySelector(selectors);
        this.querySelector('.ptz-transform').appendChild(this.video);

        const mode = this.querySelector('.mode');
        // with `ui: false` the only reload, also after the final HLS error, when Chrome greys out the video's own
        // play (bindRestartOnPlay)
        mode.addEventListener('click', () => {
            if (this.config.streams.length > 1) this.nextStream(true);
            else this.reconnect();
        });

        // a new card only: a live one follows a change of `muted` in applyLiveConfig, and keeps what the volume
        // button set otherwise
        if (first && this.config.muted) this.video.muted = true;
        if (this.config.poster_remote) this.video.poster = this.config.poster;
    }

    renderDigitalPTZ() {
        if (this.config.digital_ptz === false) return;
        this._digitalPTZ = new DigitalPTZ(
            this.querySelector('.player'),
            this.querySelector('.player .ptz-transform'),
            this.video,
            Object.assign({}, this.config.digital_ptz, {persist_key: this.storageKey})
        );
    }

    /**
     * What this card's state in the browser (digital zoom, camera panel) is remembered under: its first stream's
     * source, whatever stream is shown, so every card keeps its own and a stream switch or an edit does not swap
     * it. `url` first keeps the keys go2rtc cards already have.
     * @returns {string}
     */
    get storageKey() {
        const first = this.config.streams[0] || {};
        return first.url || first.entity || first.hls || first.iframe || '';
    }

    /** PTZ buttons go to the camera bar under the video instead of floating over it. */
    get ptzInBar() {
        return !!(this.config.ui && this.config.ptz && this.config.ptz.service && this.config.ptz.position === 'bar');
    }

    get hasCameraBar() {
        return this.ptzInBar || !!this.config.preset || !!(this.config.toggles && this.config.toggles.length)
            || this.talkPlace === 'panel';
    }

    /**
     * Call the PTZ service with the `data_<path>` payload, if configured.
     * @param {string} path e.g. 'left', 'start_left', 'long_left'
     */
    ptzCall(path) {
        const data = this.config.ptz['data_' + path];
        if (!data || !this.hass) return;
        const [domain, service] = this.config.ptz.service.split('.', 2);
        this.hass.callService(domain, service, data);
    }

    renderPTZ() {
        if (!this.config.ptz || !this.config.ptz.service || this.ptzInBar) return;

        let hasMove = false;
        let hasZoom = false;
        let hasHome = false;
        for (const prefix of ['', '_start', '_end', '_long']) {
            hasMove = hasMove || this.config.ptz['data' + prefix + '_right'];
            hasMove = hasMove || this.config.ptz['data' + prefix + '_left'];
            hasMove = hasMove || this.config.ptz['data' + prefix + '_up'];
            hasMove = hasMove || this.config.ptz['data' + prefix + '_down'];

            hasZoom = hasZoom || this.config.ptz['data' + prefix + '_zoom_in'];
            hasZoom = hasZoom || this.config.ptz['data' + prefix + '_zoom_out'];

            hasHome = hasHome || this.config.ptz['data' + prefix + '_home'];
        }

        const card = this.querySelector('.card');
        card.insertAdjacentHTML('beforebegin', `
            <style>
                .ptz {
                    position: absolute;
                    top: 50%;
                    right: 10px;
                    transform: translateY(-50%);
                    display: flex;
                    flex-direction: column;
                    gap: 10px;
                    z-index: 2;
                    transition: opacity .3s ease-in-out;
                    opacity: ${parseFloat(this.config.ptz.opacity) || 0.4};
                }
                .ptz:hover {
                    opacity: 1 !important;
                }
                /* over a provider frame the buttons would cover its own controls and take their clicks; the
                   camera bar's PTZ (position: bar) stays, it covers nothing */
                :host([iframe]) .ptz {
                    display: none;
                }
                .ptz-move {
                    position: relative;
                    background-color: rgba(0, 0, 0, 0.3);
                    border-radius: 50%;
                    width: 80px;
                    height: 80px;
                    display: ${hasMove ? 'block' : 'none'};
                }
                .ptz-zoom {
                    position: relative;
                    width: 80px;
                    height: 40px;
                    background-color: rgba(0, 0, 0, 0.3);
                    border-radius: 4px;
                    display: ${hasZoom ? 'block' : 'none'};
                }
                .ptz-home {
                    position: relative;
                    width: 40px;
                    height: 40px;
                    background-color: rgba(0, 0, 0, 0.3);
                    border-radius: 4px;
                    align-self: center;
                    display: ${hasHome ? 'block' : 'none'};
                }
                .up {
                    position: absolute;
                    top: 5px;
                    left: 50%;
                    transform: translateX(-50%);
                }
                .down {
                    position: absolute;
                    bottom: 5px;
                    left: 50%;
                    transform: translateX(-50%);
                }
                .left {
                    position: absolute;
                    left: 5px;
                    top: 50%;
                    transform: translateY(-50%);
                }
                .right {
                    position: absolute;
                    right: 5px;
                    top: 50%;
                    transform: translateY(-50%);
                }
                .zoom_out {
                    position: absolute;
                    left: 5px;
                    top: 50%;
                    transform: translateY(-50%);
                }
                .zoom_in {
                    position: absolute;
                    right: 5px;
                    top: 50%;
                    transform: translateY(-50%);
                }
                .home {
                    position: absolute;
                    top: 50%;
                    left: 50%;
                    transform: translate(-50%, -50%);
                }
            </style>
        `);
        // inside .player so the buttons stay centred on the video, not on video + control bar
        this.querySelector('.player').insertAdjacentHTML('beforeend', `
            <div class="ptz">
                <div class="ptz-move">
                    <ha-icon class="right" icon="mdi:arrow-right"></ha-icon>
                    <ha-icon class="left" icon="mdi:arrow-left"></ha-icon>
                    <ha-icon class="up" icon="mdi:arrow-up"></ha-icon>
                    <ha-icon class="down" icon="mdi:arrow-down"></ha-icon>
                </div>
                <div class="ptz-zoom">
                    <ha-icon class="zoom_in" icon="mdi:plus"></ha-icon>
                    <ha-icon class="zoom_out" icon="mdi:minus"></ha-icon>
                </div>
                <div class="ptz-home">
                    <ha-icon class="home" icon="mdi:home"></ha-icon>
                </div>
            </div>
        `);

        const handle = path => this.ptzCall(path);
        const ptz = this.querySelector('.ptz');
        for (const [start, end] of [['touchstart', 'touchend'], ['mousedown', 'mouseup']]) {
            ptz.addEventListener(start, startEvt => {
                const {className} = startEvt.target;
                startEvt.preventDefault();
                startEvt.stopPropagation(); // do not start a digital PTZ pan on .player
                handle('start_' + className);
                window.addEventListener(end, endEvt => {
                    endEvt.preventDefault();
                    handle('end_' + className);
                    if (endEvt.timeStamp - startEvt.timeStamp > 400) {
                        handle('long_' + className);
                    } else {
                        handle(className);
                    }
                }, {once: true});
            });
        }
    }

    /**
     * Camera panel under the toolbar, opened by its button: talk (`talk: panel`), PTZ pad, presets,
     * and labelled toggles. Needs `ui` (it reuses the bar's styles and theme variables).
     */
    renderCameraBar() {
        if (!this.config.ui || !this.hasCameraBar) return;

        const ptz = this.config.ptz || {};
        const has = path => ['', 'start_', 'end_', 'long_'].some(prefix => ptz['data_' + prefix + path]);
        const pad = this.ptzInBar ? PTZ_BAR_BUTTONS.filter(([path]) => has(path)) : [];
        this._toggles = (this.config.toggles || []).map(item => typeof item === 'string' ? {entity: item} : item);

        this.querySelector('.card').insertAdjacentHTML('beforebegin', `
            <style>
                .panel {
                    display: grid;
                    grid-template-rows: 0fr;
                    transition: grid-template-rows 0.25s var(--aic-ease);
                }
                .panel.open {
                    grid-template-rows: 1fr;
                }
                .panel-inner {
                    overflow: hidden;
                    min-height: 0;
                }
                .panel-body {
                    display: flex;
                    flex-direction: column;
                    gap: 12px;
                    padding: 4px 12px 12px;
                    color: var(--aic-fg);
                }
                .panel-row {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    min-width: 0;
                }
                /* reset with zero specificity, so the component rules below win */
                :where(.panel) button, :where(.panel) select {
                    appearance: none;
                    -webkit-appearance: none;
                    border: 0;
                    margin: 0;
                    font: inherit;
                    color: inherit;
                    cursor: pointer;
                    -webkit-tap-highlight-color: transparent;
                }
                .panel button:focus-visible, .panel select:focus-visible {
                    outline: 2px solid var(--aic-accent);
                    outline-offset: 2px;
                }
                /* apart: Firefox before 121 has no :has() and would drop the whole selector list */
                .chip:has(select:focus-visible) {
                    outline: 2px solid var(--aic-accent);
                    outline-offset: 2px;
                }
                .panel ha-icon {
                    color: inherit;
                    --mdc-icon-size: 20px;
                    pointer-events: none;
                    flex: none;
                }
                /* HA control buttons: 42px, radius 12px, neutral tint at 20% */
                .ctl {
                    height: var(--aic-ctl-h);
                    min-width: var(--aic-ctl-h);
                    padding: 0;
                    border-radius: var(--aic-ctl-r);
                    background: var(--aic-fill);
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    flex: none;
                    transition: background 0.18s ease-in-out, transform 0.12s ease-in-out;
                    touch-action: manipulation;
                }
                .ctl:hover {
                    background: var(--aic-fill-hover);
                }
                .ctl:active {
                    transform: scale(0.94);
                }
                .pad {
                    display: flex;
                    gap: 8px;
                    flex: none;
                }
                .panel .talk {
                    height: var(--aic-ctl-h);
                    border-radius: var(--aic-ctl-r);
                }
                .preset {
                    position: relative;
                    flex: 1 1 auto;
                    min-width: 120px;
                }
                .preset select {
                    width: 100%;
                    height: var(--aic-ctl-h);
                    padding: 0 36px 0 42px;
                    border-radius: var(--aic-ctl-r);
                    background: var(--aic-fill);
                    font-size: 14px;
                    font-weight: 500;
                    text-overflow: ellipsis;
                    transition: background 0.18s ease-in-out;
                }
                .preset select:hover {
                    background: var(--aic-fill-hover);
                }
                .preset select:disabled {
                    opacity: 0.5;
                    cursor: default;
                }
                .preset ha-icon {
                    position: absolute;
                    top: 50%;
                    transform: translateY(-50%);
                }
                .preset .lead { left: 12px; color: var(--aic-muted); }
                .preset .chevron { right: 10px; color: var(--aic-muted); }
                /* labelled toggles: HA badge-like pills, tinted when on */
                .chips {
                    display: flex;
                    flex-wrap: wrap;
                    gap: 8px;
                }
                .chip {
                    position: relative;
                    height: 36px;
                    padding: 0 14px 0 10px;
                    border-radius: 18px;
                    background: transparent;
                    box-shadow: inset 0 0 0 1px var(--aic-line);
                    color: var(--aic-muted);
                    display: inline-flex;
                    align-items: center;
                    gap: 6px;
                    font-size: 13px;
                    font-weight: 500;
                    white-space: nowrap;
                    cursor: pointer;
                    transition: background 0.18s ease-in-out, color 0.18s ease-in-out, box-shadow 0.18s ease-in-out, transform 0.12s ease-in-out;
                }
                .chip ha-icon { --mdc-icon-size: 18px; }
                .chip:hover {
                    background: var(--aic-fill);
                }
                /* actions are filled buttons, so they never read as an "off" switch */
                .chip.action {
                    background: var(--aic-fill);
                    box-shadow: none;
                    color: var(--aic-fg);
                }
                .chip.action:hover {
                    background: var(--aic-fill-hover);
                }
                .chip.action:active {
                    transform: scale(0.96);
                }
                .chip.on, .chip.fired {
                    background: var(--aic-accent-fill);
                    box-shadow: none;
                    color: var(--aic-accent);
                }
                .chip:disabled, .chip.disabled {
                    opacity: 0.45;
                    cursor: default;
                }
                .chip .value {
                    opacity: 0.75;
                }
                .chip select {
                    position: absolute;
                    inset: 0;
                    width: 100%;
                    height: 100%;
                    opacity: 0;
                    font-size: 16px; /* no iOS zoom on focus */
                }
                @container (max-width: 419px) {
                    .panel-row { flex-wrap: wrap; }
                    .preset { flex: 1 1 100%; }
                }
                @media (prefers-reduced-motion: reduce) {
                    .panel { transition: none; }
                }
            </style>
        `);

        const padHTML = pad.length ? `<div class="pad" role="group">${pad.map(([path, icon]) => `
            <button type="button" class="ctl" data-ptz="${path}" data-i18n="ptz_${path}"><ha-icon icon="${icon}"></ha-icon></button>
        `).join('')}</div>` : '';
        const presetHTML = this.config.preset ? `
            <label class="preset">
                <ha-icon class="lead" icon="mdi:star-outline"></ha-icon>
                <select data-i18n="preset"></select>
                <ha-icon class="chevron" icon="mdi:chevron-down"></ha-icon>
            </label>` : '';
        // actions (scripts, buttons: quick replies) get their own row above everything else,
        // they are what you reach for during a call; switches and selects go last
        const isAction = item => !!ACTION_SERVICES[item.entity.split('.')[0]];
        const chipRow = (cls, test, render) => {
            const html = this._toggles.map((item, index) => test(item) ? render(item, index) : '').join('');
            return html ? `<div class="chips ${cls}">${html}</div>` : '';
        };
        const iconOf = item => `<ha-icon icon="${escapeHTML(item.icon || 'mdi:toggle-switch-outline')}"></ha-icon>`;
        const actionsHTML = chipRow('actions', isAction, (item, index) =>
            `<button type="button" class="chip action" data-run="${index}">${iconOf(item)}<span class="label"></span></button>`);
        const chipsHTML = chipRow('switches', item => !isAction(item), (item, index) => item.entity.startsWith('select.')
            ? `<label class="chip" data-pick="${index}">${iconOf(item)}<span class="label"></span><span class="value"></span><select></select></label>`
            : `<button type="button" class="chip" data-toggle="${index}" aria-pressed="false">${iconOf(item)}<span class="label"></span></button>`);
        const rowHTML = padHTML || presetHTML || this.talkPlace === 'panel'
            ? `<div class="panel-row">${this.talkPlace === 'panel' ? '<span class="talk-slot"></span>' : ''}${padHTML}${presetHTML}</div>` : '';

        this.querySelector('.ui').insertAdjacentHTML('beforeend', `
            <div class="panel"><div class="panel-inner"><div class="panel-body">${actionsHTML}${rowHTML}${chipsHTML}</div></div></div>
        `);
        const panel = this.querySelector('.panel');

        // `talk: panel` moves the talk button from the toolbar into the panel
        const slot = panel.querySelector('.talk-slot');
        if (slot) {
            slot.replaceWith(this.querySelector('.talk'));
            this.updatePrimaryGroup();
        }

        // open / closed is remembered per camera in this browser
        const storageKey = 'speakeasy-card:panel:' + this.storageKey;
        let open = false;
        try {
            open = localStorage.getItem(storageKey) === '1';
        } catch (e) { /* storage may be blocked */ }
        const toggle = this.querySelector('.tools .panel-toggle');
        const setOpen = value => {
            panel.classList.toggle('open', value);
            panel.querySelector('.panel-inner').inert = !value;
            toggle.classList.toggle('on', value);
            toggle.setAttribute('aria-expanded', String(value));
        };
        toggle.hidden = false;
        setOpen(open);
        // a panel that holds only Talk goes with it on a stream that cannot talk
        this.updateTalkButton();
        toggle.addEventListener('click', () => {
            open = !open;
            setOpen(open);
            try {
                localStorage.setItem(storageKey, open ? '1' : '0');
            } catch (e) { /* ignore */ }
        });

        // PTZ: press / release / long press, same payload semantics as the overlay
        panel.addEventListener('pointerdown', startEvt => {
            const button = startEvt.target.closest('[data-ptz]');
            if (!button || startEvt.button > 0) return;
            const path = button.dataset.ptz;
            startEvt.preventDefault();
            this.ptzCall('start_' + path);
            window.addEventListener('pointerup', endEvt => {
                this.ptzCall('end_' + path);
                this.ptzCall((endEvt.timeStamp - startEvt.timeStamp > 400 ? 'long_' : '') + path);
            }, {once: true});
        });
        panel.addEventListener('click', ev => {
            const ptzButton = ev.target.closest('[data-ptz]');
            if (ptzButton && ev.detail === 0) this.ptzCall(ptzButton.dataset.ptz); // keyboard
            const chip = ev.target.closest('[data-toggle]');
            if (chip && this.hass) {
                const item = this._toggles[parseInt(chip.dataset.toggle, 10)];
                this.hass.callService('homeassistant', 'toggle', {entity_id: item.entity});
            }
            const run = ev.target.closest('[data-run]');
            if (run && this.hass) {
                const item = this._toggles[parseInt(run.dataset.run, 10)];
                const [domain, service] = ACTION_SERVICES[item.entity.split('.')[0]];
                // a short tint confirms the tap; a running script stays tinted via its state
                run.classList.add('fired');
                clearTimeout(run._firedTimer);
                run._firedTimer = setTimeout(() => run.classList.remove('fired'), 1200);
                Promise.resolve(this.hass.callService(domain, service, {entity_id: item.entity}))
                    .catch(err => this.notify(this.t('actionFailed') + ': ' + (err && err.message || err)));
            }
        });
        panel.querySelectorAll('[data-pick] select').forEach(pick => {
            pick.addEventListener('change', () => {
                const item = this._toggles[parseInt(pick.parentElement.dataset.pick, 10)];
                if (this.hass && pick.value) {
                    this.hass.callService('select', 'select_option', {entity_id: item.entity, option: pick.value});
                }
            });
        });

        const select = panel.querySelector('.preset select');
        if (select) {
            select.addEventListener('change', () => {
                const option = select.value;
                select.value = ''; // an action, not a state: the same preset can be chosen again
                if (option && this.hass) {
                    this.hass.callService('select', 'select_option', {entity_id: this.config.preset, option});
                }
            });
        }

        this._presetOptions = null;
        this.applyLabels();
        this.updateCameraBar();
    }

    /**
     * Event badges (motion, person, doorbell), shown only while active: in the status tray under the
     * card, so they never cover the picture; over the video when the control bar is off.
     */
    renderIndicators() {
        this._indicators = (this.config.indicators || []).map(item => typeof item === 'string' ? {entity: item} : item);
        if (!this._indicators.length) return;
        const statusBody = this.querySelector('.status-bar-body');
        (statusBody || this.querySelector('.status')).insertAdjacentHTML(statusBody ? 'afterbegin' : 'afterend', `<div class="indicators" role="status">${
            this._indicators.map((item, index) => `
                <span class="indicator" data-indicator="${index}"${item.color ? ` style="--aic-indicator: ${escapeHTML(item.color)}"` : ''} hidden>
                    <ha-icon icon="${escapeHTML(item.icon || 'mdi:alert-circle-outline')}"></ha-icon><span class="label"></span>
                </span>`).join('')}</div>`);
        this.updateIndicators();
    }

    /**
     * A `binary_sensor` (or any on/off entity) shows while `on`; an `event` entity, whose state is
     * the time of its last event, shows for `hold` seconds after it (default 60).
     */
    updateIndicators() {
        const root = this.shadowRoot ? this.querySelector('.indicators') : null;
        if (!root || !this.hass) return;
        const now = Date.now();
        let nextExpiry = Infinity;
        root.querySelectorAll('[data-indicator]').forEach(badge => {
            const item = this._indicators[parseInt(badge.dataset.indicator, 10)];
            const state = this.hass.states[item.entity];
            let active = false;
            if (state && item.entity.startsWith('event.')) {
                const until = Date.parse(state.state) + (item.hold || 60) * 1000;
                active = until > now;
                if (active) nextExpiry = Math.min(nextExpiry, until);
            } else if (state) {
                active = state.state === 'on';
            }
            badge.hidden = !active;
            badge.querySelector('.label').textContent =
                this.loc(item.name) || (state && state.attributes.friendly_name) || item.entity;
        });
        this.updateStatusBar();
        clearTimeout(this._indicatorTimer);
        if (nextExpiry < Infinity) {
            this._indicatorTimer = setTimeout(() => this.updateIndicators(), nextExpiry - now + 50);
        }
    }

    /** Sync toggles and the preset list with Home Assistant state. */
    updateCameraBar() {
        const panel = this.shadowRoot ? this.querySelector('.panel') : null;
        if (!panel || !this.hass) return;
        const states = this.hass.states;
        const nameOf = (item, state) => this.loc(item.name) || (state && state.attributes.friendly_name) || item.entity;

        panel.querySelectorAll('[data-toggle]').forEach(chip => {
            const item = this._toggles[parseInt(chip.dataset.toggle, 10)];
            const state = states[item.entity];
            const on = !!state && state.state === 'on';
            chip.classList.toggle('on', on);
            chip.setAttribute('aria-pressed', String(on));
            chip.disabled = !state || state.state === 'unavailable';
            chip.querySelector('.label').textContent = nameOf(item, state);
        });

        panel.querySelectorAll('[data-run]').forEach(chip => {
            const item = this._toggles[parseInt(chip.dataset.run, 10)];
            const state = states[item.entity];
            chip.classList.toggle('on', !!state && state.state === 'on'); // a script while it runs
            chip.disabled = !state || state.state === 'unavailable';
            chip.querySelector('.label').textContent = nameOf(item, state);
        });

        panel.querySelectorAll('[data-pick]').forEach(chip => {
            const item = this._toggles[parseInt(chip.dataset.pick, 10)];
            const state = states[item.entity];
            const value = state ? state.state : '';
            const options = (state && state.attributes.options) || [];
            const labels = item.options || {};
            const label = option => this.loc(labels[option]) || option;
            const select = chip.querySelector('select');
            const key = options.map(label).join('\n');
            if (select.dataset.key !== key) {
                select.dataset.key = key;
                select.innerHTML = options.map(option =>
                    `<option value="${escapeHTML(option)}">${escapeHTML(label(option))}</option>`).join('');
            }
            select.value = options.includes(value) ? value : '';
            const unavailable = !state || value === 'unavailable' || !options.length;
            select.disabled = unavailable;
            chip.classList.toggle('disabled', unavailable);
            chip.classList.toggle('on', (item.on_states || ['on']).includes(value));
            chip.querySelector('ha-icon').icon = (item.icons && item.icons[value]) || item.icon || 'mdi:form-dropdown';
            const name = nameOf(item, state);
            chip.querySelector('.label').textContent = name;
            chip.querySelector('.value').textContent = unavailable ? '' : label(value);
            select.setAttribute('aria-label', unavailable ? name : `${name}: ${label(value)}`);
        });

        const select = panel.querySelector('.preset select');
        if (!select) return;
        const state = states[this.config.preset];
        const options = (state && state.attributes.options) || [];
        const key = this.uiLang + '\n' + options.join('\n');
        if (key === this._presetOptions) return;
        this._presetOptions = key;
        const placeholder = this.t(options.length ? 'preset' : 'noPresets');
        select.innerHTML = `<option value="" disabled selected hidden>${escapeHTML(placeholder)}</option>` +
            options.map(option => `<option value="${escapeHTML(option)}">${escapeHTML(option)}</option>`).join('');
        select.value = '';
        select.disabled = !options.length || state.state === 'unavailable';
    }

    /**
     * Snapshot: save the frame on screen (screenFrame()); where the screen has none to give (no frame yet, a final
     * error, a poster from elsewhere, a provider frame, an `hls` canvas the browser will not let the card read),
     * a frame from the server (serverFrame()) of the shown go2rtc stream, else of the card's first one, which a
     * notice then names. Either is saved as a JPEG file on this device (downloadBlob()), named by the moment of
     * the press. A frame from the server can take seconds: Snapshot is busy till it comes, and a press meanwhile
     * does nothing. A card removed or a stream switched meanwhile still saves it: the user asked for it. When
     * nothing can be saved, a notice says why.
     * @returns {Promise<void>}
     */
    async saveScreenshot() {
        if (this._snapshotBusy) return;
        const name = snapshotName();
        const source = this.snapshotSource;
        // the badge's label of the stream it came from, when that is not the one on screen
        const other = source && source.index !== this.streamID ? this.streamLabel(source.index) : null;

        let blocked = false;
        if (this.canScreenshot) {
            try {
                const frame = await this.screenFrame();
                if (frame) {
                    downloadBlob(frame, name);
                    return;
                }
            } catch (e) {
                // a tainted canvas (SecurityError) that canScreenshot could not foresee: native HLS whose
                // segments, or a redirect, lead to another origin
                blocked = e && e.name === 'SecurityError';
            }
        }
        if (!source) {
            this.notify(this.t(blocked ? 'screenshotBlocked' : 'snapshotNoFrame'));
            return;
        }

        const selector = '.controls [data-action="screenshot"]';
        // the focus the busy button drops (updateStreamTools) goes back to it when done, unless the user has put
        // it somewhere else meanwhile
        const focused = !!this.shadowRoot && this.shadowRoot.activeElement === this.querySelector(selector);
        this._snapshotBusy = true;
        this.updateStreamTools();
        const frame = await this.serverFrame(source.poster);
        this._snapshotBusy = false;
        this.updateStreamTools();
        const button = this.querySelector(selector);
        const nowhere = !document.activeElement || document.activeElement === document.body;
        if (focused && nowhere && button && !button.disabled) button.focus({preventScroll: true});
        if (typeof frame === 'string') {
            this.notify(this.t(frame));
            return;
        }
        downloadBlob(frame, name);
        if (other) this.notify(this.t('snapshotFrom') + other);
    }

    /**
     * The frame on screen as a JPEG: the <video> frame at the stream's own resolution, else the stream's own frame
     * in the poster (posterFrame). Null when the screen shows neither: an element with no frame decoded yet, a
     * poster from a URL (not ours to read) or from before this stream's first frame, and anything after a final
     * error (streamFailed), whose picture is no longer the stream's. An element that knows its size has no frame
     * yet before HAVE_CURRENT_DATA (go2rtc's MSE gives the size with its init segment, then waits for the
     * camera's key frame), and one the browser drew as nothing (WebKit has done so with its own HLS) leaves the
     * canvas transparent: either would save a black file, as freezeFrame() would keep one. Rejects on a tainted
     * canvas (SecurityError), which getImageData() and canvas.toBlob() throw.
     * @returns {Promise<?Blob>}
     */
    async screenFrame() {
        if (this.streamFailed) return null;
        const video = this.video;
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight) {
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const context = canvas.getContext('2d');
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            if (context.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3]) {
                return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'));
            }
        }
        const poster = this.posterFrame;
        return poster ? dataUrlBlob(poster) : null;
    }

    /**
     * The `data:image/jpeg` poster when it is the shown stream's own frame: the frame freezeFrame() kept on the
     * user's pause, or the last one go2rtc's mjpeg / mp4 of this connection drew, also once a pause stopped them
     * (a teardown under the pause ends poster mode, so freezeFrame() marks that frame as the kept one). Not one
     * from before that connection's first frame (`_posterBefore`): a reconnect of the same stream keeps go2rtc's
     * last frame in the poster (a switch to another takes it out, dropOtherStreamFrame()), so till then it is the
     * previous connection's.
     * @returns {?string}
     */
    get posterFrame() {
        const poster = this.video.getAttribute('poster') || '';
        if (!poster.startsWith('data:image/jpeg;base64,')) return null;
        if (this._frozenPoster) return poster === this._frozenPoster.frame ? poster : null;
        return this._posterMode && poster !== this._posterBefore ? poster : null;
    }

    /**
     * A frame of a go2rtc stream from the server: the WebRTC Camera integration answers its signed
     * `/api/webrtc/ws?poster=<stream name or entity>` with a JPEG from its own go2rtc, which can take seconds
     * (go2rtc starts the camera's stream first, waking a camera that sleeps). On Home Assistant's own address, so
     * the signature is all it needs. Only a body that starts as a JPEG (FF D8) is a frame: a source with nothing
     * to give has answered 200 with an empty body. Given up SNAPSHOT_TIMEOUT after the call, the wait for the
     * signature included: Home Assistant's connection may be down.
     * @param {string} poster go2rtc stream name or entity id
     * @returns {Promise<Blob|string>} the JPEG, or the key of the notice that says why there is none
     */
    async serverFrame(poster) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.SNAPSHOT_TIMEOUT);
        const timedOut = new Promise(resolve => controller.signal.addEventListener('abort', resolve, {once: true}));
        try {
            const url = await Promise.race([this.signPath({poster}), timedOut]);
            if (controller.signal.aborted) return 'snapshotTimeout';
            const response = await fetch(url, {cache: 'no-store', signal: controller.signal});
            // WebRTC Camera 3.7.0 gives a user who is not an administrator only camera.* and image.* posters
            if (response.status === 403) return 'snapshotDenied';
            if (!response.ok) {
                console.debug('speakeasy-card: no frame from the server: HTTP', response.status);
                return 'snapshotNoFrame';
            }
            const blob = await response.blob();
            const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
            if (head[0] !== 0xFF || head[1] !== 0xD8) {
                console.debug('speakeasy-card: no frame from the server: not a JPEG,', blob.size, 'bytes');
                return 'snapshotNoFrame';
            }
            return blob.type === 'image/jpeg' ? blob : new Blob([blob], {type: 'image/jpeg'});
        } catch (err) {
            // the abort, also while the body was coming; else the network, or a signature Home Assistant refused
            if (controller.signal.aborted) return 'snapshotTimeout';
            console.debug('speakeasy-card: no frame from the server:', err);
            return 'snapshotNoFrame';
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     * Ask the integration, then follow the recordings while the card is on the page.
     * @param {boolean} recheck true only with a fresh hass: from `set hass`, or from connectedCallback
     *     when one came while the card was detached; see getRecorderInfo()
     */
    initRecording(recheck = false) {
        if (this._recordUnsub) return;
        if (!this._hass || !this.isConnected || !this._tools || !this._tools.includes('record')) {
            // a fresh hass on a detached card: connectedCallback rechecks
            if (recheck) this._recheckPending = true;
            return;
        }
        // cached per connection; a new promise means the answer was dropped and is asked again
        const asked = getRecorderInfo(this._hass, recheck);
        if (asked !== this._recordInfoAsked) {
            this._recordInfoAsked = asked;
            // the old answer must not let the next call subscribe before this one is in
            this._recordInfo = undefined;
            asked.then(info => {
                if (this._recordInfoAsked !== asked) return;
                this._recordInfo = info;
                this._recordConfigured = !!(info && info.configured);
                // An answer subscribes; the `list` that follows (or the subscribe catch) shows the
                // recordings. A null one keeps them, hidden: the `list` after the next answer (a
                // recheck or 'ready', not re-asked here) replaces them and tells what ended meanwhile.
                if (info) this.initRecording();
                else this.updateRecordButton();
            });
            return;
        }
        if (!this._recordInfo) return;
        const conn = this._hass.connection;
        // HA-js would resubscribe by itself on a reconnect, before 'ready', and silently drop a
        // resubscribe that fails (unknown_command while a restarted HA is still starting): the
        // card does it on 'ready' instead, after getRecorderInfo's listener (added on its first call).
        if (this._readyConn !== conn) {
            if (this._readyConn) this._readyConn.removeEventListener('ready', this.onReconnect);
            conn.addEventListener('ready', this.onReconnect);
            this._readyConn = conn;
        }
        recordFollowers.add(this);
        const pending = conn.subscribeMessage(
            event => this.onRecordEvent(event), {type: 'speakeasy/record/subscribe'}, {resubscribe: false},
        ).then(unsub => {
            // HA dropped it with its socket. HA-js before 9.8 would still send the unsubscribe on
            // the next socket, where ids start over, and end whichever subscription took this id.
            const socket = conn.socket;
            return () => conn.socket === socket && unsub();
        }).catch(err => {
            // Only HA itself refuses it: the connection is lost, and 'ready' subscribes again, or
            // the integration is not loaded, which needs a restart, so again 'ready'. Left pending
            // till then, so a `set hass` does not subscribe again.
            console.debug('speakeasy-card: no recording updates:', err);
            // kept over a reconnect for the next `list`, which tells what ended meanwhile;
            // otherwise no `list` will come and they may be over
            if (this._recordUnsub === pending && !isConnectionLost(err)) {
                this._recordings = new Map();
                this.updateRecordButton();
            }
            return null;
        });
        this._recordUnsub = pending;
    }

    /** Drop the subscription; one still being set up is unsubscribed once it is in. */
    dropSubscription() {
        const unsub = this._recordUnsub;
        this._recordUnsub = null;
        if (unsub) unsub.then(fn => fn && fn()).catch(() => {});
    }

    /** The card was removed: stop following the recordings. */
    unsubscribeRecordings() {
        this.dropSubscription();
        this._recordings = new Map();
        // the page heard these endings, and no card is left to hear how their saves end
        if (recordFollowers.delete(this) && !recordFollowers.size) {
            for (const [id, {reason, name}] of recordEndsUntold) this.tellRecordEnded(id, reason, name);
        }
        this.updateRecordButton();
        // not from onReconnect: removing a listener while 'ready' fires skips the next one
        if (this._readyConn) this._readyConn.removeEventListener('ready', this.onReconnect);
        this._readyConn = null;
    }

    /**
     * The connection is back: HA has dropped the subscription with the old socket, and a restart
     * may have added or removed the integration, so ask again (the cached answer is already
     * dropped) and subscribe again. The recordings stay on show until the new `list` replaces
     * them, so the button and the tray do not flicker; a null answer hides them.
     */
    onReconnect() {
        this.dropSubscription();
        this.initRecording();
    }

    /**
     * What this card records: the first go2rtc stream (by convention HD; `hls` and `iframe` ones are not on
     * go2rtc and are skipped), or `record_url` over it; null when there is neither.
     */
    get recordSource() {
        const stream = this.config.streams.find(s => s.url || s.entity);
        const recordUrl = (this.config.record_url || '').trim();
        if (!stream && !recordUrl) return null;
        // trimmed, as the integration keeps them: the card finds its recording by the same `url`
        const source = !stream ? {url: recordUrl} : stream.entity ? {entity: stream.entity} : {url: String(stream.url).trim()};
        if (this.config.server) source.server = this.config.server;
        if (stream && recordUrl) source.record_url = recordUrl;
        return source;
    }

    /**
     * Whether a recording, from whichever device, is of this card's source. Compared as the
     * integration keys a source: the entity id lowercased (it echoes it so, the start reply's
     * fallback entry keeps ours as written), url exact, server trimmed of space and '/'.
     */
    isOwnRecording(recording) {
        const own = this.recordSource;
        if (!own) return false;
        const source = recording.source || {};
        const entity = value => (value || '').toLowerCase();
        const server = value => (value || '').trim().replace(/\/+$/, '');
        return (source.url || '') === (own.url || '') && entity(source.entity) === entity(own.entity)
            && server(source.server) === server(own.server);
    }

    /**
     * This card's recording: the running one, else the first one still saving. One source can have
     * a new recording running while older ones are still being saved.
     */
    findRecording() {
        let saving = null;
        for (const recording of this._recordings.values()) {
            if (!this.isOwnRecording(recording)) continue;
            if (recording.status === 'recording') return recording;
            saving = saving || recording;
        }
        return saving;
    }

    /**
     * @param {{event: string, configured: boolean, recordings: Array, recording: Object, reason: string,
     *     kept: boolean, result: Object}} event
     */
    onRecordEvent(event) {
        switch (event.event) {
            case 'list': {
                // While subscribed, a recording turns saving in a `list` only after its stopping, and
                // leaves it only after its stopped/failed. One of ours that was running and is now
                // saving or gone ended while there was no subscription (e.g. the connection was
                // down). Still saving, it carries why, held for its outcome as its missed stopping
                // would have been, even while our stop waits: our own stop would give 'user'. Gone,
                // the reason is unknown, and a pending stop answers for it. A saving one was heard of.
                const old = this.findRecording();
                this._recordings = new Map(event.recordings.map(recording => [recording.id, recording]));
                this._recordConfigured = !!event.configured;
                // its stopped/failed was missed: the reason still holds, whatever the outcome
                for (const [id, {reason, name}] of recordEndsUntold) {
                    if (!this._recordings.has(id)) this.tellRecordEnded(id, reason, name);
                }
                const now = old && this._recordings.get(old.id);
                if (old && old.status === 'recording') {
                    if (!now) {
                        if (this._recordBusy !== 'stopping') {
                            this.notifyRecording(old.id, this.recordingName(old), 'recordEndedUnseen');
                        }
                    } else if (now.status === 'saving') this.holdRecordEnd(now, now.reason);
                }
                break;
            }
            case 'started':
                this._recordings.set(event.recording.id, event.recording);
                break;
            case 'stopping':
                this._recordings.set(event.recording.id, event.recording);
                // told with its stopped or failed: a failed save tells only that
                if (this.isOwnRecording(event.recording)) this.holdRecordEnd(event.recording, event.reason);
                break;
            case 'stopped': {
                this._recordings.delete(event.recording.id);
                // saved: why it ended, held since its stopping (by any card, the one that heard it may be gone)
                const held = recordEndsUntold.get(event.recording.id);
                if (held) this.tellRecordEnded(event.recording.id, held.reason, held.name);
                break;
            }
            case 'failed': {
                // Not saved: kept false, nothing was saved (the file could not be written, or was
                // removed); kept true, the data stays as .part and the integration tries to save it
                // at its next start (HA restart or reload), if its recordings folder is then still
                // the one the part is in.
                // Told instead of why it ended. Only one the card still shows is news, as is a held
                // one (its card may be gone). Our own stop's no_data/data_kept reply is the same
                // notice, deduped by notifyRecording.
                const known = this._recordings.has(event.recording.id);
                this._recordings.delete(event.recording.id);
                const held = recordEndsUntold.get(event.recording.id);
                recordEndsUntold.delete(event.recording.id);
                if (held || (known && this.isOwnRecording(event.recording))) {
                    const name = held ? held.name : this.recordingName(event.recording);
                    this.notifyRecording(event.recording.id, name, event.kept === true ? 'recordDataKept' : 'recordNoData');
                }
                break;
            }
        }
        this.updateRecordButton();
    }

    /**
     * Tell, once per page, why a recording ended without a Stop (not 'user'), and drop it from
     * recordEndsUntold. For ours, and for one held there by any card (its card may be gone).
     */
    tellRecordEnded(id, reason, name) {
        recordEndsUntold.delete(id);
        if (RECORD_END_REASONS.includes(reason)) this.notifyRecording(id, name, 'recordEnded_' + reason);
    }

    /**
     * Hold why our recording ended till its save ends: see recordEndsUntold. Every card of the source
     * hears it, so the name held is the first titled card's, or the integration's if none has a title.
     */
    holdRecordEnd(recording, reason) {
        const held = recordEndsUntold.get(recording.id);
        const title = this.recordingTitle(recording);
        if (held && (held.titled || !title)) return;
        recordEndsUntold.set(recording.id, {reason, name: title || recording.name || '', titled: !!title});
    }

    /** This card's title for its own recording, else ''. */
    recordingTitle(recording) {
        return (this.isOwnRecording(recording) && this.loc(this.config.title)) || '';
    }

    /**
     * The camera a notice is about: this card's title for its own recording, else the name the
     * integration gives (the entity's name, a go2rtc stream name, or a URL cut to scheme, host and port).
     */
    recordingName(recording) {
        return this.recordingTitle(recording) || recording.name || '';
    }

    /**
     * Show the notice about a recording's ending once per page, so a stop's reply or another card does
     * not repeat it. Named, since several can end at once (e.g. HA restarting) and their toasts stack.
     */
    notifyRecording(id, name, key) {
        if (recordNoticesTold.has(id)) return;
        recordNoticesTold.add(id);
        // a Set iterates in insertion order: the first is the oldest
        if (recordNoticesTold.size > RECORD_NOTICES_KEPT) {
            recordNoticesTold.delete(recordNoticesTold.values().next().value);
        }
        this.notify(name ? name + ' — ' + this.t(key) : this.t(key));
    }

    updateRecordButton() {
        const button = this.querySelector('.controls .record'); // in the bar or in "more"
        if (!button) return;
        // no config entry: nothing to press; an unload's recordings still show till they end
        // nothing on go2rtc to record (only `hls` / `iframe` streams, no `record_url`): no button either
        button.hidden = !this._recordInfo || !this._recordConfigured || !this.recordSource;

        const recording = this._recordInfo ? this.findRecording() : null;
        let state = 'idle';
        if (this._recordBusy === 'stopping' || (recording && recording.status === 'saving')) state = 'saving';
        else if (recording) state = 'recording';
        else if (this._recordBusy === 'starting') state = 'starting';

        const [icon, label] = RECORD_STATES[state];
        button.dataset.state = state;
        button.disabled = state === 'starting' || state === 'saving';
        button.querySelector('ha-icon').icon = icon;
        if (button.dataset.i18n !== label) {
            button.dataset.i18n = label;
            button.title = this.t(label);
            button.setAttribute('aria-label', button.title);
        }

        const badge = this.querySelector('.rec-badge');
        const time = badge.querySelector('.rec-time');
        const tick = () => {
            time.textContent = formatDuration((Date.now() - Date.parse(recording.started_at)) / 1000);
        };
        clearInterval(this._recordTimer);
        this._recordTimer = 0;
        badge.hidden = state !== 'recording';
        this.updateStatusBar();
        if (state === 'recording') {
            tick();
            // a reply or an event may land on a detached card; connectedCallback re-arms it
            if (this.isConnected) this._recordTimer = setInterval(tick, 1000);
        }
    }

    async toggleRecording() {
        if (this._recordBusy) return;
        const recording = this.findRecording();
        if (recording) {
            if (recording.status === 'recording') await this.stopRecording(recording);
            return;
        }

        this._recordBusy = 'starting';
        this.updateRecordButton();
        // as in stopRecording(): a closed socket fails the call the same way, without sending it
        const connected = this.hass.connection.connected;
        try {
            const source = this.recordSource;
            const started = await this.hass.callWS({type: 'speakeasy/record/start', source});
            // normally the subscription has it already; this covers a missing subscription
            if (!this._recordings.has(started.id)) {
                this._recordings.set(started.id, {...started, source, status: 'recording'});
            }
        } catch (err) {
            // lost after sending: it may have started, and the `list` after the reconnect shows it
            if (isConnectionLost(err)) this.notify(this.t(connected ? 'recordStartLost' : 'recordStartOffline'));
            else this.notify(this.recordError(err));
        } finally {
            this._recordBusy = null;
            this.updateRecordButton();
        }
    }

    async stopRecording(recording) {
        this._recordBusy = 'stopping';
        this.updateRecordButton();
        let result = null;
        let unsent = false;
        // a closed socket fails the call with the same connection-lost error, without sending it
        const connected = this.hass.connection.connected;
        try {
            // replies once the file is final
            result = await this.hass.callWS({type: 'speakeasy/record/stop', recording_id: recording.id});
        } catch (err) {
            // Sent, it was probably delivered, and the integration finishes the file without us; the
            // `list` after the reconnect brings the entry back while it is still saving.
            if (isConnectionLost(err)) {
                unsent = !connected;
                this.notify(this.t(connected ? 'recordStopLost' : 'recordStopOffline'));
            }
            else if (err && STOP_ERROR_NOTICES.has(err.code)) {
                this.notifyRecording(recording.id, this.recordingName(recording), STOP_ERROR_NOTICES.get(err.code));
            } else if (err) this.notify(this.recordError(err));
        } finally {
            // not stopped, so the entry stays and Stop can be pressed again
            if (!unsent) this._recordings.delete(recording.id);
            this._recordBusy = null;
            this.updateRecordButton();
        }
        // It may have ended by itself before Stop reached it, unseen: e.g. ended while the card was
        // offline and Stop beat the reconnect `list`.
        if (result) {
            this.tellRecordEnded(result.id, result.reason, this.recordingName(recording));
            await this.downloadRecording(result);
        }
    }

    /** @param {{code: string, message: string}} err */
    recordError(err) {
        const code = err && err.code;
        // Record is shown only while loaded and configured, so these are races: a start sent while
        // a restarted HA has not loaded the integration yet (unknown_command), or whose checks span an
        // unload, e.g. a reload (not_configured). A removed or failed entry hides the button anyway.
        if (code === 'unknown_command' || code === 'not_configured') return this.t('recordNotLoaded');
        if (code === 'disk_low') return this.t('recordDiskLow');
        // the integration has already waited for the camera to wake up
        if (code === 'camera_unavailable') return this.t('recordCameraAsleep');
        // A stop ended the start before the first data: an action or HA stopping during its checks
        // (the camera's stream source, the disk, the source's previous file still closing; an unload
        // there gives not_configured, above), or an action, an unload or HA stopping while it waited
        // for go2rtc's first data. Also a start asked while HA was stopping.
        if (code === 'stopped') return this.t('recordStartStopped');
        if (code === 'media_dir_missing') return this.t('recordNoMediaDir');
        // The card always sends a valid source, so with a `server` set this is the integration
        // (0.1.1+) refusing a go2rtc other than its own; without one, fall through to the raw text.
        if (code === 'invalid_source' && this.config.server) return this.t('recordWrongServer');
        // without a detail the integration sends the code itself as the message
        const detail = err && err.message && err.message !== code ? err.message : '';
        if (code === 'stream_not_found' || code === 'go2rtc_error') return this.t('recordNoStream') + detail;
        // the detail is the bare OS error, which does not say it is about the folder
        if (code === 'folder_not_writable') return this.t('recordFolderNotWritable') + detail;
        return this.t('recordFailed') + ((err && (err.message || err.code)) || String(err));
    }

    /**
     * Save the finished file on this device as a snapshot is saved (downloadURL()), in a browser and in the
     * companion apps alike: Home Assistant's address of it, which is on its own origin and carries its own
     * signature, so the apps' download managers need no session. Not fetched into a blob first: a recording can be
     * large. Where the address cannot be had, a notice says where the file is.
     * @param {{filename: string, media_content_id: string}} result
     */
    async downloadRecording(result) {
        let url;
        try {
            const media = await this.hass.callWS({
                type: 'media_source/resolve_media',
                media_content_id: result.media_content_id,
                expires: 3600,
            });
            url = this.hass.hassUrl(media.url);
        } catch (err) {
            console.warn('speakeasy-card: cannot resolve the recording:', err);
            const folder = mediaFolder(result.media_content_id);
            this.notify(this.t('recordSaved') + result.filename + '. ' + this.t('recordWhere') + folder);
            return;
        }
        downloadURL(url, result.filename);
    }

    renderCustomUI() {
        if (!this.config.ui) return;

        this.querySelector('ha-card').classList.add('ui-on');
        this.video.controls = false;
        this.video.style.pointerEvents = 'none';

        const card = this.querySelector('.card');
        card.insertAdjacentHTML('beforebegin', `
            <style>
                .ui {
                    /* Home Assistant control styling: theme colours, neutral tints at 20%, 12px radius */
                    --aic-fg: var(--primary-text-color, #212121);
                    --aic-muted: var(--secondary-text-color, #727272);
                    --aic-line: var(--divider-color, rgba(0, 0, 0, 0.12));
                    --aic-fill: color-mix(in srgb, var(--disabled-color, #bdbdbd) 22%, transparent);
                    --aic-fill-hover: color-mix(in srgb, var(--disabled-color, #bdbdbd) 34%, transparent);
                    --aic-thumb: var(--ha-card-background, var(--card-background-color, #fff));
                    --aic-menu-bg: var(--ha-card-background, var(--card-background-color, #fff));
                    --aic-accent: var(--primary-color, #03a9f4);
                    --aic-accent-fill: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
                    --aic-green: var(--success-color, #43a047);
                    --aic-red: var(--error-color, #db4437);
                    --aic-ctl-h: 42px;
                    --aic-ctl-r: var(--ha-border-radius-lg, 12px);
                    --aic-ease: cubic-bezier(0.25, 0.1, 0.25, 1);
                    container-type: inline-size;
                    flex: none;
                    background: var(--aic-bar-bg, transparent);
                }
                :host(:fullscreen) .ui, :fullscreen .ui {
                    --aic-bar-bg: #000;
                    --aic-fg: #fff;
                    --aic-muted: rgba(255, 255, 255, 0.7);
                    --aic-line: rgba(255, 255, 255, 0.2);
                    --aic-thumb: #636366;
                    --aic-menu-bg: #2c2c2e;
                }
                .spinner {
                    position: absolute;
                    top: 50%;
                    left: 50%;
                    transform: translate(-50%, -50%);
                    z-index: 1;
                    display: flex;
                    pointer-events: none;
                }
                /* a provider frame shows its own loading state, and no <video> event would end ours over it */
                .spinner[hidden], :host([iframe]) .spinner {
                    display: none;
                }
                /* Home Assistant defines one of the two, lazily: ha-spinner in current versions, the older
                   ha-circular-progress before it (some versions have both). An undefined one renders nothing, and
                   :defined follows a definition that comes after the render */
                .spinner ha-spinner:defined + ha-circular-progress {
                    display: none;
                }
                .controls {
                    display: flex;
                    align-items: center;
                    gap: ${BAR.groupGap}px;
                    padding: 8px 8px 8px 12px;
                    color: var(--aic-fg);
                }
                .ui {
                    font-family: var(--ha-font-family-body, Roboto, sans-serif);
                    -webkit-font-smoothing: antialiased;
                }
                .primary {
                    display: flex;
                    align-items: center;
                    gap: ${BAR.primaryGap}px;
                    min-width: 0;
                }
                .tools {
                    display: flex;
                    align-items: center;
                    gap: ${BAR.toolGap}px;
                    margin-left: auto;
                }
                .controls button {
                    appearance: none;
                    -webkit-appearance: none;
                    border: 0;
                    margin: 0;
                    font: inherit;
                    color: inherit;
                    cursor: pointer;
                    -webkit-tap-highlight-color: transparent;
                    user-select: none;
                    -webkit-user-select: none;
                }
                .controls button:focus-visible {
                    outline: 2px solid var(--aic-accent);
                    outline-offset: 2px;
                }
                .controls ha-icon {
                    color: inherit;
                    pointer-events: none;
                    --mdc-icon-size: 20px;
                    transition: transform 0.4s var(--aic-ease);
                }
                /* toolbar: quiet icon buttons (ha-icon-button), a tint only on hover / when on */
                .btn {
                    width: ${BAR.button}px;
                    height: ${BAR.button}px;
                    padding: 0;
                    border-radius: 50%;
                    background: transparent;
                    color: var(--aic-muted) !important;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    flex: none;
                    transition: background 0.18s ease-in-out, color 0.18s ease-in-out;
                }
                /* :where keeps the specificity of .btn:hover, so .btn.on and .more-menu .btn still win over it;
                   a disabled button never reacts to the pointer, in the bar or in the "more" menu */
                .btn:hover:where(:not(:disabled)) {
                    background: var(--aic-fill);
                    color: var(--aic-fg) !important;
                }
                .btn.on {
                    background: var(--aic-accent-fill);
                    color: var(--aic-accent) !important;
                }
                /* a tool the current stream cannot serve (updateStreamTools): the provider's player of an
                   iframe stream has its own controls, and ours act on <video> (fullscreen of the card cannot
                   reach a video in another origin on iPhone either) */
                .btn:disabled {
                    opacity: 0.35;
                    cursor: default;
                }
                /* talk: ha-button "filled" success (soft tint), solid danger while talking */
                .talk {
                    height: 36px;
                    padding: 0 16px 0 12px;
                    border: 0;
                    border-radius: 18px;
                    background: color-mix(in srgb, var(--aic-green) 18%, transparent);
                    color: var(--aic-green) !important;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    gap: 6px;
                    font-size: 14px !important;
                    font-weight: 500 !important;
                    white-space: nowrap;
                    cursor: pointer;
                    flex: none;
                    transition: background 0.18s ease-in-out, color 0.18s ease-in-out, transform 0.12s ease-in-out, opacity 0.2s;
                }
                .talk ha-icon {
                    --mdc-icon-size: 20px;
                    pointer-events: none;
                }
                /* every label sits in one grid cell, so the button is as wide as the longest and never resizes */
                .talk .label {
                    display: grid;
                }
                .talk .label > span {
                    grid-area: 1 / 1;
                    text-align: center;
                }
                .talk .label > span:not(.current) {
                    visibility: hidden;
                }
                .talk:hover {
                    background: color-mix(in srgb, var(--aic-green) 28%, transparent);
                }
                .talk:active {
                    transform: scale(0.96);
                }
                .talk.active {
                    background: var(--aic-red);
                    color: #fff !important;
                    animation: aic-pulse 1.8s var(--aic-ease) infinite;
                }
                .talk.pending {
                    opacity: 0.6;
                    pointer-events: none;
                }
                /*
                 * record: a red dot while recording, a pulsing disk while saving. The button keeps its
                 * width in every state; the elapsed time is shown in the status tray under the card,
                 * so the bar never reflows.
                 */
                .btn.record[data-state="recording"] {
                    color: var(--aic-red) !important;
                }
                .btn.record[data-state="saving"] ha-icon {
                    animation: aic-blink 1s ease-in-out infinite alternate;
                }
                .btn.record:disabled {
                    cursor: default;
                    opacity: 0.6;
                }
                /* snapshot: a frame from the server may take seconds (saveScreenshot); meanwhile the button is
                   disabled and pulses, less dimmed than a tool the stream cannot serve */
                .btn.screenshot[aria-busy="true"] {
                    opacity: 0.6;
                }
                .btn.screenshot[aria-busy="true"] ha-icon {
                    animation: aic-blink 1s ease-in-out infinite alternate;
                }
                /* a busy tool behind "more" (a narrow card): the press closed the menu over it, so "more" pulses
                   instead, or the press would seem to do nothing. Apart: Firefox before 121 has no :has() and would
                   drop the whole selector list */
                .controls:has(.more-menu .btn[aria-busy="true"]) .tools .more ha-icon {
                    animation: aic-blink 1s ease-in-out infinite alternate;
                }
                /*
                 * Status tray: event badges and the recording timer, off the picture. Not part of the
                 * card: it slides out from under the card's bottom edge, its top tucked under the card's
                 * rounded corners, its bottom rounded the same way, tinted by what is going on.
                 */
                .status-bar {
                    --aic-tray-r: var(--ha-card-border-radius, var(--ha-border-radius-lg, 12px));
                    --aic-tray-card: var(--ha-card-background, var(--card-background-color, #fff));
                    --aic-tray-fg: var(--primary-text-color, #212121);
                    display: grid;
                    grid-template-rows: 0fr;
                    margin-top: 0;
                    border-radius: 0 0 var(--aic-tray-r) var(--aic-tray-r);
                    background: color-mix(in srgb, var(--aic-tray, #db4437) 22%, var(--aic-tray-card));
                    font-family: var(--ha-font-family-body, Roboto, sans-serif);
                    -webkit-font-smoothing: antialiased;
                    /* rows and margin move together, so the card + tray height only ever grows or shrinks */
                    transition: grid-template-rows 0.3s var(--aic-ease, ease), margin-top 0.3s var(--aic-ease, ease),
                        background 0.3s ease-in-out;
                }
                /* folded, the tint changes at once: updateStatusBar sets it before the tray opens */
                .status-bar:not(.open) {
                    transition-property: grid-template-rows, margin-top;
                }
                .status-bar.open {
                    grid-template-rows: 1fr;
                    margin-top: calc(-1 * var(--aic-tray-r));
                }
                /* under the black fullscreen bar: dark chips, and square like the card there */
                :host(:fullscreen) .status-bar, :fullscreen .status-bar {
                    --aic-tray-card: #2c2c2e;
                    --aic-tray-fg: #fff;
                    --aic-tray-r: 0px;
                }
                .status-bar-inner {
                    overflow: hidden;
                    min-height: 0;
                }
                .status-bar-body {
                    display: flex;
                    flex-wrap: wrap;
                    align-items: center;
                    gap: 6px;
                    padding: calc(var(--aic-tray-r) + 6px) 10px 8px;
                }
                /*
                 * repeats display/flex-wrap/gap at (0,2,0): a config .indicators rule, inserted
                 * later and meant for the badges over the video, cannot override these three in the tray
                 */
                .status-bar .indicators {
                    display: flex;
                    flex-wrap: wrap;
                    gap: 6px;
                }
                /* chips in the card colour on the tinted tray, text in their own colour */
                .status-bar .indicator {
                    height: 26px;
                    box-sizing: border-box;
                    padding: 0 10px 0 8px;
                    gap: 5px;
                    background: var(--aic-tray-card);
                    color: color-mix(in srgb, var(--aic-indicator, #db4437) 78%, var(--aic-tray-fg));
                    backdrop-filter: none;
                    -webkit-backdrop-filter: none;
                    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
                    font: 500 12px/16px var(--ha-font-family-body, Roboto, sans-serif);
                    letter-spacing: 0.1px;
                    animation: aic-chip-in 0.25s var(--aic-ease, ease);
                }
                .status-bar .indicator ha-icon {
                    --mdc-icon-size: 16px;
                }
                .rec-badge {
                    --aic-indicator: var(--error-color, #db4437);
                    margin-left: auto;
                    gap: 7px;
                    padding-left: 10px;
                    font-variant-numeric: tabular-nums;
                }
                .rec-dot {
                    width: 8px;
                    height: 8px;
                    border-radius: 50%;
                    background: var(--error-color, #db4437);
                    animation: aic-blink 1s ease-in-out infinite alternate;
                }
                @keyframes aic-chip-in {
                    from { opacity: 0; transform: scale(0.92); }
                }
                @keyframes aic-blink {
                    50% { opacity: 0.35; }
                }
                @keyframes aic-pulse {
                    0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--aic-red) 45%, transparent); }
                    70% { box-shadow: 0 0 0 8px transparent; }
                    100% { box-shadow: 0 0 0 0 transparent; }
                }
                .segmented {
                    display: inline-flex;
                    padding: 2px;
                    gap: 2px;
                    border-radius: var(--aic-ctl-r);
                    background: var(--aic-fill);
                    flex: none;
                }
                .segmented button {
                    height: 32px;
                    min-width: 44px;
                    padding: 0 12px;
                    border-radius: calc(var(--aic-ctl-r) - 2px);
                    background: transparent;
                    font-size: 13px;
                    font-weight: 600;
                    letter-spacing: 0.2px;
                    opacity: 0.7;
                    transition: background 0.25s var(--aic-ease), box-shadow 0.25s var(--aic-ease), opacity 0.2s;
                }
                .segmented button:hover {
                    opacity: 1;
                }
                .segmented button.selected {
                    opacity: 1;
                    background: var(--aic-thumb);
                    box-shadow: 0 3px 8px rgba(0, 0, 0, 0.12), 0 1px 1px rgba(0, 0, 0, 0.04);
                    cursor: default;
                }
                /*
                 * Two rows when one does not fit (layoutControls measures it): talk + quality on top,
                 * tools spread below, both rows full width.
                 */
                .controls.compact { flex-wrap: wrap; }
                .controls.compact .primary { flex: 1 1 100%; }
                .controls.compact .talk { flex: 1 1 auto; height: 40px; border-radius: 20px; }
                .controls.compact .segmented button { height: 40px; }
                /* quality alone on its row: talk hidden, or moved into the panel (talk: panel) */
                .controls.compact .talk[hidden] + .segmented,
                .controls.compact .segmented:first-child { flex: 1 1 auto; }
                .controls.compact .talk[hidden] + .segmented button,
                .controls.compact .segmented:first-child button { flex: 1 1 0; }
                .controls.compact .tools { flex: 1 1 100%; margin-left: 0; justify-content: space-between; }
                /* "more": tools that do not fit even a row of their own; a popover, so the card cannot clip it */
                .more-menu {
                    position: fixed;
                    inset: auto;
                    margin: 0;
                    padding: 6px;
                    border: 0;
                    border-radius: var(--aic-ctl-r);
                    background: var(--aic-menu-bg);
                    color: var(--aic-fg);
                    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.22), 0 1px 3px rgba(0, 0, 0, 0.12);
                    flex-direction: column;
                    gap: 2px;
                    min-width: 180px;
                    overflow-y: auto; /* scrolls when capped to the card (no Popover API) */
                    font-family: var(--ha-font-family-body, Roboto, sans-serif);
                    -webkit-font-smoothing: antialiased;
                    z-index: 10;
                }
                .more-menu:not(.open) {
                    display: none;
                }
                .more-menu.open {
                    display: flex;
                    animation: aic-menu-in 0.16s var(--aic-ease);
                }
                .more-menu .btn {
                    width: auto;
                    min-width: 0;
                    height: 40px;
                    padding: 0 14px 0 10px;
                    gap: 12px;
                    border-radius: calc(var(--aic-ctl-r) - 4px);
                    justify-content: flex-start;
                    color: var(--aic-fg) !important;
                }
                .more-menu .btn::after {
                    content: attr(aria-label);
                    font-size: 14px;
                    white-space: nowrap;
                }
                @keyframes aic-menu-in {
                    from { opacity: 0; transform: translateY(4px); }
                }
                @media (prefers-reduced-motion: reduce) {
                    .talk.active { animation: none; }
                    .controls ha-icon { transition: none; }
                    .btn.record ha-icon, .btn.screenshot ha-icon, .btn.more ha-icon, .rec-dot {
                        animation: none !important;
                    }
                    .more-menu.open, .status-bar .indicator { animation: none; }
                    .status-bar { transition: none; }
                }
                .stats-overlay {
                    position: absolute;
                    bottom: 12px;
                    left: 50%;
                    transform: translateX(-50%);
                    background: rgba(28, 28, 30, 0.55);
                    backdrop-filter: blur(20px) saturate(180%);
                    -webkit-backdrop-filter: blur(20px) saturate(180%);
                    color: rgba(255, 255, 255, 0.95);
                    font: 600 11px/16px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif;
                    font-variant-numeric: tabular-nums;
                    padding: 4px 12px;
                    border-radius: 999px;
                    border: 0.5px solid rgba(255, 255, 255, 0.18);
                    pointer-events: auto;
                    cursor: pointer;
                    user-select: none;
                    transition: opacity 0.25s var(--aic-ease, ease), transform 0.25s var(--aic-ease, ease);
                    z-index: 3;
                    letter-spacing: 0.2px;
                    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
                    white-space: nowrap;
                }
                .stats-overlay.hidden {
                    opacity: 0;
                    pointer-events: none;
                    transform: translateX(-50%) translateY(6px);
                }
            </style>
        `);

        // spinner and stats float over the video; the control bar lives below it
        this.querySelector('.player').insertAdjacentHTML('beforeend', `
            <div class="spinner"><ha-spinner></ha-spinner><ha-circular-progress indeterminate></ha-circular-progress></div>
            <div class="stats-overlay hidden" data-i18n="statsHint"></div>
        `);
        card.insertAdjacentHTML('beforeend', `
            <div class="ui">
                <div class="controls">
                    <div class="primary">
                        <button type="button" class="talk" data-action="talk" hidden>
                            <ha-icon icon="mdi:microphone"></ha-icon>
                            <span class="label"><span data-state="idle"></span><span data-state="active"></span><span data-state="pending"></span></span>
                        </button>
                        <div class="segmented" role="radiogroup" data-i18n="quality" hidden></div>
                    </div>
                    <div class="tools">
                        <button type="button" class="btn play" data-action="play" data-i18n="play"><ha-icon icon="${this.playButtonIcon}"></ha-icon></button>
                        <button type="button" class="btn volume" data-action="volume" data-i18n="volume" hidden><ha-icon icon="mdi:volume-high"></ha-icon></button>
                        <button type="button" class="btn reconnect" data-action="reconnect" data-i18n="reconnect"><ha-icon icon="mdi:refresh"></ha-icon></button>
                        <button type="button" class="btn screenshot" data-action="screenshot" data-i18n="screenshot"><ha-icon icon="mdi:camera-outline"></ha-icon></button>
                        <button type="button" class="btn record" data-action="record" data-i18n="record" data-state="idle" hidden><ha-icon icon="mdi:record-circle-outline"></ha-icon></button>
                        <button type="button" class="btn info" data-action="info" data-i18n="info" aria-pressed="false"><ha-icon icon="mdi:information-outline"></ha-icon></button>
                        <button type="button" class="btn pictureinpicture" data-action="pip" data-i18n="pip"><ha-icon icon="mdi:picture-in-picture-bottom-right"></ha-icon></button>
                        <button type="button" class="btn fullscreen" data-action="fullscreen" data-i18n="fullscreen"><ha-icon icon="mdi:fullscreen"></ha-icon></button>
                        <button type="button" class="btn panel-toggle" data-i18n="cameraControls" aria-expanded="false" hidden><ha-icon icon="mdi:tune-variant"></ha-icon></button>
                        <button type="button" class="btn more" data-i18n="more" aria-controls="more-menu" aria-expanded="false" hidden><ha-icon icon="mdi:dots-horizontal"></ha-icon></button>
                    </div>
                    <div class="more-menu" id="more-menu" popover="manual"></div>
                </div>
            </div>
        `);
        // the status tray is not part of the card: it slides out from under its bottom edge
        card.insertAdjacentHTML('afterend', `
            <div class="status-bar"><div class="status-bar-inner"><div class="status-bar-body">
                <div class="indicator rec-badge" role="timer" hidden><span class="rec-dot"></span><span class="rec-time"></span></div>
            </div></div></div>
        `);
        this.querySelector('.stats-overlay').innerText = this.t('noData');
        this.applyLabels();

        // `tools` picks which toolbar buttons exist at all
        this._tools = this.config.tools || ALL_TOOLS;
        for (const tool of ALL_TOOLS) {
            if (!this._tools.includes(tool)) this.querySelector('.tools [data-action="' + tool + '"]').remove();
        }

        const video = this.video;
        // a removed tool (see `tools`) resolves to a dummy, so its listeners stay harmless
        const icon = selector => this.querySelector(selector + ' ha-icon') || {};
        // the video and the card outlive this markup: a rebuild (rerender) removes these listeners first
        this._uiListeners = new AbortController();
        const {signal} = this._uiListeners;

        const fullscreen = this.querySelector('.fullscreen');
        if (this.requestFullscreen) {
            this.addEventListener('fullscreenchange', () => {
                icon('.fullscreen').icon = document.fullscreenElement ? 'mdi:fullscreen-exit' : 'mdi:fullscreen';
                // a provider frame disables the button only once the fullscreen that opened it has ended
                this.updateStreamTools();
            }, {signal});
        } else if (video.webkitEnterFullscreen) {
            // the video's own fullscreen; bindNativeFullscreen() handles the pause iOS makes as it ends
            this.requestFullscreen = () => new Promise((resolve, reject) => {
                try {
                    video.webkitEnterFullscreen();
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
        } else if (fullscreen) {
            fullscreen.hidden = true;
        }

        const pip = this.querySelector('.pictureinpicture');
        if (video.requestPictureInPicture) {
            // `background` follows picture-in-picture in bindPictureInPicture(), with or without this UI
            video.addEventListener('enterpictureinpicture', () => {
                icon('.pictureinpicture').icon = 'mdi:rectangle';
            }, {signal});
            video.addEventListener('leavepictureinpicture', () => {
                icon('.pictureinpicture').icon = 'mdi:picture-in-picture-bottom-right';
            }, {signal});
        } else if (pip) {
            pip.hidden = true;
        }

        this.querySelector('.ui').addEventListener('click', ev => {
            if (ev.target.closest('.more')) {
                this.toggleMoreMenu();
                return;
            }
            const button = ev.target.closest('[data-action]');
            // a disabled button gets no click of its own, but a browser may still deliver one from its icon
            if (!button || button.disabled) return;
            if (button.closest('.more-menu')) {
                // a manual popover does not restore focus: hiding the item would drop it to <body>.
                // Only when the item had it (keyboard, or a click outside Safari); an action that
                // moves focus itself still wins.
                const refocus = button === this.shadowRoot.activeElement;
                this.closeMoreMenu();
                if (refocus) this.querySelector('.tools .more').focus();
            }
            switch (button.dataset.action) {
                case 'play':
                    // after a final error (HLS, onnomode or go2rtc) the element has nothing to play (it may even claim to
                    // be playing, see play()): pressing play tries the stream again, as Reload stream does.
                    // Otherwise the press does what the icon shows (playIntended): during a reconnect, a sign
                    // retry or the first load the element is paused, yet a press there means pause
                    if (this.streamFailed) this.reconnect();
                    else if (this.playIntended) this.pauseByUser();
                    else this.playByUser();
                    break;
                case 'volume':
                    video.muted = !video.muted;
                    break;
                case 'fullscreen':
                    if (document.fullscreenElement) document.exitFullscreen().catch(console.warn);
                    else this.requestFullscreen().catch(console.warn);
                    break;
                case 'pip':
                    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(console.warn);
                    else video.requestPictureInPicture().catch(console.warn);
                    break;
                case 'reconnect':
                    this.reconnect();
                    break;
                case 'stream':
                    this.selectStream(parseInt(button.dataset.index, 10));
                    break;
                case 'screenshot':
                    this.saveScreenshot();
                    break;
                case 'record':
                    this.toggleRecording();
                    break;
                case 'info':
                    this.toggleStats();
                    break;
                case 'talk':
                    this.toggleMicrophone();
                    break;
            }
        });
        this.querySelector('.stats-overlay').addEventListener('click', () => this.toggleStats());

        // shown from the render until the first 'playing', and again while a playing video loads (a new source, a
        // stall); never over a paused one: it waits for the user's play, not for the network, and play() on a
        // video short of data fires 'waiting', which shows it again. A video can be paused without a 'pause':
        // a browser that refuses even muted autoplay (Firefox's "Block Audio and Video", iOS Low Power Mode)
        // rejects play() and the video never leaves the paused state, so its 'loadstart' and first frame hide the
        // spinner from the render. Nor under a badge that ends loading (an error, a frame...): connectedCallback()
        // calls play() on a return to view, and an empty video under a go2rtc error (no signed address, no mode
        // the browser can play) then reports 'waiting' that nothing will end (after the final HLS error play()
        // does nothing at all); the next connection sets 'Loading..' first, so its own events show the spinner
        // again
        for (const type of ['loadstart', 'waiting']) {
            video.addEventListener(type, () => {
                const modeEl = this.querySelector('.mode');
                this.showSpinner(!video.paused && !(modeEl && SPINNERLESS_MODES.includes(modeEl.dataset.mode)));
            }, {signal});
        }
        video.addEventListener('loadeddata', () => {
            if (video.paused) this.showSpinner(false);
        }, {signal});
        // 'emptied': the source is gone (a stopped player, a stream switch); the next one's 'loadstart' follows
        for (const type of ['playing', 'pause', 'emptied']) {
            video.addEventListener(type, () => this.showSpinner(false), {signal});
        }

        // 'emptied' and 'loadstart': a load (a teardown, a new source) pauses the element without a 'pause'
        for (const type of ['play', 'pause', 'emptied', 'loadstart']) {
            video.addEventListener(type, () => this.updatePlayButton(), {signal});
        }

        const volume = this.querySelector('.volume');
        video.addEventListener('loadeddata', () => {
            if (volume) volume.hidden = !this.hasAudio;
        }, {signal});
        video.addEventListener('volumechange', () => {
            icon('.volume').icon = video.muted ? 'mdi:volume-off' : 'mdi:volume-high';
        }, {signal});

        this.updateStreamSwitcher();
        this.updateTalkButton();
        this.updateStreamTools();
        this.observeControls();
        this.startStats();
    }

    /**
     * Show or hide the loading spinner over the video (rendered with the `ui` only).
     * @param {boolean} visible
     */
    showSpinner(visible) {
        const spinner = this.querySelector('.spinner');
        if (spinner) spinner.hidden = !visible;
    }

    /** Segmented HD / SD / LD control, shown only when there is something to switch to. */
    updateStreamSwitcher() {
        const segmented = this.querySelector('.segmented');
        if (!segmented) return;
        const streams = this.config.streams;
        segmented.hidden = streams.length < 2;
        segmented.innerHTML = streams.map((_, index) => {
            const selected = index === this.streamID;
            return `<button type="button" role="radio" data-action="stream" data-index="${index}"
                aria-checked="${selected}" class="${selected ? 'selected' : ''}">${escapeHTML(this.streamLabel(index))}</button>`;
        }).join('');
        this.updatePrimaryGroup();
    }

    /**
     * Whether the current stream can carry the microphone: a go2rtc stream with `microphone` in `media` and
     * WebRTC in `mode` (go2rtc takes talkback audio only over the peer connection). `hls` and `iframe` streams
     * never can, even when they inherit the card's `media`.
     * @returns {boolean}
     */
    get canTalk() {
        if (this.config.iframe || this.config.hls) return false;
        return this.media.indexOf('microphone') >= 0 && this.mode.indexOf('webrtc') >= 0;
    }

    /**
     * The talk button exists only for streams that can carry a microphone track. With `talk: panel` and nothing
     * else in the camera panel, the panel and its toggle follow it: the toggle would open an empty panel.
     */
    updateTalkButton() {
        const talk = this.querySelector('.talk');
        if (!talk) return;
        talk.hidden = !this.canTalk || this.talkPlace === false;
        const panel = this.querySelector('.panel');
        const toggle = this.querySelector('.panel-toggle');
        if (panel && toggle && panel.contains(talk) && !panel.querySelector('.pad, .preset, .chip')) {
            // hidden, not closed: the open / closed state the user chose comes back with the next talking stream
            panel.hidden = toggle.hidden = talk.hidden;
        }
        this.updatePrimaryGroup();
    }

    /** Collapse the left group when it is empty so the tools row does not keep a gap. */
    updatePrimaryGroup() {
        const primary = this.querySelector('.primary');
        if (!primary) return;
        primary.hidden = !Array.from(primary.children).some(el => !el.hidden);
    }

    /**
     * Fit the control bar to its width, whatever it holds: one row if everything fits, else talk +
     * quality on a row of their own, and the least needed tools behind "more" if even a full row of
     * tools does not fit. Runs on resize and whenever a control appears, disappears or changes.
     */
    layoutControls() {
        const controls = this.querySelector('.controls');
        if (!controls || !controls.clientWidth) return; // not rendered yet, or in a hidden tab
        const style = getComputedStyle(controls);
        const width = controls.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const primary = controls.querySelector('.primary');
        const tools = controls.querySelector('.tools');
        const more = tools.querySelector('.more');
        const menu = controls.querySelector('.more-menu');

        // natural width of talk + quality, read in the one-row layout where nothing is stretched
        controls.classList.remove('compact');
        const shown = primary.hidden ? [] : Array.from(primary.children).filter(el => !el.hidden);
        // the rect is exact but includes transforms (talk shrinks while pressed, and a press relabels
        // it, which lands here); offsetWidth ignores them, rounded to whole pixels
        const primaryWidth = shown.reduce((sum, el) => sum + Math.max(el.offsetWidth, el.getBoundingClientRect().width), 0)
            + BAR.primaryGap * Math.max(shown.length - 1, 0);

        // every tool is a BAR.button-wide icon button (record included: its timer lives in the status tray)
        const buttons = this._toolButtons.filter(button => !button.hidden);
        const row = count => count * BAR.button + Math.max(count - 1, 0) * BAR.toolGap;
        const oneRow = !primaryWidth || primaryWidth + BAR.groupGap + row(buttons.length) <= width;
        controls.classList.toggle('compact', !oneRow);

        // tools row too narrow: hand the least needed tools to "more", which takes a slot itself
        const overflow = new Set();
        if (row(buttons.length) > width) {
            const candidates = OVERFLOW_ORDER
                .map(action => buttons.find(button => button.dataset.action === action))
                .filter(Boolean);
            while (candidates.length && row(buttons.length - overflow.size + 1) > width) overflow.add(candidates.shift());
        }

        const key = this._toolButtons.map(button => (overflow.has(button) ? 1 : 0)).join('');
        if (key !== this._overflowKey) {
            this._overflowKey = key;
            const focused = this.shadowRoot.activeElement;
            this.closeMoreMenu();
            for (const button of this._toolButtons) {
                if (overflow.has(button)) menu.appendChild(button);
                else tools.insertBefore(button, more);
            }
            more.hidden = !overflow.size;
            // a moved or hidden node loses focus: give it back, or to "more" if it went into the closed menu
            if (focused && focused !== this.shadowRoot.activeElement) {
                // preventScroll: a resize while the card is off-screen must not pull the page back to it
                if (tools.contains(focused)) focused.focus({preventScroll: true});
                else if (menu.contains(focused) && !more.hidden) more.focus({preventScroll: true});
            }
        }
        // our own moves are not changes to react to
        this._barMutations.takeRecords();
    }

    /** The status bar slides out while it has something to show and folds away when it is empty. */
    updateStatusBar() {
        const bar = this.querySelector('.status-bar');
        if (!bar) return;
        const shown = Array.from(bar.querySelectorAll('.indicator')).filter(badge => !badge.hidden);
        // The tray takes the colour of what matters most: a recording, else the first event. Set
        // before it opens and kept when it folds, so the colour neither fades in from a stale tint
        // while it slides out nor flashes while it slides back.
        const lead = shown.find(badge => badge.classList.contains('rec-badge')) || shown[0];
        // '' (a badge without a colour) clears it, so the CSS fallback applies
        if (lead) bar.style.setProperty('--aic-tray', getComputedStyle(lead).getPropertyValue('--aic-indicator').trim());
        // apply the tint while folded (no background transition) before the tray opens
        if (lead && !bar.classList.contains('open')) getComputedStyle(bar).backgroundColor;
        bar.classList.toggle('open', shown.length > 0);
    }

    /** Re-run layoutControls on resize and whenever the content of the bar changes. */
    observeControls() {
        const controls = this.querySelector('.controls');
        this._toolButtons = Array.from(controls.querySelectorAll('.tools .btn:not(.more)'));
        let lastWidth = -1;
        // kept, so a rebuild (rerender) can disconnect it
        this._barResize = new ResizeObserver(() => {
            if (controls.clientWidth === lastWidth) return; // a height change from our own reflow
            lastWidth = controls.clientWidth;
            this.layoutControls();
        });
        this._barResize.observe(controls);
        this._barMutations = new MutationObserver(() => this.layoutControls());
        this._barMutations.observe(controls, {subtree: true, childList: true, attributes: true, attributeFilter: ['hidden']});
        // labels are measured in the web font; it may arrive after the first layout
        if (document.fonts) document.fonts.ready.then(() => this.layoutControls());
    }

    toggleMoreMenu() {
        const menu = this.querySelector('.more-menu');
        if (menu.classList.contains('open')) {
            this.closeMoreMenu();
            return;
        }
        const more = this.querySelector('.tools .more');
        menu.classList.add('open');
        // The top layer escapes the card's clipping. Old browsers lay it out inside the bar
        // (container-type makes .ui its containing block), where the card clips it.
        const popover = typeof menu.showPopover === 'function';
        if (popover) menu.showPopover();
        more.classList.add('on');
        more.setAttribute('aria-expanded', 'true');

        // anchor to "more": right edges aligned, above it if it fits, else on the side with more room
        const gap = 6; // px between "more" and its menu
        const base = popover
            ? {top: 0, right: document.documentElement.clientWidth, bottom: window.innerHeight}
            : this.querySelector('.ui').getBoundingClientRect();
        const anchor = more.getBoundingClientRect();
        let above;
        if (popover) {
            const height = menu.offsetHeight;
            above = anchor.top - height - gap >= 0 || anchor.top > window.innerHeight - anchor.bottom;
        } else {
            // inside the card there is no room below the bar, so it opens up and scrolls if taller
            above = true;
            const cardTop = this.querySelector('.card').getBoundingClientRect().top;
            const style = getComputedStyle(menu); // max-height excludes the padding
            const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
            menu.style.maxHeight = Math.max(anchor.top - cardTop - 2 * gap - padding, 40) + 'px';
        }
        menu.style.right = Math.max(base.right - anchor.right, 0) + 'px';
        menu.style.bottom = above ? base.bottom - anchor.top + gap + 'px' : 'auto';
        menu.style.top = above ? 'auto' : anchor.bottom - base.top + gap + 'px';

        const close = () => this.closeMoreMenu();
        // Tab out of the menu closes it. A null relatedTarget (window switch, a click Safari does
        // not focus) is left to the outside pointerdown.
        const blur = ev => {
            const to = ev.relatedTarget;
            if (to && !menu.contains(to) && to !== more) close();
        };
        const outside = ev => {
            const path = ev.composedPath();
            if (!path.includes(menu) && !path.includes(more)) close();
        };
        const escape = ev => {
            if (ev.key !== 'Escape') return;
            close();
            more.focus();
        };
        // removed together by closeMoreMenu()
        this._moreMenuListeners = new AbortController();
        const {signal} = this._moreMenuListeners;
        document.addEventListener('pointerdown', outside, {capture: true, signal});
        document.addEventListener('keydown', escape, {capture: true, signal});
        window.addEventListener('scroll', close, {capture: true, signal});
        window.addEventListener('resize', close, {signal});
        menu.addEventListener('focusout', blur, {signal});
        more.addEventListener('focusout', blur, {signal});
    }

    closeMoreMenu() {
        const menu = this.querySelector('.more-menu');
        if (!menu || !menu.classList.contains('open')) return;
        menu.classList.remove('open');
        if (typeof menu.hidePopover === 'function' && menu.matches(':popover-open')) menu.hidePopover();
        const more = this.querySelector('.tools .more');
        more.classList.remove('on');
        more.setAttribute('aria-expanded', 'false');
        this._moreMenuListeners.abort();
    }

    /** @param state {'idle'|'active'|'pending'} */
    setTalkState(state) {
        const talk = this.querySelector('.talk');
        if (!talk) return;
        talk.classList.toggle('active', state === 'active');
        talk.classList.toggle('pending', state === 'pending');
        talk.querySelector('ha-icon').icon = state === 'active' ? 'mdi:ear-hearing' : 'mdi:microphone';
        const keys = {idle: 'talk', active: 'listen', pending: 'connecting'};
        talk.querySelectorAll('.label > span').forEach(label => {
            label.textContent = this.t(keys[label.dataset.state]);
            label.classList.toggle('current', label.dataset.state === state);
        });
    }

    onmicchange(active) {
        this.setTalkState(active ? 'active' : 'idle');
    }

    /**
     * Show or hide the stats panel.
     * @param {boolean} [show] the state to set; toggles when omitted
     */
    toggleStats(show) {
        const statsEl = this.querySelector('.stats-overlay');
        if (!statsEl) return;
        if (show !== undefined && show === !statsEl.classList.contains('hidden')) return;
        const isHidden = statsEl.classList.toggle('hidden');
        const info = this.querySelector('.info');
        if (info) {
            info.classList.toggle('on', !isHidden);
            info.setAttribute('aria-pressed', String(!isHidden));
            info.querySelector('ha-icon').icon = isHidden ? 'mdi:information-outline' : 'mdi:information';
        }
        if (!isHidden) this.updateStats();
    }

    /**
     * Start or stop the microphone (2-way audio). Reports every failure to the user.
     */
    async toggleMicrophone() {
        if (this._micPending) return;

        if (this.micTrack) {
            this.stopTalking();
            return;
        }

        if (!window.isSecureContext) {
            this.notify(this.t('micNoHttps'));
            return;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            this.notify(this.t('micUnsupported'));
            return;
        }

        if (this._pauseStopped) {
            this.notify(this.t('micPaused'));
            return;
        }
        const pc = this.pc;
        if (!pc || pc.connectionState !== 'connected') {
            this.notify(this.t('micNotConnected'));
            return;
        }

        let sender = this.micSender;
        let transceiver = null;
        if (sender) {
            transceiver = pc.getTransceivers().find(t => t.sender === sender) || null;
        } else {
            transceiver = pc.getTransceivers().find(t =>
                t.direction === 'sendonly' && t.receiver && t.receiver.track && t.receiver.track.kind === 'audio'
            ) || null;
            if (transceiver) sender = this.micSender = transceiver.sender;
        }

        if (!sender) {
            this.notify(this.t('micNoChannel'));
            return;
        }
        if (transceiver && transceiver.currentDirection &&
            transceiver.currentDirection !== 'sendonly' && transceiver.currentDirection !== 'sendrecv') {
            this.notify(this.t('micNoBackchannel'));
            return;
        }

        this._micPending = true;
        this.setTalkState('pending');

        let stream = null;
        try {
            const audioConstraints = {
                audio: {
                    echoCancellation: {ideal: true},
                    noiseSuppression: {ideal: true},
                    autoGainControl: {ideal: true},
                },
                video: false,
            };
            try {
                stream = await navigator.mediaDevices.getUserMedia(audioConstraints);
            } catch (e) {
                stream = await navigator.mediaDevices.getUserMedia({audio: true});
            }
            const track = stream.getAudioTracks()[0];
            if (!track) throw new Error(this.t('micNoTrack'));

            // the connection may have changed while the permission prompt was open
            if (this.pc !== pc || pc.signalingState === 'closed') {
                throw new Error(this.t('micReconnected'));
            }
            await sender.replaceTrack(track);

            this.micStream = stream;
            this.micTrack = track;
            track.addEventListener('ended', () => {
                if (this.micTrack === track) this.stopTalking();
            });
            this.onmicchange(true);
        } catch (err) {
            console.warn('Microphone error:', err);
            if (stream) {
                try { stream.getTracks().forEach(t => t.stop()); } catch (e) {}
            }
            this.onmicchange(false);
            if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
                this.notify(this.t('micDenied'));
            } else if (err && err.name === 'NotFoundError') {
                this.notify(this.t('micNotFound'));
            } else {
                this.notify(this.t('micFailed') + ((err && (err.message || err.name)) || err));
            }
        } finally {
            this._micPending = false;
            // a pause made while the microphone was asked for, which then failed: the stop it waited for
            if (!this.micTrack) this.stopForPause();
        }
    }

    /**
     * Stop talking, and the stream with it if the user paused it meanwhile: stopForPause() spares a conversation.
     * Not from onmicchange(): a teardown stops the microphone too, and the stop would run inside it.
     */
    stopTalking() {
        this.stopMicrophone();
        this.stopForPause();
    }

    startStats() {
        if (this._statsInterval || !this.config.ui) return;
        this._statsLastBytes = 0;
        this._statsLastTime = 0;
        this._statsLastPc = null;
        this._statsInterval = setInterval(() => this.updateStats(), 1500);
    }

    stopStats() {
        if (!this._statsInterval) return;
        clearInterval(this._statsInterval);
        this._statsInterval = 0;
    }

    async updateStats() {
        const el = this.querySelector('.stats-overlay');
        if (!el || el.classList.contains('hidden')) return;

        const parts = [];
        if (this.video && this.video.videoWidth) {
            parts.push(`${this.video.videoWidth}x${this.video.videoHeight}`);
        }

        const pc = this.pc;
        if (!pc) {
            // MSE / HLS / MJPEG: no RTC statistics, show what we know
            // the badge, which for an `hls` stream names the engine that plays it; go2rtc's HLS keeps its 'HLS'
            // badge, so its engine follows as the `hls_engine` value a user would set
            const modeEl = this.querySelector('.mode');
            const mode = (modeEl && modeEl.dataset.mode) || '';
            const engine = !this.config.hls && this.hlsActive && this.hlsPlayer.engine;
            if (mode && mode.indexOf('Loading') < 0) {
                parts.unshift(engine && mode === 'HLS' ? `HLS (${engine})` : modeEl.innerText);
            }
            el.innerText = parts.length ? parts.join(' • ') : this.t('noData');
            return;
        }

        if (pc !== this._statsLastPc) {
            // bytesReceived restarts from zero on every new connection
            this._statsLastPc = pc;
            this._statsLastBytes = 0;
            this._statsLastTime = 0;
        }

        if (pc.connectionState !== 'connected') {
            el.innerText = this.t('connecting');
            return;
        }

        try {
            const stats = await pc.getStats();
            let fps = null;
            let currentBytes = null;
            let rtt = null;
            stats.forEach(report => {
                if (report.type === 'inbound-rtp' && report.kind === 'video') {
                    if (report.framesPerSecond !== undefined) fps = Math.round(report.framesPerSecond);
                    currentBytes = report.bytesReceived;
                } else if (report.type === 'candidate-pair' && (report.state === 'succeeded' || report.nominated)) {
                    if (report.currentRoundTripTime !== undefined) {
                        rtt = Math.round(report.currentRoundTripTime * 1000);
                    }
                }
            });

            const now = performance.now();
            let bitRateStr = '';
            if (currentBytes !== null && this._statsLastBytes > 0 && currentBytes >= this._statsLastBytes) {
                const dt = (now - this._statsLastTime) / 1000;
                if (dt > 0.5) {
                    const bps = ((currentBytes - this._statsLastBytes) * 8) / dt;
                    bitRateStr = bps >= 1000000
                        ? (bps / 1000000).toFixed(1) + ' Mbps'
                        : Math.round(bps / 1000) + ' kbps';
                }
            }
            if (currentBytes !== null) {
                this._statsLastBytes = currentBytes;
                this._statsLastTime = now;
            }

            if (fps !== null) parts.push(`${fps} fps`);
            if (bitRateStr) parts.push(bitRateStr);
            if (rtt !== null) parts.push(`${rtt} ms`);

            el.innerText = parts.length ? parts.join(' • ') : this.t('noData');
        } catch (e) {
            // pc closed between the check and getStats() - next tick will recover
        }
    }

    renderShortcuts() {
        if (!this.config.shortcuts) return;

        const card = this.querySelector('.card');
        card.insertAdjacentHTML('beforebegin', `
            <style>
                .shortcuts {
                    position: absolute;
                    top: 5px;
                    left: 5px;
                }
            </style>
        `);
        card.insertAdjacentHTML('beforeend', '<div class="shortcuts"></div>');

        const shortcuts = this.querySelector('.shortcuts');
        shortcuts.addEventListener('click', ev => {
            const index = ev.target.dataset ? ev.target.dataset.index : undefined;
            const value = index !== undefined ? this.config.shortcuts[index] : undefined;
            if (!value) return;
            if (value.more_info !== undefined) {
                const event = new Event('hass-more-info', {
                    bubbles: true,
                    cancelable: true,
                    composed: true,
                });
                event.detail = {entityId: value.more_info};
                ev.target.dispatchEvent(event);
            }
            if (value.service !== undefined) {
                const [domain, name] = value.service.split('.');
                this.hass.callService(domain, name, value.service_data || {});
            }
        });

        shortcuts.innerHTML = this.config.shortcuts.map((value, index) => `
            <ha-icon data-index="${index}" icon="${escapeHTML(value.icon || '')}" title="${escapeHTML(value.name || '')}"></ha-icon>
        `).join('');
    }

    renderStyle() {
        if (!this.config.style) return;

        const style = document.createElement('style');
        style.textContent = String(this.config.style);
        this.querySelector('.card').insertAdjacentElement('beforebegin', style);
    }

    get hasAudio() {
        return (
            (this.video.srcObject && this.video.srcObject.getAudioTracks && this.video.srcObject.getAudioTracks().length) ||
            (this.video.mozHasAudio || this.video.webkitAudioDecodedByteCount) ||
            (this.video.audioTracks && this.video.audioTracks.length)
        );
    }
}

// the module can be loaded twice (two dashboard resources, or the same file under
// a new ?v= in an open tab); a second define() would throw
if (!customElements.get('speakeasy-card')) {
    customElements.define('speakeasy-card', SpeakeasyCard);

    window.customCards = window.customCards || [];
    window.customCards.push({
        type: 'speakeasy-card',
        name: 'Speakeasy',
        preview: false,
        description: 'Doorbell, intercom and camera card: WebRTC video, push-to-talk two-way audio, HD/SD/LD stream switching and mobile-friendly controls',
    });

    console.info(`speakeasy-card ${VERSION}`);
}
