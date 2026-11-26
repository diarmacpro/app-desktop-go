# Agent Entry Point

Read this file first, then [checkpoint.md](./checkpoint.md). Use [README.md](./README.md) for user-facing behavior and [PRODUCTION_PLAN.md](./PRODUCTION_PLAN.md) for acceptance gates.

## Fixed direction

- Go Windows desktop host serves its own UI at loopback and opens it in the system browser; no embedded WebView and no online page as UI.
- Desktop → HTTPS JSON API → Cloudflare Worker → official Upstash Redis REST API. Only Worker holds service/admin secrets.
- MVP: one private text record per user; single-use invites; six-hour sessions; super-admin revokes all sessions for an account; app exit stops localhost server.
- Worker reports Redis health without exposing credentials. Initial desktop delivery is a portable `.exe`; Worker deployment is owner-operated through Wrangler.

## Resume protocol for agents

1. Inspect `git status --short --branch`; preserve worktree changes.
2. Read `checkpoint.md`, then the relevant source files and tests. Do not reread every document unless needed.
3. Pick one bounded milestone from `PRODUCTION_PLAN.md`; do not silently change the fixed direction above.
4. Never request, print, commit, or place real credentials in source, logs, command history, or artifacts. Use local fake/test secrets only.
5. Run the smallest relevant test/build. Report exact commands and results.
6. Update `checkpoint.md` with completed work, verification, blockers, and the next small task. Keep it factual and short.
7. Leave unresolved product choices as explicit questions; do not claim production deployment or readiness without evidence.

## Repository map

- `cmd/desktop/`: Go entry point and system-browser launch.
- `internal/desktop/`: loopback HTTP server and embedded local UI.
- `worker/src/`: Cloudflare Worker routes, auth, and Upstash REST client.
- `worker/test/`: Worker tests with a fake Redis REST endpoint.
- `worker/wrangler.jsonc`: non-secret Worker configuration and Secret Store binding slots.
- `.env.example`: reference checklist only; the app/Wrangler do not auto-load it.
- `README.md`: quick start; [worker/README.md](./worker/README.md): Worker setup/deploy.

## Quick commands

- Desktop tests: `go test ./cmd/... ./internal/...`
- Desktop static analysis: `go vet ./cmd/... ./internal/...`
- Desktop build: `go build -o app-desktop-go.exe ./cmd/desktop`
- Windows cross-build from Go: `GOOS=windows GOARCH=amd64 go build -o app-desktop-go.exe ./cmd/desktop`
- Worker tests: `cd worker && npm test`
- Worker local dev/deploy instructions: `worker/README.md`
