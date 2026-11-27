# FRPC project workflow

- The canonical worktree is the directory containing this file and `build.py`. The nested legacy clone, if present, is not the source of truth.
- After **every source, packaging, documentation or test change**, run `python build.py` from this worktree. A completed change includes a successful push to `krysof/synology-frpc` on `main`; report the verified commit. A local build or NAS deployment alone is not completion.
- Use `python build.py --local-only` only for explicit offline/preview builds (including forks). It does not publish. If a release commit was made but its push failed, retry with `python build.py --push-only` without rebuilding.
- Never force-push, overwrite remote changes, run a blanket `git add .`, or publish private configuration, backups, credentials, local logs, session data, screenshots or build artifacts. Review and extend the source allowlist intentionally when adding a new source location.
- Do not install a package or restart NAS services merely to publish a source change.
