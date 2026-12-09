#!/usr/bin/env python3
"""Tests for the checks in scripts/build.py that need no browser (CI runs them).

Usage:
    python3 scripts/tests/test_build.py

The play-site guard (PLAY_CALLS) is tested on the bundle's real sources (vendor/video-rtc.js and src/), edited in
memory the way an upstream update or a change in src/ might edit them. Each edit first asserts its anchor is there,
so a change that moves an anchor fails here instead of letting the test pass without testing anything.
"""

import contextlib
import importlib.util
import io
import os
import subprocess
import sys
import unittest
from unittest import mock

# importing build.py must leave no __pycache__ in scripts/
sys.dont_write_bytecode = True

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUILD_PY = os.path.join(ROOT_DIR, 'scripts', 'build.py')


def load_build():
    """scripts/build.py as a module (it is a script, not a package)."""
    spec = importlib.util.spec_from_file_location('speakeasy_build', BUILD_PY)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


build = load_build()


def read(name):
    with open(os.path.join(ROOT_DIR, name), 'r', encoding='utf-8') as f:
        return f.read()


class PlayCallsCase(unittest.TestCase):
    """Edits one source in memory and checks it against its PLAY_CALLS entry."""
    NAME = None

    def edited(self, anchor, replacement):
        """The source with its one `anchor` replaced."""
        code = read(self.NAME)
        self.assertEqual(code.count(anchor), 1, f'anchor not found once in {self.NAME}: {anchor!r}')
        return code.replace(anchor, replacement)

    def problems(self, code):
        return build.play_call_problems(code, build.PLAY_CALLS.get(self.NAME, []))

    def assert_one_new(self, code, text, how):
        problems = self.problems(code)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn(text, problems[0])
        self.assertIn(how, problems[0])


class SourcesTest(unittest.TestCase):
    def test_every_source_matches_the_list(self):
        for name in build.SOURCES:
            with self.subTest(name=name):
                self.assertEqual(build.play_call_problems(read(name), build.PLAY_CALLS.get(name, [])), [])

    def test_list_names_only_sources(self):
        with mock.patch.dict(build.PLAY_CALLS, {'src/gone.js': []}), \
                contextlib.redirect_stderr(io.StringIO()) as err, self.assertRaises(SystemExit):
            build.check_play_calls()
        self.assertIn('src/gone.js', err.getvalue())

    def test_check_reads_every_source(self):
        # the build's check, not only the in-memory one: each file of the bundle (src/ too) against its own entry
        for name in [n for n in build.SOURCES if build.PLAY_CALLS.get(n)]:
            with self.subTest(name=name):
                with mock.patch.dict(build.PLAY_CALLS, {name: []}), \
                        contextlib.redirect_stderr(io.StringIO()) as err, self.assertRaises(SystemExit):
                    build.check_play_calls()
                self.assertIn(name, err.getvalue())

    def test_file_without_an_entry_may_not_play(self):
        code = 'export class Extra {\n    start(video) {\n        video.play();\n    }\n}\n'
        self.assertEqual(build.play_call_problems(code, build.PLAY_CALLS.get('src/extra.js', [])),
                         ['new: video.play in start() (line 3): bypasses VideoRTCExt.play()'])

    def test_check_passes_on_repo(self):
        result = subprocess.run([sys.executable, BUILD_PY, '--check'], capture_output=True, text=True,
                                env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'})
        self.assertEqual(result.returncode, 0, result.stderr)


class UpstreamPlayCallsTest(PlayCallsCase):
    """vendor/video-rtc.js starts playback only where PLAY_CALLS expects it."""
    NAME = 'vendor/video-rtc.js'

    def test_new_this_play_fails(self):
        code = self.edited('    onclose() {\n', '    onclose() {\n        this.play();\n')
        self.assert_one_new(code, 'this.play in onclose()', 'goes through VideoRTCExt.play()')

    def test_direct_video_play_fails(self):
        code = self.edited('    onopen() {\n', '    onopen() {\n        this.video.play();\n')
        self.assert_one_new(code, 'this.video.play in onopen()', 'bypasses VideoRTCExt.play()')

    def test_autoplay_fails(self):
        code = self.edited('        this.video.playsInline = true;\n',
                           '        this.video.playsInline = true;\n        this.video.autoplay = true;\n')
        self.assert_one_new(code, 'autoplay in oninit()', 'bypasses VideoRTCExt.play()')

    def test_reference_fails(self):
        code = self.edited('    onclose() {\n', '    onclose() {\n        setTimeout(this.play.bind(this), 0);\n')
        self.assert_one_new(code, 'this.play in onclose()', 'goes through VideoRTCExt.play()')

    def test_second_call_in_listed_method_fails(self):
        # `this.mseCodecs = '';` alone is in the constructor too: play() right before it makes it onmse()'s
        anchor = "        this.play();\n        this.mseCodecs = '';"
        code = self.edited(anchor, "        this.play();\n        this.play();\n        this.mseCodecs = '';")
        problems = self.problems(code)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn('new: this.play in onmse()', problems[0])
        # every line of the method's sites, so the reviewer finds the new one
        self.assertRegex(problems[0], r'\(line \d+, \d+\)')

    def test_removed_site_reported(self):
        anchor = "        this.play();\n        this.mseCodecs = '';"
        code = self.edited(anchor, "        this.mseCodecs = '';")
        self.assertEqual(self.problems(code), ['gone: this.play in onmse() (moved or removed)'])

    def test_comment_ignored(self):
        code = self.edited('    onclose() {\n', '    onclose() {\n        // this.play();\n')
        self.assertEqual(self.problems(code), [])

    def test_code_after_a_comment_counts(self):
        # a comment that ends on the line hides nothing after it
        code = self.edited('    onclose() {\n', '    onclose() {\n        /* Safari */ this.video.play();\n')
        self.assert_one_new(code, 'this.video.play in onclose()', 'bypasses VideoRTCExt.play()')

    def test_comment_over_lines_ignored(self):
        code = self.edited('    onclose() {\n', '    onclose() {\n        /*\n        this.play();\n        */\n')
        self.assertEqual(self.problems(code), [])

    def test_slashes_in_a_string_or_regex_start_no_comment(self):
        for line in ("        const url = 'ws://host'; this.video.play();\n",
                     '        const url = `ws://${host}`; this.video.play();\n',
                     '        const ok = /a\\/\\/b/.test(url); this.video.play();\n'):
            with self.subTest(line=line):
                code = self.edited('    onclose() {\n', '    onclose() {\n' + line)
                self.assert_one_new(code, 'this.video.play in onclose()', 'bypasses VideoRTCExt.play()')


class SrcPlayCallsTest(PlayCallsCase):
    """src/ starts playback only where PLAY_CALLS expects it: new code cannot bypass VideoRTCExt.play()."""
    NAME = 'src/speakeasy-card.js'
    ANCHOR = '        if (playing && video.paused) this.play();\n'

    def edited_in_apply_muted(self, line):
        return self.edited(self.ANCHOR, self.ANCHOR + line)

    def test_direct_video_play_fails(self):
        for line, site in (('        video.play();\n', 'video.play'),
                           ('        this.video.play().catch(() => {});\n', 'this.video.play'),
                           ('        video?.play();\n', 'video?.play'),
                           ("        this.querySelector('video').play();\n", '.play'),
                           ('        HTMLMediaElement.prototype.play.call(video);\n',
                            'HTMLMediaElement.prototype.play')):
            with self.subTest(line=line):
                code = self.edited_in_apply_muted(line)
                self.assert_one_new(code, f'new: {site} in applyMuted()', 'bypasses VideoRTCExt.play()')

    def test_call_with_space_or_line_break_at_its_dot_fails(self):
        # a chained call broken before (or after) its dot is one site, on the line of `play`
        for line in ('        video\n            .play()\n            .catch(() => {});\n',
                     '        video .play();\n',
                     '        video.\n            play();\n'):
            with self.subTest(line=line):
                code = self.edited_in_apply_muted(line)
                self.assert_one_new(code, 'new: video.play in applyMuted()', 'bypasses VideoRTCExt.play()')
                at = code.index(line) + line.index('play')
                self.assertIn(f'(line {code.count(chr(10), 0, at) + 1})', self.problems(code)[0])

    def test_regex_after_a_keyword_hides_no_code(self):
        # a `/*` inside a regular expression after `return` or `typeof` starts no comment that runs to a later `*/`
        for line in ('        const f = x => { return /a\\/*b/.test(x); };\n',
                     '        const g = typeof /a\\/*b/;\n'):
            with self.subTest(line=line):
                code = self.edited_in_apply_muted(line + '        video.play();\n        // done */\n')
                self.assert_one_new(code, 'new: video.play in applyMuted()', 'bypasses VideoRTCExt.play()')
        # a property named like a keyword divides: no regular expression that would end at the comment's first `/`
        code = self.edited_in_apply_muted("        const half = size.in / 2; // the card's video.play()\n")
        self.assertEqual(self.problems(code), [])

    def test_bracket_access_fails(self):
        for line in ("        video['play']();\n", '        video["play"]();\n', '        video[`play`]();\n'):
            with self.subTest(line=line):
                code = self.edited_in_apply_muted(line)
                self.assert_one_new(code, 'in applyMuted()', 'bypasses VideoRTCExt.play()')

    def test_autoplay_fails(self):
        # HTML attribute names ignore case: `AUTOPLAY` in markup or setAttribute() turns autoplay on too
        for line in ('        video.autoplay = true;\n',
                     "        video.setAttribute('autoplay', '');\n",
                     "        video.setAttribute('AUTOPLAY', '');\n",
                     '        this.innerHTML = `<video autoplay muted></video>`;\n',
                     "        this.innerHTML = '<video AutoPlay muted></video>';\n"):
            with self.subTest(line=line):
                code = self.edited_in_apply_muted(line)
                self.assert_one_new(code, 'autoplay in applyMuted()', 'bypasses VideoRTCExt.play()')

    def test_new_this_play_fails(self):
        code = self.edited('    updatePlayButton() {\n', '    updatePlayButton() {\n        this.play();\n')
        self.assert_one_new(code, 'this.play in updatePlayButton()', 'goes through VideoRTCExt.play()')

    def test_moved_site_reported(self):
        # applyMuted()'s play() moved into a new method: both ends are reported
        code = self.edited(self.ANCHOR, '        if (playing && video.paused) this.resume();\n    }\n\n'
                                        '    resume() {\n        this.play();\n')
        problems = self.problems(code)
        self.assertEqual(len(problems), 2, problems)
        self.assertRegex(problems[0], r'^new: this\.play in resume\(\) \(line \d+\): goes through')
        self.assertEqual(problems[1], 'gone: this.play in applyMuted() (moved or removed)')

    def test_selector_is_no_site(self):
        # a CSS class in a selector
        code = self.edited_in_apply_muted("        this.querySelector('.play ha-icon');\n")
        self.assertEqual(self.problems(code), [])

    def test_prose_with_a_dot_before_play_is_no_site(self):
        # a string is no code: a sentence that ends before `play` is not a member access
        code = self.edited_in_apply_muted("        const note = 'the stream ended. play starts it again';\n")
        self.assertEqual(self.problems(code), [])

    def test_computed_name_call_fails(self):
        # the name may be 'play': every call through a computed name is a site to review
        for line in ("        const name = 'play';\n        video[name]();\n",
                     "        video['pl' + 'ay']();\n",
                     '        video[this.method]?.();\n',
                     '        video[name].call(video);\n'):
            with self.subTest(line=line):
                code = self.edited_in_apply_muted(line)
                self.assert_one_new(code, 'new: video[] in applyMuted()', 'a computed name, called or taken out')
        # an index read that nothing calls is none
        self.assertEqual(self.problems(self.edited_in_apply_muted('        const first = video[0];\n')), [])

    def test_computed_name_called_through_an_expression_or_taken_out_fails(self):
        # called as the value of an expression around it, through Reflect.apply, or taken out by destructuring
        for line in ('        (0, video[name])();\n',
                     '        (ready ? video[name] : noop)();\n',
                     '        (video[name] || noop)();\n',
                     '        Reflect.apply(video[name], video, []);\n',
                     '        video[name]``;\n',
                     '        const {[name]: start} = video;\n'):
            with self.subTest(line=line):
                code = self.edited_in_apply_muted(line)
                self.assert_one_new(code, 'new: video[] in applyMuted()', 'a computed name, called or taken out')
        # a lookup only read or tested is none (one stored and called later is not seen: PLAY_CALLS)
        for line in ('        const label = labels[name] || name;\n',
                     '        if (video[name] && ready) noop();\n'):
            with self.subTest(line=line):
                self.assertEqual(self.problems(self.edited_in_apply_muted(line)), [])

    def test_destructured_play_fails(self):
        for line, site in (('        const {play} = video;\n', 'video.play'),
                           ('        const {play: start} = this.video;\n', 'this.video.play'),
                           ("        const {['play']: start} = video;\n", 'video.play'),
                           ('        let start;\n        ({play: start} = video);\n', 'video.play'),
                           ('        const start = ({play}) => play;\n', '.play')):
            with self.subTest(line=line):
                code = self.edited_in_apply_muted(line)
                self.assert_one_new(code, f'new: {site} in applyMuted()', 'bypasses VideoRTCExt.play()')

    def test_reference_with_space_before_its_dot_fails(self):
        # nothing calls it here, but the reference can be called later: no CSS selector is code
        code = self.edited_in_apply_muted('        const start = video\n            .play;\n')
        self.assert_one_new(code, 'new: video.play in applyMuted()', 'bypasses VideoRTCExt.play()')

    def test_regex_after_an_if_head_hides_no_code(self):
        # after the `)` of an `if` head a `/` starts a regular expression: its `/*` starts no comment
        code = self.edited_in_apply_muted('        if (playing) /a\\/*b/.test(String(video));\n'
                                          '        video.play();\n        // done */\n')
        self.assert_one_new(code, 'new: video.play in applyMuted()', 'bypasses VideoRTCExt.play()')

    def test_code_in_markup_fails(self):
        code = self.edited_in_apply_muted('        this.innerHTML = `<video onloadeddata="this.play()"></video>`;\n')
        self.assert_one_new(code, 'new: .play in applyMuted()', 'bypasses VideoRTCExt.play()')

    def test_class_field_counts_as_its_own_member(self):
        # an arrow function in a class field belongs to that field, not to the method above it
        anchor = '    updatePlayButton() {\n'
        code = self.edited(anchor, '    resume = () => this.video.play();\n\n' + anchor)
        self.assert_one_new(code, 'new: this.video.play in resume()', 'bypasses VideoRTCExt.play()')

    def test_source_that_does_not_parse_fails(self):
        code = self.edited_in_apply_muted('        video.play(;\n')
        with contextlib.redirect_stderr(io.StringIO()) as err, self.assertRaises(SystemExit):
            self.problems(code)
        line = code.count(chr(10), 0, code.index('video.play(;')) + 1
        self.assertIn(f'<code>:{line}:', err.getvalue())

    def test_descendant_selector_is_no_site(self):
        # white space before the dot, as in a chain broken before `.play`, but nothing calls it: CSS
        for line in ('        const css = `.controls.compact .play { color: red; }`;\n',
                     '        const css = `ha-card .play ha-icon, .bar .play:hover {}`;\n',
                     "        this.querySelector('.controls .play');\n"):
            with self.subTest(line=line):
                self.assertEqual(self.problems(self.edited_in_apply_muted(line)), [])
        # ...while a call so broken is still one, however it calls
        for line in ('        video\n            ?.play();\n', '        video\n            .play.call(video);\n'):
            with self.subTest(line=line):
                code = self.edited_in_apply_muted(line)
                self.assert_one_new(code, '.play in applyMuted()', 'bypasses VideoRTCExt.play()')

    # a template inside another one's `${}`, whose `</b>` and `</i>` are no regular expression
    NESTED = "        const html = `${[1].map(n => `<b>${n}</b>`).join('')}</i>`;\n"

    def test_nested_template_keeps_its_slashes(self):
        # a `//` in a later template starts no comment that would hide the code after it
        code = self.edited_in_apply_muted(self.NESTED + "        const note = `a // b`; video.play();\n")
        self.assert_one_new(code, 'video.play in applyMuted()', 'bypasses VideoRTCExt.play()')

    def test_comment_after_nested_template_ignored(self):
        code = self.edited_in_apply_muted(self.NESTED + "        // the card's video.play()\n"
                                                        "        const note = `x`;\n")
        self.assertEqual(self.problems(code), [])


class PrivateMethodTest(PlayCallsCase):
    """A site in a private method (`#name()`) is reported by that method; HlsPlayer's play callback is a site."""
    NAME = 'src/hls-player.js'

    def test_site_in_private_method(self):
        code = self.edited('    #playNative(attempt) {\n', '    #playNative(attempt) {\n        this.video.play();\n')
        self.assert_one_new(code, 'this.video.play in #playNative()', 'bypasses VideoRTCExt.play()')

    def test_new_call_of_the_play_callback_fails(self):
        code = self.edited('    #playNative(attempt) {\n', '    #playNative(attempt) {\n        this.#play();\n')
        self.assert_one_new(code, 'new: this.#play in #playNative()', "HlsPlayer's play callback")

    def test_site_at_top_level(self):
        # after the class: not the last method's
        code = read(self.NAME) + '\nexport const start = v => v.play();\n'
        self.assert_one_new(code, 'v.play in <top level>()', 'bypasses VideoRTCExt.play()')


class PrivateFieldTest(PlayCallsCase):
    """A private field named like the attribute is no site."""
    NAME = 'src/iframe-embed.js'

    def test_private_field_is_no_site(self):
        code = self.edited('        this.#autoplay = null;\n    }\n',
                           '        this.#autoplay = null;\n        this.#autoplay = undefined;\n    }\n')
        self.assertEqual(self.problems(code), [])


class CodecsCallsTest(unittest.TestCase):
    """No source hands codecs() the video's canPlayType unbound (CODECS_UNBOUND_RE)."""

    def test_sources_pass(self):
        for name in build.SOURCES:
            with self.subTest(name=name):
                self.assertEqual(build.codecs_call_problems(read(name)), [])

    def test_unbound_method_fails(self):
        for call in ('this.codecs(this.video.canPlayType)', 'this.codecs(video.canPlayType)',
                     'this.codecs( this.video?.canPlayType )', 'codecs(canPlayType)'):
            with self.subTest(call=call):
                code = "onmp4() {\n    this.send({type: 'mp4', value: " + call + '});\n}\n'
                self.assertEqual(build.codecs_call_problems(code), [f'line 2: {call.removeprefix("this.")}'])

    def test_wrapped_method_passes(self):
        for call in ('this.codecs(type => this.video.canPlayType(type))', 'this.codecs(isSupported)',
                     'this.codecs(VideoMSE.isTypeSupported)', 'this.codecs(video.canPlayType.bind(video))'):
            with self.subTest(call=call):
                self.assertEqual(build.codecs_call_problems(f'const value = {call};\n'), [])

    def test_check_reads_every_source(self):
        # the build's check, src/ as much as vendor/: the card's onmp4() copy is where the bare method last was
        for name in build.SOURCES:
            with self.subTest(name=name):
                code = read(name) + '\nthis.codecs(this.video.canPlayType);\n'

                def fake_open(path, *args, edited=code, target=os.path.join(ROOT_DIR, name), **kwargs):
                    if os.path.abspath(path) == target:
                        return io.StringIO(edited)
                    return open(path, *args, **kwargs)

                # build.py's own `open`, a module global that shadows the builtin for its reads only
                with mock.patch.object(build, 'open', fake_open, create=True), \
                        contextlib.redirect_stderr(io.StringIO()) as err, self.assertRaises(SystemExit):
                    build.check_codecs_calls()
                self.assertIn(name, err.getvalue())


class NodeTest(unittest.TestCase):
    def test_check_fails_without_node(self):
        # the check parses the sources with node: without it the build fails rather than skip the check
        with mock.patch.object(build.shutil, 'which', return_value=None), \
                contextlib.redirect_stderr(io.StringIO()) as err, self.assertRaises(SystemExit):
            build.check_play_calls()
        self.assertIn('node not found', err.getvalue())


if __name__ == '__main__':
    unittest.main()
