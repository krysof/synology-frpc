"""Build DSM packages from source, never from a working config or checked-in binary."""
from datetime import date
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent
DIST = ROOT / 'dist'


def add(tar, name, data, mode=0o644):
    header = tarfile.TarInfo(name)
    header.mode, header.size = mode, len(data)
    tar.addfile(header, io.BytesIO(data))


def add_dirs(tar, names):
    # DSM selectively extracts directory members during preflight.
    for name in names:
        header = tarfile.TarInfo(name + '/')
        header.type, header.mode = tarfile.DIRTYPE, 0o755
        tar.addfile(header)


def next_sequence(day, counter, dist, published=None):
    stamp = day.strftime('%Y%m%d')
    last = counter.read_text('ascii').splitlines() if counter.exists() else []
    seq = 0
    if published and published.is_file():
        match = re.fullmatch(r'v(\d{8})\.([1-9]\d*)',published.read_text('ascii').strip())
        if not match:
            raise ValueError('Invalid BUILD_VERSION')
        if match[1]==stamp:
            seq = int(match[2])
    if last and last[0] == stamp:
        if len(last) != 2 or not re.fullmatch(r'[1-9]\d*', last[1]):
            raise ValueError(f'invalid build counter: {counter}')
        seq = max(seq,int(last[1]))
    # Also recover from a missing/outdated counter, including pre-v manifests.
    for path in dist.glob(f'SHA256SUMS-*{stamp}.*.txt'):
        match = re.fullmatch(rf'SHA256SUMS-v?{stamp}\.([1-9]\d*)\.txt', path.name)
        if match:
            seq = max(seq, int(match[1]))
    return seq + 1


def build(local_only=False, push_only=False):
    DIST.mkdir(exist_ok=True)
    # Hold one OS-owned lock across allocation and publication; crashes release it.
    with (DIST/'.build.lock').open('a+b') as lock:
        lock.seek(0)
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise SystemExit('Another build is active; try again when it finishes.') from exc
        except PermissionError as exc:  # Windows byte-range lock contention
            raise SystemExit('Cannot acquire the build lock; another build may be active.') from exc
        if local_only:
            build_packages(ROOT)
            print('Local build only; no Git commit or push.')
            return
        import publish_source
        if push_only:
            publish_source.push_pending()
            return
        with TemporaryDirectory(dir=DIST) as temp:
            source = Path(temp)
            base, tree = publish_source.snapshot(source)
            subprocess.run([sys.executable,'-B','-m','unittest','discover','-s','tests'],cwd=source,check=True)
            subprocess.run(['go','test','-buildvcs=false','./...'],cwd=source/'frpc-manager',check=True)
            tag = build_packages(source)
            publish_source.finish(base,tree,tag)


def build_packages(source):
    SPK = source/'spk'
    # DSM may be opened at / on a custom hostname; a relative launcher URL
    # resolves to /3rdparty/... instead of the CGI served under /webman/.
    ui = json.loads((SPK/'source/ui/config').read_text('utf8'))
    if ui['.url']['com.frpc.app']['url'] != '/webman/3rdparty/frpc/manager.cgi':
        raise ValueError('invalid DSM desktop launcher URL')
    counter = ROOT / '.build_count'
    day = date.today()
    today = day.strftime('%Y%m%d')
    seq = next_sequence(day, counter, DIST, source/'BUILD_VERSION')
    version = f'{today}.{seq}'
    tag = 'v' + version
    static_dir = 'ui/session-v1/' + tag
    with TemporaryDirectory(dir=DIST) as temp:
        stage = Path(temp)
        hashes = []
        for arch, goarch, machine in [('x86_64','amd64',62),('aarch64','arm64',183)]:
            env = dict(os.environ, GOOS='linux', GOARCH=goarch, CGO_ENABLED='0')
            for binary, module, target in [('frpc','frp','./cmd/frpc'),('frpc-manager','frpc-manager','.')]:
                subprocess.run(['go','build','-buildvcs=false','-trimpath','-ldflags=-s -w','-o',str(stage / binary),target],
                               cwd=source / module, env=env, check=True)
                hdr = (stage / binary).read_bytes()[:20]
                assert hdr[:6] == b'\x7fELF\x02\x01' and int.from_bytes(hdr[18:20],'little') == machine
            payload = stage / 'package.tgz'
            with tarfile.open(payload,'w:gz',format=tarfile.GNU_FORMAT) as t:
                add_dirs(t, ('bin','etc','ui','ui/images','ui/session-v1',static_dir,'licenses'))
                for name in ('frpc','frpc-manager'):
                    add(t,'bin/'+name,(stage/name).read_bytes(),0o755)
                for name in ('ui/config','ui/manager.cgi','etc/frpc.toml.default'):
                    data=(SPK/'source'/name).read_bytes().replace(b'\r\n',b'\n')
                    add(t,name,data,0o755 if name.endswith('.cgi') else 0o644)
                for f in sorted((SPK/'source/ui/images').glob('*.png')):
                    add(t,'ui/images/'+f.name,f.read_bytes())
                for name in ('entry.html','session.js','app.js','i18n.js','style.css','toml-editor.js','console.js'):
                    directory = SPK/'source/ui/session-v1' if name in ('entry.html','session.js') else source/'frpc-manager/web'
                    data=(directory/name).read_bytes()
                    if name=='entry.html':
                        add(t,'ui/session-v1/entry.html',data.replace(b'__BUILD_TAG__',tag.encode('ascii')))
                    else:
                        add(t,static_dir+'/'+name,data)
                add(t,'licenses/frp-LICENSE',(source/'frp/LICENSE').read_bytes())
                add(t,'licenses/toml-editor-NOTICES',(source/'ui-tools/THIRD-PARTY-NOTICES.txt').read_bytes())
            for dsm, minimum in [(6,'6.2-23739'),(7,'7.0-40000')]:
                name=f'frpc-{tag}-dsm{dsm}-{arch}.spk'
                info=(SPK/'INFO').read_text('utf8')
                for k,v in [('arch',arch),('version',version),('os_min_ver',minimum)]:
                    info=re.sub(rf'^{k}=.*$',f'{k}="{v}"',info,flags=re.M)
                with tarfile.open(stage/name,'w',format=tarfile.GNU_FORMAT) as t:
                    add(t,'INFO',info.encode())
                    add_dirs(t, ('scripts','conf'))
                    for f in sorted((SPK/'scripts').iterdir()):
                        if f.is_file(): add(t,'scripts/'+f.name,f.read_bytes().replace(b'\r\n',b'\n'),0o755)
                    for f in ('PACKAGE_ICON.PNG','PACKAGE_ICON_256.PNG','conf/privilege'):
                        add(t,f,(SPK/f).read_bytes())
                    add(t,'package.tgz',payload.read_bytes())
                hashes.append(f'{hashlib.sha256((stage/name).read_bytes()).hexdigest()}  {name}')
        for line in hashes:
            name=line.split('  ')[1]; (stage/name).replace(DIST/name)
            print(name,flush=True)
        manifest=f'SHA256SUMS-{tag}.txt'
        (stage/manifest).write_text('\n'.join(hashes)+'\n','ascii')
        (stage/manifest).replace(DIST/manifest)
        (stage/'counter').write_text(f'{today}\n{seq}\n','ascii')
        (stage/'counter').replace(counter)
        return tag


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description='Build, commit source and verify push to the project main branch.')
    opts = cli.add_mutually_exclusive_group()
    opts.add_argument('--local-only',action='store_true',help='Build offline, without staging, committing or pushing.')
    opts.add_argument('--push-only',action='store_true',help='Retry and verify an already committed release; do not rebuild.')
    build(**vars(cli.parse_args()))

