"""Use two read-only sources. All exchange operations target disposable copies."""
import sys
import json
import tempfile
import subprocess
from pathlib import Path
from verified_install import inspect, run, require

old, candidate=[Path(p).resolve(strict=True) for p in sys.argv[1:]]
before=inspect(old)
after=inspect(candidate)
require(before['sha256']!=after['sha256'],'Need two distinct sources')
print(json.dumps({'optimized':sys.flags.optimize,'old':before,'new':after}),flush=True)
with tempfile.TemporaryDirectory(prefix='disco-rollback-') as name:
    target, backup=Path(name)/'Trial.app', Path(name)/'Backup.app'
    subprocess.run(['/usr/bin/ditto',str(old),str(target)],check=True)
    def args(op, expected, *extra):
        return [op,'--app',str(target),'--backup',str(backup),'--expect',expected['sha256'],'--version',expected['version'],*extra]
    def refused(argv,reason):
        try:
            run(argv)
        except RuntimeError as err:
            require(reason in str(err),str(err))
            print('Refused',reason,flush=True)
        else:
            raise RuntimeError('Unexpected success')
    refused(args('backup',{**before,'version':'wrong'}),'Version mismatch')
    saved=run(args('backup',before))
    require(saved['sha256']==before['sha256'],'Backup drift')
    refused(args('backup',before),'Backup already exists')
    install=args('install',before,'--candidate',str(candidate),'--candidate-hash',after['sha256'])
    refused(install[:-1]+['0'*64],'Bundle digest mismatch')
    current=run(install)
    require(current['sha256']==after['sha256'],'Replacement drift')
    undo=args('rollback',after,'--backup-hash',saved['sha256'])
    refused(undo[:-1]+['0'*64],'Bundle digest mismatch')
    restored=run(undo)
    require(restored['sha256']==before['sha256'],'Rollback drift')
    print(json.dumps({'verified':True,'restored':restored['sha256'],'installed':current['sha256']}),flush=True)
