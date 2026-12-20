"""Explicit, digest-pinned macOS Compact backup, replacement and rollback.

Run inspect on each trusted .app first. Compare each reported sha256 with
your release evidence. Backup must use a new path. Both replacement operations
require a separately verified backup. No profile, process or image is altered.
"""
import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import plistlib
import stat
import subprocess
import tempfile


ID = 'com.jrikner.discopilot.layoutsync1215'


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason)


def digest(root):
    """Cover every relative path, mode, symlink target and file content."""
    h = hashlib.sha256()
    for path in sorted(root.rglob('*')):
        mode = path.lstat().st_mode
        entry = [str(path.relative_to(root)), mode]
        if stat.S_ISLNK(mode):
            link = os.readlink(path)
            require(not os.path.isabs(link) and root.resolve() in path.resolve(strict=True).parents,
                    'Escaping symlink in bundle')
            entry.append(link)
        elif stat.S_ISREG(mode):
            content = hashlib.sha256()
            with path.open('rb') as src:
                for chunk in iter(lambda: src.read(1048576), b''):
                    content.update(chunk)
            entry.append(content.hexdigest())
        else:
            require(stat.S_ISDIR(mode), 'Unexpected special file in bundle')
        h.update(json.dumps(entry).encode() + b'\n')
    return h.hexdigest()


def check_signature(path):
    subprocess.run(['/usr/bin/codesign','--verify','--deep','--strict',str(path)],check=True)


def check_idle(app):
    names = subprocess.check_output(['/bin/ps','-axww','-o','comm='], text=True)
    require(names.strip(), 'Cannot read process list')
    require(not any(line.strip().casefold().startswith(str(app).casefold()+'/')
                    for line in names.splitlines()), 'Quit this installation before replacement')


def inspect(path, expected=None, version=None):
    require(path.is_dir() and not path.is_symlink() and path.suffix=='.app', 'Expected a real .app directory')
    info = plistlib.loads((path/'Contents'/'Info.plist').read_bytes())
    require(info['CFBundleIdentifier']==ID, 'Wrong Compact bundle identity')
    name = info['CFBundleExecutable']
    require(Path(name).name==name and os.access(path/'Contents'/'MacOS'/name,os.X_OK),'Missing executable')
    require((path/'Contents'/'Resources'/'app.asar').is_file(), 'Missing packaged renderer')
    actual = info['CFBundleShortVersionString']
    require(version is None or actual==version, 'Version mismatch')
    check_signature(path)
    sha = digest(path)
    require(expected is None or sha==expected, 'Bundle digest mismatch')
    return {'path':str(path),'id':ID,'sha256':sha,'version':actual}


def exchange(first, second, flag):
    # Darwin renamex_np performs RENAME_SWAP and RENAME_EXCL atomically.
    rename = ctypes.CDLL(None,use_errno=True).renamex_np
    rename.argtypes = [ctypes.c_char_p,ctypes.c_char_p,ctypes.c_uint]
    rename.restype = ctypes.c_int
    if rename(os.fsencode(first),os.fsencode(second),flag):
        err = ctypes.get_errno()
        raise OSError(err,os.strerror(err))


def bundle_path(raw):
    path = Path(raw).absolute()
    require(path.suffix=='.app' and not path.is_symlink(),'Expected .app path without symlink')
    return path.parent.resolve(strict=True)/path.name


def run(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest='action',required=True)
    for action in ['inspect','backup','install','rollback']:
        sub=subs.add_parser(action)
        sub.add_argument('--app',required=True,type=bundle_path)
        if action!='inspect':
            sub.add_argument('--backup',required=True,type=bundle_path)
            sub.add_argument('--expect',required=True,help='Trusted SHA-256 of installed bundle')
            sub.add_argument('--version',required=True,help='Expected installed short version')
        if action=='install':
            sub.add_argument('--candidate',type=bundle_path,required=True)
            sub.add_argument('--candidate-hash',required=True)
        if action=='rollback':
            sub.add_argument('--backup-hash',required=True)
    args=parser.parse_args(argv)
    app=args.app
    if args.action=='inspect':
        return inspect(app)
    paths=[app,args.backup]
    if args.action=='install':
        paths.append(args.candidate)
    for i,first in enumerate(paths):
        for second in paths[i+1:]:
            require(first!=second and first not in second.parents and second not in first.parents and
                    not (second.exists() and first.exists() and first.samefile(second)), 'Bundles must be separate')
    inspect(app,args.expect,args.version)
    check_idle(app)
    if args.action=='backup':
        require(not args.backup.exists(),'Backup already exists')
        source,dest,sha=app,args.backup,args.expect
    elif args.action=='install':
        inspect(args.backup,args.expect,args.version)
        source,dest,sha=args.candidate,app,args.candidate_hash
    else:
        source,dest,sha=args.backup,app,args.backup_hash
    inspect(source,sha)
    with tempfile.TemporaryDirectory(dir=dest.parent,prefix='.pilot-stage-') as tmp:
        staged=Path(tmp)/dest.name
        subprocess.run(['/usr/bin/ditto',str(source),str(staged)],check=True)
        inspect(staged,sha)
        inspect(app,args.expect,args.version)
        if args.action=='install':
            inspect(args.backup,args.expect,args.version)
        check_idle(app)
        if args.action=='backup':
            exchange(staged,dest,4)
            return inspect(dest,sha)
        exchange(staged,app,2)
        try:
            require(digest(staged)==args.expect,'Installed app changed during swap')
            return inspect(app,sha)
        except BaseException:
            exchange(staged,app,2)
            inspect(app,args.expect,args.version)
            raise


if __name__=='__main__':
    print(json.dumps(run(),sort_keys=True))
