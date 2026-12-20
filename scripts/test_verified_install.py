"""Disposable, offline tests. Real rename, file bytes and hashes. Mocked signing and ps."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import plistlib
import verified_install as tool


class Replacement(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.old = self.root / 'Old.app'
        self.new = self.root / 'New.app'
        self.backup = self.root / 'Backup.app'
        for path, version in [(self.old,'1'), (self.new,'2')]:
            (path / 'Contents' / 'MacOS').mkdir(parents=True)
            (path / 'Contents' / 'Resources').mkdir()
            (path / 'Contents' / 'Resources' / 'app.asar').write_bytes(version.encode())
            (path / 'Contents' / 'Info.plist').write_bytes(plistlib.dumps({
                'CFBundleIdentifier':tool.ID, 'CFBundleShortVersionString':version, 'CFBundleExecutable':'Pilot',
            }))
            binary = path / 'Contents' / 'MacOS' / 'Pilot'
            binary.write_bytes(version.encode())
            binary.chmod(0o755)
            (path / 'Current').symlink_to('Contents')
        self.original = tool.digest(self.old)
        self.candidate = tool.digest(self.new)
        for key in ['check_signature', 'check_idle']:
            stub = patch.object(tool, key)
            setattr(self, key, stub.start())
            self.addCleanup(stub.stop)

    def perform(self, action, version='1', expected=None):
        args=[action,'--app',str(self.old),'--version',version,'--expect',expected or self.original,
              '--backup',str(self.backup)]
        if action=='install':
            args+=['--candidate',str(self.new),'--candidate-hash',self.candidate]
        if action=='rollback':
            args+=['--backup-hash',self.original]
        tool.run(args)

    def test_round_trip(self):
        self.perform('backup')
        self.assertEqual(tool.digest(self.backup),self.original)
        self.perform('install')
        self.assertEqual(tool.digest(self.old), self.candidate)
        self.perform('rollback','2', self.candidate)
        self.assertEqual(tool.digest(self.old), self.original)

    def test_mismatch_and_backup_required(self):
        for action,version,expected in [('install','1',None),('backup','2',None),('backup','1',self.candidate)]:
            with self.assertRaises(RuntimeError):
                self.perform(action,version,expected)
        self.assertFalse(self.backup.exists())
        self.perform('backup')
        (self.backup/'extra').write_text('tamper')
        with self.assertRaises(RuntimeError):
            self.perform('install')
        self.assertEqual(tool.digest(self.old),self.original)

    def test_running_and_changed_candidate(self):
        self.perform('backup')
        self.check_idle.side_effect=RuntimeError('running')
        with self.assertRaises(RuntimeError):
            self.perform('install')
        self.check_idle.side_effect=None
        (self.new/'extra').write_text('tamper')
        with self.assertRaises(RuntimeError):
            self.perform('install')
        self.assertEqual(tool.digest(self.old),self.original)

    def test_reject_escaping_link(self):
        (self.new/'Bad').symlink_to('..')
        with self.assertRaises(RuntimeError):
            tool.digest(self.new)

    def test_automatic_recovery_on_verification_failure(self):
        self.perform('backup')
        def fail_final(path):
            if path==self.old and tool.digest(path)==self.candidate:
                raise RuntimeError('postflight')
        self.check_signature.side_effect=fail_final
        with self.assertRaisesRegex(RuntimeError,'postflight'):
            self.perform('install')
        self.assertEqual(tool.digest(self.old),self.original)


if __name__ == '__main__':
    unittest.main()
