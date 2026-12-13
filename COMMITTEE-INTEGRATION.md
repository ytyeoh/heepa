# Committee visitor page and update procedure

The main navigation now opens `/committee/current/`. Historical `/committee/28/` retains its front matter and photos unchanged. No current term or officeholders are invented: until a public snapshot is supplied, the current page shows an update notice linking to term 28.

## Admin to visitor flow

1. On the backend, migrate and configure persistent public storage, HTTPS APP_URL and `storage:link`; grant `platform.committee` to authorized administrators.
2. Edit an existing member and upload a JPEG/PNG photo (2 MiB maximum). In Committee, select the member, one of the nine titles from the historical sources, a term (for example 29), and display order; save. The backend feed exposes only bilingual display name, position title and photo URL.
3. In this Hugo worktree run `python3 scripts/update_committee.py --backend https://YOUR-BACKEND --term 29 --build`. Replace the placeholder with the approved backend origin. The command fetches `/api/committee/29`, validates and projects public fields into `data/committee_current.json`, then builds Hugo. HTTPS, timeouts, size limits and nonempty membership are enforced. HTTP/validation errors preserve the previous snapshot; build failure restores it. No credentials are needed or accepted in the origin URL. Review the snapshot diff and generated `/committee/current/index.html` before committing.
4. A separately approved deployment publishes the reviewed snapshot. Admin saves alone do not rebuild or publish the static website. Repeat step 3 after membership/name/photo changes. There is intentionally no timer, webhook or automatic deployment.

Visitors see the selected member name, position and photo; missing photos use the association logo. Member email, telephone, IC, birthday, address and payment data are never stored in the Hugo snapshot. Rendered text uses Hugo escaping. Photos are public remote HTTPS images and must remain accessible. Replaced backend image files are retained so older snapshots do not immediately break.

## Deployment boundaries

Base: local main at a0ee2e8, identical to local origin/main and origin/live. Existing `.github/workflows/hugo.yml` deploys GitHub Pages on main pushes/manual dispatch; `live.yml` FTP-deploys on live pushes/manual dispatch. Neither workflow was changed or invoked. Do not push to either deployment branch merely to refresh data. Existing checkouts and production were not modified.

Before a later authorized deploy, install Node dependencies and run the update/build command in a review branch, commit the public snapshot, and promote through the existing deployment channel. Both workflows pin Hugo 0.145.0; local verification uses installed Hugo 0.157.0. CI must also verify the pinned version. Do not place credentials in the snapshot or commit real private fixture data.

## Local checks

`python3 scripts/test_committee.py` validates public-field projection and rejects malformed/empty/unsafe feeds. Full Hugo builds verify the no-snapshot state and a temporary synthetic member/photo snapshot; synthetic snapshot must be removed before commit. No live backend URL was supplied and the public website returned 403 previously, so live endpoint/image reachability remains unverified. The npm cache lacked yaml 2.3.4; local build uses a copy of the existing checkout's installed node_modules, never Git objects. Reproducible npm ci remains a CI prerequisite.

Verified full local Hugo build: exit 0, 19 pages, 95 static files, 5,112 processed images (~13 minutes cold). Synthetic member name/photo, empty-state fallback and historical term-28 output assertions passed. Three updater tests pass, including rollback after build failure. Existing Browserslist data is outdated; no dependency upgrades were made. No real snapshot is committed.

## Live admin-to-site mode (review fix)

Set `[params] committeeApi = "https://APPROVED-BACKEND/api/committee/29"` once, or `HUGO_PARAMS_COMMITTEEAPI` in CI, and perform a separately authorized release. Use the camelCase name: Hugo nests env vars on `_`, so the earlier `committee_api` could not be overridden and the previous "live build" check did not exercise live mode. A non-HTTPS value fails the build.

The current page then fetches public display data on load and every 60 seconds, so admin name, photo, assignment and approval changes appear without a rebuild. Polling is skipped while the tab is hidden. Cards render into the existing grid (`display: contents`) with the same markup as static cards, using textContent only. Missing, non-HTTPS or failed photos fall back to the logo. Unchanged feeds do not re-render. An empty feed shows "暂无已发布的理事名单". A failure before the first load shows an error; later transient failures keep the last valid list. Withdrawals disappear on the next successful poll. Historical pages stay static. JavaScript and API availability are required. No endpoint is guessed and no production configuration is changed here. With the setting empty, the original reviewed snapshot workflow remains, and snapshot images now fall back to the logo if a photo URL goes stale, for example after a photo is replaced.

Photo lifecycle: the backend stores photos on a private disk and serves them through `/api/committee-photo/{id}?v=<version>`. The route checks eligibility and version and sets `Cache-Control: public, max-age=300`. Replacement changes the URL; withdrawal takes effect within about 5 minutes. Earlier statements that replaced photos are retained are superseded. Run the backend's legacy-photo privatization command during an authorized rollout. Previously cached or downloaded public files cannot be recalled by this code.

Tests: `node scripts/test_committee_live.cjs` (fake DOM: escaping, photo fallback, empty, failure, propagation, no-op refresh, transient error, withdrawal, hidden tab) and `cd scripts && python3 test_committee.py` (4 tests, including versioned photo URLs). Real browser/CDN behaviour and live endpoint reachability still need staging verification.
