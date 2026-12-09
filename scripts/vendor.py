#!/usr/bin/env python3
"""Update third-party files in vendor/, pinned in vendor/vendor.json.

Files in vendor/ are unmodified upstream copies of a specific commit or package version.
Do not edit them by hand: scripts/build.py checks their sha256 against the manifest.

A manifest entry names its source in one of two ways:
    {"repo": "owner/name", "commit": "<sha>", "path": "..."}   a file of a GitHub repository
    {"npm": "package", "version": "x.y.z", "path": "..."}      a file of a published npm package (its registry
                                                                tarball, checked against the registry's integrity)

Usage:
    python3 scripts/vendor.py update digital-ptz.js            # re-download at the pinned commit
    python3 scripts/vendor.py update digital-ptz.js <commit>   # move to another commit
    python3 scripts/vendor.py update hls.light.min.mjs 1.7.5   # move an npm package to another version: every
                                                               # entry of that package moves with it
    python3 scripts/vendor.py add hls.js.LICENSE --npm hls.js --version 1.7.4 --path LICENSE --license Apache-2.0
"""

import argparse
import base64
import hashlib
import io
import json
import os
import sys
import tarfile
import urllib.parse
import urllib.request

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VENDOR_DIR = os.path.join(ROOT_DIR, 'vendor')
MANIFEST = os.path.join(VENDOR_DIR, 'vendor.json')
RAW_URL = 'https://raw.githubusercontent.com/{repo}/{commit}/{path}'
NPM_REGISTRY = 'https://registry.npmjs.org'


def load_manifest():
    """Read the vendor/vendor.json manifest."""
    with open(MANIFEST, 'r', encoding='utf-8') as f:
        return json.load(f)


def sha256(data):
    """Return the hex sha256 of the bytes."""
    return hashlib.sha256(data).hexdigest()


def fetch(url, timeout=60):
    """Return the body of a GET request."""
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return resp.read()


def source(entry):
    """Short name of an entry's upstream source, for messages."""
    if 'npm' in entry:
        return f'npm {entry["npm"]}@{entry["version"]}'
    return f'{entry["repo"]}@{entry["commit"][:7]}'


def check_integrity(data, integrity, what):
    """Exit unless the bytes match a Subresource-Integrity-style string (`sha512-<base64>`, maybe several)."""
    for item in integrity.split():
        algorithm, _, expected = item.partition('-')
        if algorithm in ('sha256', 'sha384', 'sha512'):
            if base64.b64encode(hashlib.new(algorithm, data).digest()).decode() == expected:
                return
    sys.exit(f'ERROR: {what} does not match the registry integrity {integrity}')


def npm_tarball(package, version):
    """Open the registry tarball of an npm package version, checked against the registry's dist.integrity.

    The git tags of a package often lack its build output (hls.js has no dist/ in git), so the published
    tarball is the copy users get from npm and every CDN.
    """
    meta_url = f'{NPM_REGISTRY}/{urllib.parse.quote(package, safe="@")}/{urllib.parse.quote(version)}'
    dist = json.loads(fetch(meta_url))['dist']
    data = fetch(dist['tarball'], timeout=120)
    check_integrity(data, dist['integrity'], dist['tarball'])
    return tarfile.open(fileobj=io.BytesIO(data), mode='r:gz')


def npm_file(tar, entry):
    """Read one file of the package from its tarball (in memory: nothing is extracted to disk)."""
    member = 'package/' + entry['path']
    try:
        file = tar.extractfile(member)
    except KeyError:
        file = None
    if file is None:
        sys.exit(f'ERROR: {source(entry)} has no file {entry["path"]}')
    return file.read()


def save(name, entry, data):
    """Write a vendored file and record its sha256 in its manifest entry."""
    with open(os.path.join(VENDOR_DIR, name), 'wb') as f:
        f.write(data)
    entry['sha256'] = sha256(data)
    print(f'vendor/{name} <- {source(entry)} ({len(data)} bytes)')


def update(name, ref, manifest=None):
    """Re-download file name (optionally at a new commit / version) and update the manifest."""
    manifest = manifest or load_manifest()
    if name not in manifest:
        sys.exit(f'ERROR: {name} not in {os.path.relpath(MANIFEST, ROOT_DIR)}')
    entry = manifest[name]

    if 'npm' in entry:
        # files of one package stay at one version (a build and its LICENSE): they move together
        package = entry['npm']
        version = ref or entry['version']
        group = {n: e for n, e in manifest.items() if e.get('npm') == package}
        # every file is read before any is written: a file missing at the new version leaves vendor/ as it was
        with npm_tarball(package, version) as tar:
            files = {n: npm_file(tar, {**e, 'version': version}) for n, e in group.items()}
        for member_name, data in files.items():
            group[member_name]['version'] = version
            save(member_name, group[member_name], data)
    else:
        if ref:
            entry['commit'] = ref
        save(name, entry, fetch(RAW_URL.format(**entry), timeout=30))

    with open(MANIFEST, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2)
        f.write('\n')


def add(name, args):
    """Add a new manifest entry and download its file."""
    manifest = load_manifest()
    if name in manifest:
        sys.exit(f'ERROR: {name} is already in {os.path.relpath(MANIFEST, ROOT_DIR)}; use update')
    npm, github = (args.npm, args.version), (args.repo, args.commit)
    if not (all(npm) and not any(github) or all(github) and not any(npm)):
        sys.exit('ERROR: give either --repo and --commit, or --npm and --version')
    if args.npm:
        entry = {'npm': args.npm, 'version': args.version}
    else:
        entry = {'repo': args.repo, 'commit': args.commit}
    entry.update(path=args.path, license=args.license)
    manifest[name] = entry
    update(name, None, manifest)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='cmd', required=True)
    p_update = sub.add_parser('update', help='download a vendored file from upstream')
    p_update.add_argument('name')
    p_update.add_argument('ref', nargs='?', help='GitHub commit, or npm version')
    p_add = sub.add_parser('add', help='vendor a new file')
    p_add.add_argument('name', help='file name in vendor/')
    p_add.add_argument('--repo', help='GitHub repository, owner/name')
    p_add.add_argument('--commit')
    p_add.add_argument('--npm', help='npm package name')
    p_add.add_argument('--version')
    p_add.add_argument('--path', required=True, help='path of the file in the repository or package')
    p_add.add_argument('--license', required=True, help='SPDX identifier')
    args = parser.parse_args()
    if args.cmd == 'add':
        add(args.name, args)
    else:
        update(args.name, args.ref)


if __name__ == '__main__':
    main()
