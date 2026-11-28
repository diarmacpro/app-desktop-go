# Project Checkpoint

> Update this file at the end of each implementation session. It is the concise handoff state for another LLM/agent; `index.md` is the entry point.

## Product target

Go Windows desktop app serves its own simple UI from localhost and opens it in the system browser (no embedded WebView). The app stops its local server on exit. The UI calls a Cloudflare Worker over HTTPS/JSON; only the Worker calls Upstash Redis through its official REST API.

## Confirmed MVP

- One active text record per account; each account can only access its own record.
- Registration: super-admin shares a single-use invitation; user enters invite, username, and password, then logs in.
- User passwords are stored as one-way verifiers, never plaintext. Invite codes and session tokens are cryptographically random; only their hashes are stored in Redis.
- Invite lifetime is configurable in minutes and stored as a Redis TTL; the dynamic invite itself is not a Cloudflare Secret Store value.
- User login session lifetime: six hours. Super-admin revokes all active sessions for a selected account; account and text remain and the user may log in again.
- Super-admin credentials and Upstash credentials are Cloudflare Secrets Store bindings. No service secrets in the desktop.
- UI shows Worker and Redis health. Worker checks Redis and returns only safe status.
- Worker deployment is performed by the owner using Wrangler; initial desktop distribution is portable EXE replacement.

## Decisions still open

- Confirm with owner whether implemented username/password/text limits are acceptable for mass use: username ASCII 3–32 characters, case-insensitive; new passwords 1–6 ASCII letters/numbers (existing longer passwords remain valid for login); text max 10,000 characters, empty allowed.
- The UI stores the bearer token in the browser tab's `sessionStorage`; the desktop app does not persist it. The Worker expires it after six hours. Confirm this tab/browser-restart behavior before release.
- Worker CPU/runtime suitability for PBKDF2 (310,000 iterations) and the configured 1000 ms CPU limit; benchmark in the deployed Cloudflare plan before production.
- Cloudflare Store IDs and account configuration must be supplied by the owner; they are identifiers, not secret values. Secret values, Upstash tokens, admin passwords, and signing keys must never be committed.
- Wrangler is currently authenticated in this Codespace (`wrangler whoami` succeeded). Login from Codespaces uses `npx wrangler login --device`; do not share device codes or `wrangler whoami` output.

## Implementation state

- [x] Architecture and MVP documented in `README.md` and `PRODUCTION_PLAN.md`.
- [x] Agent handoff docs (`index.md`, this checkpoint) created and maintained.
- [x] `.env.example` reference template added; actual credentials remain in Cloudflare Secrets Store.
- [x] Go localhost app implemented and tested.
- [x] Worker implementation, fake-Redis tests, and Wrangler setup implemented.
- [x] Windows cross-build and Worker tests verified.
- [ ] Cloudflare deploy and Windows clean-machine smoke test: not performed; require owner credentials/access and Windows environment.

## Latest verified results

- `go test ./cmd/... ./internal/...` passed.
- `go vet ./cmd/... ./internal/...` passed.
- `GOOS=windows GOARCH=amd64 go build -o app-desktop-go.exe ./cmd/desktop` passed (cross-build only; not run on Windows).
- `cd worker && npm ci && npm test` passed; 4 Worker tests passed and npm reported 0 vulnerabilities.
- `node --check` passed for Worker entry points and local UI script.
- `cd worker && npx wrangler deploy --dry-run` bundled successfully. The configured Secret Store IDs remain placeholders; no deployment occurred.
- Codespaces device login approval is now confirmed by a successful silent `wrangler whoami` check. Deployment is still blocked: `worker/wrangler.jsonc` contains placeholder Secret Store IDs, and presence of the four required secrets has not been verified.
- Local server smoke test returned `/healthz` status `ok`, expected Worker URL from `/config.json`, and CSP/security headers from `/`.
- `git diff --check` passed.
- `go vet ./...` can traverse `worker/node_modules` after `npm ci`; use the scoped Go package paths above for local checks. CI keeps Go and Worker in separate jobs.

## Next actions

1. Owner creates/configures one Cloudflare Secret Store with `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `SUPER_ADMIN_USERNAME`, and `SUPER_ADMIN_PASSWORD`; keep all values in Cloudflare, never send them in chat.
2. Set the actual Secret Store ID in each binding in `worker/wrangler.jsonc`; then verify bindings and deploy the Worker.
3. Confirm the implemented session behavior and username/password/text limits with the owner before mass release.
4. Run `wrangler dev` with local-only test secrets, then perform Cloudflare staging smoke tests after the owner configures a real store.
5. Test portable EXE launch/exit on a Windows machine; cross-compilation is not a Windows runtime test.

## Handoff rules

- Start with `index.md`; inspect git status before editing.
- Continue from the first unchecked action, not from scratch.
- Keep Worker/backend modules small and update the contract in this checkpoint when it changes.
- Never infer that code is deployed because it builds. Production requires owner-controlled Cloudflare setup, Worker smoke tests, and Windows verification.
