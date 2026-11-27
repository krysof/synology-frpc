"""Exercise a real push to a disposable local bare repository, never GitHub."""
from pathlib import Path
from contextlib import redirect_stdout
from io import StringIO
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import publish_source as pub


class Publishing(unittest.TestCase):
    def test_excludes_private_and_generated_paths(self):
        for path in ['frpc.toml','spk/source/etc/frpc.toml','.hapi/log.txt',
                     'dist/app.spk','frpc-manager/frpc-manager.exe','tests/.env','private.key']:
            with self.subTest(path=path), self.assertRaises(ValueError):
                pub.check_paths([path])
        pub.check_paths(['frp/client/dsm_status.go','spk/source/etc/frpc.toml.default','tests/ui_smoke.py'])

    def test_local_remote_and_retry(self):
        with TemporaryDirectory() as d:
            base=Path(d);root=base/'work';root.mkdir()
            def run(*args):
                return subprocess.check_output(['git',*args],cwd=root)
            run('init','-q','--bare',str(base/'remote.git'))
            run('init','-q','-b','main')
            for key,value in [('user.name','test'),('user.email','test@example.invalid'),('commit.gpgsign','false')]:
                run('config',key,value)
            for name in ['build.sh','spk/source/ui/manager.cgi']:
                f=root/name;f.parent.mkdir(parents=True,exist_ok=True);f.write_text('#!/bin/sh\n','ascii')
                f.chmod(0o755)  # Match actual checkout permissions when core.fileMode=true.
            run('add','--','build.sh','spk/source/ui/manager.cgi')
            run('commit','-qm','baseline')
            run('remote','add','origin',str(base/'remote.git'))
            run('push','-q','origin','HEAD:refs/heads/main')
            with patch.object(pub,'ROOT',root):
                with self.assertRaises(ValueError):pub.preflight()  # untrusted origin
                with patch.object(pub,'preflight',side_effect=pub.remote_tip):
                    (root/'README.md').write_text('demo','ascii')
                    snap=base/'snapshot';snap.mkdir()
                    original,tree=pub.snapshot(snap)
                    self.assertEqual((snap/'README.md').read_text(),'demo')
                    with redirect_stdout(StringIO()), patch.object(pub,'push_pending',side_effect=RuntimeError('offline')):
                        with self.assertRaises(RuntimeError):pub.finish(original,tree,'v20260101.1')
                    self.assertEqual(pub.remote_tip(),original)
                    head=run('rev-parse','HEAD').decode().strip()
                    self.assertNotEqual(head,original)
                    with redirect_stdout(StringIO()):
                        pub.push_pending()
                    self.assertEqual(pub.remote_tip(),head)
                    # Even explicitly staged secrets must not get published.
                    (root/'README.md').write_text('-----BEGIN '+'PRIVATE KEY-----','ascii')
                    run('add','README.md')
                    with self.assertRaisesRegex(ValueError,'credential'):
                        pub.snapshot(base/'bad')
