"""Run an x86_64 SPK's actual Linux binaries without DSM or any external network."""
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import time


def no_tcp_listeners(pid):
    fds = Path('/proc/{}/fd'.format(pid))
    links = set()
    for fd in fds.iterdir():
        try:
            links.add(os.readlink(str(fd)))
        except FileNotFoundError:
            pass
    for table in ('tcp','tcp6'):
        for line in Path('/proc/net/'+table).read_text().splitlines()[1:]:
            f=line.split()
            assert f[3]!='0A' or 'socket:[{}]'.format(f[9]) not in links, (pid,table,line)


def run(package):
    with TemporaryDirectory() as tmp, tarfile.open(package) as spk:
        d=Path(tmp)
        with tarfile.open(fileobj=io.BytesIO(spk.extractfile('package.tgz').read())) as payload:
            for name in ('bin/frpc','bin/frpc-manager','etc/frpc.toml.default'):
                out=d/Path(name).name
                out.write_bytes(payload.extractfile(name).read())
                out.chmod(0o700)
        manager,core,config=d/'frpc-manager',d/'frpc',d/'frpc.toml'
        subprocess.run([str(core),'verify','-c',str(d/'frpc.toml.default')],check=True)
        config.write_text('serverAddr = "127.0.0.1"\nserverPort = 1\nloginFailExit = false\n[webServer]\naddr="0.0.0.0"\nport=7400\n')
        manager_args=[str(manager),'-frpc',str(core),'-config',str(config)]
        sock=d/'.manager/manager.sock'

        def api(path,body=None):
            args=['curl','--max-time','20','-sS','--unix-socket',str(sock),'http://localhost'+path]
            if body is not None: args+=['-H','Content-Type: application/json','-d',json.dumps(body)]
            return json.loads(subprocess.check_output(args))

        p=subprocess.Popen(manager_args)
        try:
            for _ in range(100):
                if (d/'.manager/status.sock').exists():break
                time.sleep(.05)
            state=api('/api/service/status'); assert state['running'] and state['pid']
            no_tcp_listeners(p.pid);no_tcp_listeners(state['pid'])
            assert (sock.stat().st_mode & 0o777)==0o600
            assert isinstance(api('/api/proxy/status'),dict)
            cfg=api('/api/config')
            assert 'error' in api('/api/config',{'config':'[[broken','revision':cfg['revision'],'apply':True})
            assert api('/api/service/status')['pid']==state['pid']
            assert api('/api/config')==cfg
            update=cfg['config']+'\n# preserved\n'
            assert api('/api/config',{'config':update,'revision':cfg['revision'],'apply':False})['revision']==hashlib.sha256(update.encode()).hexdigest()
            assert not api('/api/service/status')['running']
            assert config.with_suffix('.toml.bak').read_text()==cfg['config']
            auth_env=dict(os.environ,REQUEST_METHOD='GET',SERVER_PROTOCOL='HTTP/1.1',HTTP_HOST='nas.test',REQUEST_URI='/webman/3rdparty/frpc/manager.cgi')
            assert 'Status: 401' in subprocess.check_output([str(manager),'-cgi'],env=auth_env).decode()
        finally:
            p.terminate();p.wait(timeout=12)
        p=subprocess.Popen(manager_args)
        try:
            for _ in range(100):
                if sock.exists():break
                time.sleep(.05)
            assert not api('/api/service/status')['running']
        finally:
            p.terminate();p.wait(timeout=12)
        print('PASS: packaged core/manager, private sockets, no TCP listener, verify, backup, persisted stop, CGI denial')

if __name__=='__main__':
    run(sys.argv[1])

