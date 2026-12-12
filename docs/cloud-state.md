# Cloud state and MRS output

Production `site-blog-hub` uses one SQLite-backed `StateStore` Durable Object, named
`site-blog-hub-state-v1`. The original `SUB_KV` binding is the migration source and
pre-migration backup. After initialization, live reads and writes use `STATE_STORE`;
editing the old KV namespace does not edit live settings. Use the authenticated Desk
UI/API for live changes.

Initialization imports existing subscriptions, profile keys, settings and hosted files.
It excludes GeoSite cold snapshots and upgrades only a verified public MRS seed. File
values retain binary/stream behavior. Every durable value is chunked, and each mutation
uses a storage transaction. A restored backup is committed atomically and advances a
restore epoch, rejecting writes from requests begun before the restore. Backup exports
are also transactional. Restore clears derived inspection and cache state. Existing
credentials and profile encryption modes are preserved.

Pool refreshes preserve the latest subscription credential in the same transaction.
Credential-only changes do not rewrite old node bodies. Renewable work is guarded by
120-second leases; automatic inspection honors each pool's automatic refresh setting
and interval. A temporary upstream 403 has a 24-hour automatic cooldown; explicit
manual retry remains possible unless the pool is explicitly local-only.

Clash/ClashR outputs convert all GeoSite references, including logical operands, to
equivalent MRS rule providers. IP MRS retains `ipcidr` behavior. Custom advertisement
rules are not replaced by unrelated lists. Explicit rules precede broad `.cn` fallback.
Output rule types, targets and provider references are checked before serialization.
Custom rule policy targets are also checked before saving.

Public compiled snapshots use schema v4, a compiler version, content hash and seven-day
TTL. Old v3 snapshots are never read by the live application. The original KV's derived
cache records may be removed after the migration backup and verification; the actual
subscription records must be retained until a separate retention decision.

Rate bindings allow 60 expensive requests/minute/IP and 30 anonymous conversions/minute/IP.
Login limits count failures only: 5/minute/IP and a 15-minute lock after 20 consecutive
failures. Correct login resets the consecutive count, not the current minute's failures.
TV file/proxy failures have a separate 10/minute/IP budget and a 10-minute lock.
Native rate bindings are backed by transactional SQLite counters; successful playback
does not consume the failure budget. IPs in the persistent counters are hashed.
Requests have a 24,000-character URL budget and at most 32 input sources. Repeated
error summaries are throttled, and credentials/query strings are excluded from logs.

Deploy this source with its `wrangler.jsonc`, including the SQLite migration and bindings.
Do not roll back to a historical adapter that reads only legacy KV: it cannot see later
live changes. Use the transactional backup API and a compatible adapter for rollback.

Validation: Vitest regression suite, TypeScript checks, real workerd/SQLite transaction
integration, cloud profile/provider and hosted-file checks, and an actual OpenClash XYZ
update. The router requires no additional repair scripts or subscription changes.

The existing object namespace and identity are retained. A derived `record_index` and
`library_ids` index is built once in batches from existing manifests, without copying
or replacing node bodies, profile credentials, or settings. The library endpoint uses
SQL keyset pagination (`id > cursor ORDER BY id LIMIT limit + 1`), and the UI loads the
next page on demand. Backups and scheduled checks continue to iterate in batches.

TV authorization and HEAD use metadata only. Authorized GET then reads the body.
Provider cache keys use a normalized node-content hash, preserving node order; refresh
timestamps alone do not invalidate the cache. Older records acquire that derived hash
lazily with a compare-and-set operation, retaining concurrently rotated credentials.
Successful refreshes remove older failures in the same transaction. Readers also ignore
failures older than the latest successful result, including pre-upgrade records.

Management responses are same-origin; public subscription, AI-rule and TV read/proxy
responses retain wildcard CORS. HSTS is set on every response. Validated AI rule responses
use a one-day edge cache and advertise seven-day stale-while-revalidate to downstreams.
The emitted rules, pool order and roles, MRS policy and Gemini probe settings are unchanged.
Node 22 is used in CI and Docker. Lint, type checks and tests gate release publication.

Dashboard health is reconciled with the latest stored pool result on every read, with
one coherent metadata/source/failure snapshot per distinct pool. Existing list metadata
is reused; complete pool metadata avoids reading node bodies during inspection. The UI
also applies newer library results immediately without triggering another upstream fetch.
Provider cache misses bind the generated body to the version from that same body read;
cache schema v3 excludes any older entry written during a concurrent update.

Identical writes skip manifests, chunks and derived indexes. Body-only replacements keep
library IDs and unchanged metadata indexes, deleting only obsolete surplus chunks. Audit
append/deduplication/retention runs inside one DO transaction. Hosted TV proxy credentials
use a derived SHA-256 token index, bootstrapped once from existing metadata in batches;
rotation, expiration, deletion and restore remain transactional. Existing file bodies,
credentials, object identity, restore epoch and production bindings are retained.
