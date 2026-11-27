"""Publish only reviewed project source. Never infer a remote or force-push."""
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parent
REMOTE = {
    protocol + 'krysof/synology-frpc' + suffix
    for protocol in ('https://github.com/', 'git@github.com:', 'ssh://git@github.com/')
    for suffix in ('', '.git')
}
ROOT_FILES = {'.gitattributes', '.gitignore', 'AGENTS.md', 'README.md', 'BUILD_VERSION',
              'build.py', 'build.sh', 'publish_source.py'}
SOURCE = re.compile(r'(?:frp/(?:go\.(?:mod|sum)|LICENSE|pkg/config/legacy/README\.md|'
                    r'(?:assets|client|cmd/frpc|pkg)/(?:[\w-]+/)*[\w-]+\.go|'
                    r'web/frpc/(?:embed\.go|dist/placeholder\.txt))|'
                    r'frpc-manager/(?:go\.(?:mod|sum)|[\w-]+\.go|web/[\w-]+\.(?:js|css|html))|'
                    r'spk/(?:INFO|PACKAGE_ICON(?:_256)?\.PNG|conf/privilege|'
                    r'scripts/(?:start-stop-status|(?:pre|post)(?:inst|uninst|upgrade))|'
                    r'source/(?:etc/frpc\.toml\.default|ui/(?:config|manager\.cgi|'
                    r'images/frpc-\d+\.png|session-v1/(?:entry\.html|session\.js))))|'
                    r'tests/[\w-]+\.py|ui-tools/(?:edit-toml\.js|package(?:-lock)?\.json|THIRD-PARTY-NOTICES\.txt))')
SECRETS = re.compile(rb'-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|'
                     rb'github_pat_[A-Za-z0-9_]{30,}|gh[pousr]_[A-Za-z0-9]{30,}|'
                     rb'https?://[^\s/:@]+:[^\s/@]+@github\.com/', re.I)


def git(*args, data=None):
    return subprocess.run(['git', '--literal-pathspecs', *args], cwd=ROOT,
                          input=data, stdout=subprocess.PIPE, check=True).stdout


def names(raw):
    return {p.decode('utf-8') for p in raw.split(b'\0') if p}


def check_paths(paths):
    for p in sorted(paths):
        if p not in ROOT_FILES and not SOURCE.fullmatch(p):
            raise ValueError(f'Not on publication allowlist: {p!r}. Review before proceeding.')


def remote_tip():
    fields = git('ls-remote', '--exit-code', 'origin', 'refs/heads/main').decode().split()
    if len(fields) != 2 or fields[1] != 'refs/heads/main':
        raise ValueError('Could not verify origin/main')
    return fields[0]


def preflight():
    if Path(git('rev-parse','--show-toplevel').decode().strip()).resolve() != ROOT:
        raise ValueError('Not the canonical source worktree (offline: --local-only)')
    if git('symbolic-ref', '--short', 'HEAD').strip() != b'main':
        raise ValueError('Publishing is allowed only on main; use --local-only for other branches.')
    for flags in ((), ('--push',)):
        urls = git('remote','get-url','--all',*flags,'origin').decode().splitlines()
        if len(urls) != 1 or urls[0] not in REMOTE:
            raise ValueError('Unexpected origin; only krysof/synology-frpc is allowed. Use --local-only for forks.')
    return remote_tip()


def audit(base, tree):
    changes = names(git('diff','--no-renames','--name-only','-z',base,tree,'--'))
    check_paths(changes)
    # Inspect actual staged/committed blobs (not potentially different working copies).
    blobs = {}
    for row in git('ls-tree','-r','-z',tree).split(b'\0'):
        if not row:
            continue
        meta, raw = row.split(b'\t',1)
        path = raw.decode()
        if path not in changes:
            continue
        mode, kind, oid = meta.split()
        if mode not in (b'100644',b'100755') or kind != b'blob':
            raise ValueError(f'Refusing link or submodule: {path}')
        blobs.setdefault(oid, []).append(path)
    raw = git('cat-file','--batch',data=b''.join(oid+b'\n' for oid in blobs))
    pos = 0
    for oid, paths in blobs.items():
        end = raw.index(b'\n', pos)
        found, kind, size = raw[pos:end].split()
        if found != oid or kind != b'blob':
            raise ValueError('Git blob mismatch')
        pos = end+1
        body = raw[pos:pos+int(size)]
        pos += len(body)+1
        for path in paths:
            if len(body)>2*1024*1024 or SECRETS.search(body):
                raise ValueError(f'Oversize source or possible credential: {path}')
            if path.lower().endswith('.png'):
                if not body.startswith(b'\x89PNG\r\n\x1a\n'):
                    raise ValueError(f'Invalid PNG: {path}')
            elif b'\0' in body:
                raise ValueError(f'Unexpected binary: {path}')


def snapshot(directory):
    base = preflight()
    if git('rev-parse','HEAD').decode().strip() != base:
        raise ValueError('Local and remote main differ. Retry an unpublished build with --push-only, or reconcile manually.')
    staged = names(git('diff','--cached','--no-renames','--name-only','-z'))
    changed = names(git('ls-files','--modified','--deleted','--others','--exclude-standard','-z'))
    check_paths(staged | changed)
    if staged & changed:
        raise ValueError('Partially staged files: finish reviewing/staging them first.')
    if changed:
        git('add','--pathspec-from-file=-','--pathspec-file-nul',
            data=b''.join(p.encode()+b'\0' for p in sorted(changed)))
    # Scripts are executable in Linux checkouts as well as in the SPK.
    scripts = names(git('ls-files','-z','spk/scripts')) | {'build.sh','spk/source/ui/manager.cgi'}
    git('update-index','--chmod=+x','--',*sorted(scripts))
    tree = git('write-tree').decode().strip()
    audit(base,tree)
    git('checkout-index','--all','--prefix='+directory.resolve().as_posix()+'/')
    return base, tree


def push_pending():
    base = preflight()
    head = git('rev-parse','HEAD').decode().strip()
    if head != base:
        parents = git('show','-s','--format=%P',head).decode().split()
        if parents != [base]:
            raise ValueError('Remote advanced or history diverged. Reconcile manually; no force-push.')
        tag = git('show',head+':BUILD_VERSION').decode().strip()
        if not re.fullmatch(r'v\d{8}\.[1-9]\d*',tag) or git('log','-1','--format=%s',head).decode().strip() != 'Build '+tag:
            raise ValueError('--push-only retries a release commit, not arbitrary unpublished history.')
        audit(base,head)
        git('-c','remote.origin.mirror=false','push','--no-follow-tags','--recurse-submodules=no',
            'origin',head+':refs/heads/main')
    if remote_tip() != head:
        raise ValueError('Could not confirm the release commit at origin/main.')
    print('Verified origin/main: '+head,flush=True)


def finish(base, tree, tag):
    if git('rev-parse','HEAD').decode().strip()!=base or git('write-tree').decode().strip()!=tree:
        raise ValueError('HEAD or index changed during build; not publishing.')
    if git('ls-files','--modified','--deleted','--others','--exclude-standard','-z'):
        raise ValueError('Source changed during build; review before publishing.')
    (ROOT/'BUILD_VERSION').write_text(tag+'\n','ascii')
    git('add','--','BUILD_VERSION')
    git('commit','-m','Build '+tag)
    try:
        push_pending()
    except Exception:
        print('Release committed but push not confirmed. Retry: python build.py --push-only',flush=True)
        raise
