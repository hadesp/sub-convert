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

Rate bindings allow 60 expensive requests/minute/IP and 10 login attempts/minute/IP.
Requests have a 24,000-character URL budget and at most 32 input sources. Repeated
error summaries are throttled, and credentials/query strings are excluded from logs.

Deploy this source with its `wrangler.jsonc`, including the SQLite migration and bindings.
Do not roll back to a historical adapter that reads only legacy KV: it cannot see later
live changes. Use the transactional backup API and a compatible adapter for rollback.

Validation: Vitest regression suite, TypeScript checks, real workerd/SQLite transaction
integration, cloud profile/provider and hosted-file checks, and an actual OpenClash XYZ
update. The router requires no additional repair scripts or subscription changes.
