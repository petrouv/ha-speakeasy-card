#!/usr/bin/env python3
"""Browser tests of the built speakeasy-card.js: the real bundle in headless Google Chrome.

The stand (stand.html) gives the card stand-ins for the Home Assistant frontend (a fake `hass`, minimal
`ha-card` / `ha-icon` elements), a fake go2rtc WebSocket and, when a test asks for it, the Speakeasy
integration's record protocol. The tests themselves are in tests.js; this script serves the repository (with the
WebRTC Camera integration's frames of go2rtc streams, `poster`), makes the HLS fixtures, routes the network and
reports the results.

Needs Playwright for Python, Google Chrome (Playwright channel `chrome`: Chromium builds have neither H.264 nor
native HLS) and ffmpeg (with libx264) on PATH or in $FFMPEG. hls.js is the file the build writes next to the
bundle, served from the repository like in a real install.

    python3 scripts/build.py              # the stand uses the built bundle, rebuild first
    python3 scripts/tests/run.py          # all tests
    python3 scripts/tests/run.py switch   # only tests whose name contains `switch`
"""
import argparse
import functools
import http.server
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import parse_qs, urlencode, urlsplit

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(os.path.dirname(HERE))
# media fixtures live outside the repository: binaries are never committed
CACHE_DIR = os.environ.get('SPEAKEASY_TEST_CACHE') or os.path.join(tempfile.gettempdir(), 'speakeasy-card-tests')

# The fixture: one encode cut into 1 s segments (H.264 baseline + AAC in MPEG-TS), long enough for every test
# to play a fresh live stream from its start. Bump FIXTURE_VERSION when the command changes.
FIXTURE_VERSION = 1
FIXTURE_SEGMENTS = 90
VOD_SEGMENTS = 6
# a live playlist lists this many segments, the first request already a full window (hls.js waits for three)
LIVE_WINDOW = 4
# a request the test wants to hang (a native player that never gets data) is answered after this long: later than
# the native watchdog's wait for data (NATIVE_HLS_STARTUP, 20 s), so the watchdog is what gives up
HANG_SECONDS = 40
# the first segment a test wants slow (a server that takes a while to cut it) is answered after this long
SLOW_SECONDS = 10
TEST_TIMEOUT = 90   # seconds per test, enforced in the page
# The frame the WebRTC Camera integration's `poster` answers with: a JPEG of one colour (blue), unlike any picture of
# the stand's streams, made once per SNAPSHOT_VERSION. Bump it when the command changes.
SNAPSHOT_VERSION = 1
SNAPSHOT_SIZE = '160x120'
# a `slow_*` poster is answered after this long, and a `trickle_*` one sends the rest of its body after it: past the
# shortened SNAPSHOT_TIMEOUT of a test that wants the card to give up, well within the card's own 30 s
SNAPSHOT_SLOW_SECONDS = 3

# A test with the option `insecure` opens the stand under this name instead of 127.0.0.1: Chrome maps it to the
# local server, and the page is not a secure context (like Home Assistant on plain http in a LAN), so APIs such as
# navigator.userAgentData are missing there
INSECURE_HOST = 'ha.example.test'
# A test with the option `webkit` runs in Chrome that says it is not Chromium (the card's IS_CHROMIUM is false), the
# way Safari answers the same questions: Safari's own branches run with Chrome's media stack
WEBKIT_SCRIPT = '''
Object.defineProperty(Navigator.prototype, 'userAgentData', {configurable: true, get: () => undefined});
Object.defineProperty(Navigator.prototype, 'vendor', {configurable: true, get: () => 'Apple Computer, Inc.'});
'''
LOCAL_HOSTS = ('127.0.0.1', 'localhost', INSECURE_HOST)
# provider frames for `iframe` streams: https is required by the card, so the route answers it locally
FRAME_ORIGIN = 'https://frame.test'
# Rutube's embed player, answered locally by a stand-in for its postMessage API: it says `player:ready` when it
# loads, reports every command it gets back as `stand:command`, and `player:changeState` playing after a play
RUTUBE_ORIGIN = 'https://rutube.ru'
YOUTUBE_ORIGIN = 'https://www.youtube-nocookie.com'
RUTUBE_PLAYER = '''<!doctype html><title>rutube</title><script>
const send = (type, data = {}) => parent.postMessage(JSON.stringify({type, data}), '*');
addEventListener('message', ev => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    send('stand:command', {command: msg.type});
    if (msg.type === 'player:play') send('player:changeState', {state: 'playing'});
});
send('player:ready');
</script>'''
# the hls.js file the build writes next to the bundle (any version), and the stand's switch for it
HLS_JS_PATH_RE = re.compile(r'/hls\.light-[^/]*\.min\.js')
HLS_JS_SWITCH_RE = re.compile(r'/__stand/hlsjs/(ok|missing)')
# the query of the import that gets the real file, from the stand's counting wrapper module
HLS_JS_REAL = 'stand-real'


def fail(message):
    """Stop the run with a message: a setup problem, not a failed test."""
    sys.exit(f'ERROR: {message}')


def find_ffmpeg():
    """Path of ffmpeg: $FFMPEG or the one on PATH."""
    ffmpeg = os.environ.get('FFMPEG') or shutil.which('ffmpeg')
    if not ffmpeg:
        fail('ffmpeg not found: install it or point $FFMPEG at it')
    return ffmpeg


def make_fixtures():
    """Encode the segments once per FIXTURE_VERSION into the cache; returns the directory."""
    out = os.path.join(CACHE_DIR, f'fixture-v{FIXTURE_VERSION}')
    done = os.path.join(out, 'done')
    if os.path.exists(done):
        return out
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    fps = 15
    command = [
        find_ffmpeg(), '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', f'testsrc2=size=320x180:rate={fps}',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
        '-t', str(FIXTURE_SEGMENTS),
        '-c:v', 'libx264', '-profile:v', 'baseline', '-pix_fmt', 'yuv420p', '-b:v', '150k',
        # a keyframe at every segment start, so every segment can begin a stream
        '-g', str(fps), '-keyint_min', str(fps), '-sc_threshold', '0',
        '-c:a', 'aac', '-b:a', '48k',
        '-f', 'hls', '-hls_time', '1', '-hls_playlist_type', 'vod',
        '-hls_segment_filename', os.path.join(out, 'seg%03d.ts'), os.path.join(out, 'encoded.m3u8'),
    ]
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        fail('ffmpeg could not make the HLS fixture:\n' + result.stderr)
    count = len([name for name in os.listdir(out) if name.endswith('.ts')])
    if count < FIXTURE_SEGMENTS:
        fail(f'ffmpeg made {count} segments, expected {FIXTURE_SEGMENTS}')
    open(done, 'w').close()
    return out


def make_snapshot():
    """Encode the poster frame once per SNAPSHOT_VERSION into the cache; returns its path."""
    path = os.path.join(CACHE_DIR, f'snapshot-v{SNAPSHOT_VERSION}.jpeg')
    if os.path.exists(path):
        return path
    os.makedirs(CACHE_DIR, exist_ok=True)
    partial = path + '.part'
    command = [
        find_ffmpeg(), '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', f'color=c=blue:size={SNAPSHOT_SIZE}',
        '-frames:v', '1', '-update', '1', '-f', 'image2', '-c:v', 'mjpeg', partial,
    ]
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        fail('ffmpeg could not make the snapshot fixture:\n' + result.stderr)
    os.replace(partial, path)
    return path


class StandServer(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        # a closed page drops its media requests mid-answer (hung ones above all): not a test failure
        if not isinstance(sys.exc_info()[1], (ConnectionError, TimeoutError)):
            super().handle_error(request, client_address)


class StandHandler(http.server.SimpleHTTPRequestHandler):
    """The repository as is, plus the HLS fixtures:

    /fixtures/vod/<key>/index.m3u8   a finished 6 s stream
    /fixtures/live/<key>/index.m3u8  a live stream with a sliding window, starting when <key> is first asked
    /api/webrtc/hls/<key>/...        the same live stream where upstream looks for go2rtc's HLS
    /hang/...                        answered (404) only after HANG_SECONDS
    /slow/<fixture path>             the fixture, its first segment per key only after SLOW_SECONDS
    /api/webrtc/ws?poster=<name>     the WebRTC Camera integration's frame of a go2rtc stream, see send_poster()
    Segments sit next to their playlist (segNNN.ts). Nothing is cached: every test starts its own stream.
    """
    fixture_dir = None
    snapshot_path = None
    live_starts = {}
    live_lock = threading.Lock()
    slow_keys = set()

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_GET(self):
        url = urlsplit(self.path)
        path = url.path
        if path == '/api/webrtc/ws':
            self.send_poster(parse_qs(url.query).get('poster', [''])[0])
            return
        if path.startswith('/hang/'):
            time.sleep(HANG_SECONDS)
            self.send_error(404)
            return
        if path.startswith('/slow/'):
            path = path[len('/slow'):]
            key = path.rsplit('/', 2)[-2]
            with self.live_lock:
                first = key not in self.slow_keys
                self.slow_keys.add(key)
            if first:
                time.sleep(SLOW_SECONDS)
        match = re.fullmatch(r'/(fixtures/vod|fixtures/live|api/webrtc/hls)/([\w-]+)/(index\.m3u8|seg\d{3}\.ts)',
                             path)
        if not match:
            super().do_GET()
            return
        kind, key, name = match.groups()
        if name.endswith('.ts'):
            self.send_file(os.path.join(self.fixture_dir, name), 'video/mp2t')
        elif kind == 'fixtures/vod':
            self.send_text(self.playlist(0, VOD_SEGMENTS - 1, True))
        else:
            with self.live_lock:
                start = self.live_starts.setdefault(key, time.monotonic())
            newest = LIVE_WINDOW - 1 + int(time.monotonic() - start)
            last = min(newest, FIXTURE_SEGMENTS - 1)
            self.send_text(self.playlist(max(0, last - LIVE_WINDOW + 1), last, newest >= FIXTURE_SEGMENTS - 1))

    def send_poster(self, name):
        """Answer a `poster` request by the poster's name, as the WebRTC Camera integration might: `deny_*` 403
        (a user who is not an administrator, from WebRTC Camera 3.7.0), `empty_*` 200 with no body (a source with
        nothing to give), `fail_*` 500, `text_*` 200 with something that is not a JPEG, `bad_*` 200 `image/jpeg`
        whose body is not one (no FF D8), `slow_*` the frame after SNAPSHOT_SLOW_SECONDS, `trickle_*` the headers
        and the first half of the frame at once, the rest after SNAPSHOT_SLOW_SECONDS; any other name the frame at
        once. The signature is not checked: the tests look at what was signed and requested."""
        if name.startswith('deny_'):
            self.send_error(403)
        elif name.startswith('fail_'):
            self.send_error(500)
        elif name.startswith('empty_'):
            self.send_body(b'', 'image/jpeg')
        elif name.startswith('text_'):
            self.send_body(b'no frame', 'text/plain')
        elif name.startswith('bad_'):
            self.send_body(b'no frame, but labelled as one', 'image/jpeg')
        elif name.startswith('trickle_'):
            self.send_trickle(self.snapshot_path, 'image/jpeg')
        else:
            if name.startswith('slow_'):
                time.sleep(SNAPSHOT_SLOW_SECONDS)
            self.send_file(self.snapshot_path, 'image/jpeg')

    @staticmethod
    def playlist(first, last, ended):
        lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:1', f'#EXT-X-MEDIA-SEQUENCE:{first}']
        for index in range(first, last + 1):
            lines += ['#EXTINF:1.000000,', f'seg{index:03d}.ts']
        if ended:
            lines.append('#EXT-X-ENDLIST')
        return '\n'.join(lines) + '\n'

    def send_text(self, text):
        self.send_body(text.encode(), 'application/vnd.apple.mpegurl')

    def send_file(self, path, content_type):
        try:
            with open(path, 'rb') as f:
                data = f.read()
        except FileNotFoundError:
            self.send_error(404)
            return
        self.send_body(data, content_type)

    def send_trickle(self, path, content_type):
        """Send the headers and the first half of a file, the rest only after SNAPSHOT_SLOW_SECONDS: a body that
        stalls on its way. A client that gave up meanwhile has closed the connection."""
        with open(path, 'rb') as f:
            data = f.read()
        half = len(data) // 2
        self.send_response(200)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        try:
            self.wfile.write(data[:half])
            self.wfile.flush()
            time.sleep(SNAPSHOT_SLOW_SECONDS)
            self.wfile.write(data[half:])
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_body(self, data, content_type):
        self.send_response(200)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def setup_routes(context, options, external):
    """Route the page's network: nothing leaves the machine, hls.js is counted (or missing, on request)."""

    def is_local(url):
        return urlsplit(url).hostname in LOCAL_HOSTS

    def block(route):
        external.append(route.request.url)
        route.abort()

    # registered first, so it runs last: Playwright tries routes in reverse order of registration
    context.route(lambda url: not is_local(url), block)

    context.route(FRAME_ORIGIN + '/**', lambda route: route.fulfill(
        status=200, content_type='text/html', body='<!doctype html><title>provider</title><p>provider player</p>'))
    context.route(RUTUBE_ORIGIN + '/**', lambda route: route.fulfill(
        status=200, content_type='text/html', body=RUTUBE_PLAYER))
    # YouTube's player needs a referrer (error 153): the stand-in reports the Referer header its page came with
    context.route(YOUTUBE_ORIGIN + '/**', lambda route: route.fulfill(
        status=200, content_type='text/html', body='<!doctype html><title>youtube</title><script>parent.postMessage('
        + json.dumps({'stand': 'referer', 'value': route.request.headers.get('referer', '')}) + ", '*')</script>"))

    # The card imports hls.js from the file next to the bundle. Its answer is a wrapper module that imports the
    # real file (served by the repository server) and hands it to the stand's hlsjs.wrap(), which counts the
    # instances. `hlsjs: 'missing'` answers 404 instead, until the page flips the switch (stand.setHlsJs).
    hls_js = {'state': options.get('hlsjs') or 'ok'}

    def serve_hls_js(route):
        url = urlsplit(route.request.url)
        if HLS_JS_REAL in parse_qs(url.query, keep_blank_values=True):
            route.continue_()
        elif hls_js['state'] == 'missing':
            route.fulfill(status=404, body='')
        else:
            route.fulfill(status=200, content_type='text/javascript',
                          body=f"import Hls from '{url.path}?{HLS_JS_REAL}';\n"
                               'export default window.hlsjs.wrap(Hls);\n')

    def switch_hls_js(route):
        hls_js['state'] = HLS_JS_SWITCH_RE.fullmatch(urlsplit(route.request.url).path).group(1)
        route.fulfill(status=204, body='')

    context.route(lambda url: is_local(url) and HLS_JS_PATH_RE.fullmatch(urlsplit(url).path), serve_hls_js)
    context.route(lambda url: is_local(url) and HLS_JS_SWITCH_RE.fullmatch(urlsplit(url).path), switch_hls_js)

    def media(route):
        # Chrome's own HLS fetches as `media`, hls.js with XHR: a test can fail only the native engine.
        # Keys name the behaviour: native-refuse-* (an error at once), native-stall-* (no data, no error),
        # native-slow-* (the first segment comes after SLOW_SECONDS)
        request = route.request
        if request.resource_type == 'media':
            path = urlsplit(request.url).path
            if '/native-refuse' in path:
                route.fulfill(status=500, body='')
                return
            for key, prefix in (('/native-stall', '/hang'), ('/native-slow', '/slow')):
                if key in path and path.endswith('.ts'):
                    url = urlsplit(request.url)
                    route.continue_(url=f'{url.scheme}://{url.netloc}{prefix}{path}')
                    return
        route.continue_()

    context.route(re.compile(r'.*/(fixtures|api/webrtc/hls)/.*'), media)


def main():
    """Run the tests one by one, each in a fresh browser context (clean cache, storage and routes)."""
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('filter', nargs='*', help='run only tests whose name contains one of these')
    parser.add_argument('--headed', action='store_true', help='show the browser')
    parser.add_argument('--verbose', '-v', action='store_true', help='print console messages of passing tests')
    args = parser.parse_args()

    if not os.path.exists(os.path.join(ROOT_DIR, 'speakeasy-card.js')):
        fail('no speakeasy-card.js: run python3 scripts/build.py first')
    if not any(HLS_JS_PATH_RE.fullmatch('/' + name) for name in os.listdir(ROOT_DIR)):
        fail('no hls.light-<version>.min.js next to the bundle: run python3 scripts/build.py first')
    StandHandler.fixture_dir = make_fixtures()
    StandHandler.snapshot_path = make_snapshot()

    handler = functools.partial(StandHandler, directory=ROOT_DIR)
    server = StandServer(('127.0.0.1', 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_address[1]}'
    stand_path = '/scripts/tests/stand.html'
    insecure_origin = f'http://{INSECURE_HOST}:{server.server_address[1]}'

    passed = failed = 0
    try:
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(channel='chrome', headless=not args.headed,
                                            args=['--autoplay-policy=no-user-gesture-required',
                                                  f'--host-resolver-rules=MAP {INSECURE_HOST} 127.0.0.1'])
            except PlaywrightError as e:
                fail(f'Google Chrome did not start (Playwright channel `chrome`): {e.message.splitlines()[0]}')

            page = browser.new_page()
            page.goto(origin + stand_path)
            page.wait_for_function('window.ready === true', timeout=15000)
            tests = page.evaluate('window.testList()')
            page.close()
            if args.filter:
                tests = [t for t in tests if any(word in t['name'] for word in args.filter)]
            if not tests:
                fail('no test matches ' + ' '.join(args.filter))

            for test in tests:
                name, options = test['name'], test['options']
                context = browser.new_context(viewport={'width': 1000, 'height': 1600})
                external, problems, console = [], [], []
                setup_routes(context, options, external)
                if options.get('webkit'):
                    context.add_init_script(WEBKIT_SCRIPT)
                page = context.new_page()
                page.on('pageerror', lambda e: problems.append(f'page error: {e}'))
                page.on('console', lambda m: console.append(f'console.{m.type}: {m.text}'))
                started = time.monotonic()
                try:
                    stand = (insecure_origin if options.get('insecure') else origin) + stand_path
                    page.goto(stand + '?' + urlencode({'lang': options.get('lang', 'en')}))
                    page.wait_for_function('window.ready === true', timeout=15000)
                    checks = page.evaluate('([name, timeout]) => window.runTest(name, timeout)',
                                           [name, TEST_TIMEOUT * 1000])
                except PlaywrightError as e:
                    checks = [['test ran', False, e.message.splitlines()[0]]]
                context.close()
                checks += [[problem, False, None] for problem in problems]
                checks += [[f'nothing fetched from outside: {url}', False, None] for url in external]
                bad = [c for c in checks if not c[1]]
                seconds = time.monotonic() - started
                if bad:
                    failed += 1
                    print(f'FAIL {name} ({seconds:.1f} s)')
                    for check, ok, info in checks:
                        mark = '  ok   ' if ok else '  FAIL '
                        detail = '' if ok or info is None else '  -> ' + json.dumps(info, ensure_ascii=False)
                        print(mark + check + detail)
                    for line in console:
                        print('    ' + line)
                else:
                    passed += 1
                    print(f'ok   {name} ({len(checks)} checks, {seconds:.1f} s)')
                    if args.verbose:
                        for line in console:
                            print('    ' + line)
            browser.close()
    finally:
        server.shutdown()

    print(f'\n{passed} passed, {failed} failed')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
