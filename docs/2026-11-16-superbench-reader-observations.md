# SuperBench reader observations

**Status: PROPOSED. Not accepted, enabled or deployed.** It stays proposed until
SuperBench's web front end (the relay below) is live. This is a separate
plain-data reader contract, not an amendment of accepted v1 operation bytes,
grouped v2 operation bytes, cancellation, receipt recovery or the event catalogue.
No terminal/write grant is defined here.

SuperBench's Go service serves no route for these observations, and no other product reads them;
SuperBench's web codec is its own UI, not a crossing. So they are not part of
`superbench.local-api` in `contracts/registry.json` (phase 4, ruling 5). The schemas and fixtures
stay here, and the reader returns to the registry when the service implements it.

Canonical addresses:

- `schemas/superbench/observation-request.v1.json`
- `schemas/superbench/observation-response.v1.json`
- `fixtures/superbench-api/observations.json` (structural/semantic/lexical cases)
- `fixtures/superbench-api/observation-producer-scenarios.json` (unexecuted runtime obligations)
- `schemas/superbench/web-session-request.v1.json`, `web-session-response.v1.json`,
  `web-config-response.v1.json` and `fixtures/superbench-api/web-sessions.json` (web sign-in)
- `schemas/superbench/web-stream-request.v1.json`, `web-stream-response.v1.json` and
  `fixtures/superbench-api/web-stream.json` (the live terminal's long-poll, with its refusal form)

The test adapter validates shared data. It is not an authorizer, snapshot store,
filesystem reader, checkpoint-history producer or live consumer.

## Authority and transport prerequisites

Observations travel as `POST /v2/web/observe` on `benchd`'s existing Unix socket,
kernel peer authenticated. The body is the request schema, unchanged and closed;
the web session travels in the header `Superbench-Web-Session`. Only the one
configured relay uid (the web front end, `bench-web`) may call `/v2/web/*`; any
other peer is refused 403 before the body is read. With the web front end off, no
`/v2/web/` route answers (404). The relay is not a principal and holds no grants:
`benchd` decides every call for the principal bound to the session, rechecking that
principal's current watch grants (mode `read`) on every call, including after
asynchronous work, so a grant removed while a page is open ends the view on the
next call. Neither UID claims nor a snapshot identifier/cursor authorize a read. A
bench outside the viewer's grants and a bench that does not exist return the same
`not_found` reply, byte for byte, through the same code path. Do not read/migrate
an engine database directly from a consumer.

The separate `/v1/observations` reader service this document proposed earlier is
**withdrawn**; no producer implemented it.

### Web sessions

The relay signs a viewer in with `POST /v2/web/sessions`. The header
`Superbench-Web-Source` is required: the viewer's IP literal as the relay saw it
(IPv4 dotted or IPv6 without brackets, at most 45 characters), recorded as the
session's source. The body is `superbench.web-session.v1` and names exactly one
way:

- `oidc {issuer, id_token, nonce}`: the name of a configured issuer, the ID token
  the authorization code flow (with PKCE) returned, at most 16 KiB, and the nonce
  the relay sent. `benchd` verifies the token for the issuer's web client ID (the
  CLI's audience is not accepted for the web) and the nonce, with the same replay
  set as the SSH door, and maps the claims to a principal exactly as for SSH.
- `key_login {code}`: a one-time code from the listed-key web login, 32 random
  bytes in base64url (43 characters), single use, valid 60 seconds.

The reply (`web_session`) carries the opaque `session` handle, the `principal`,
`expires_at` and `grants_until`. Sessions end after 30 minutes idle or 8 hours in
all; grants from an issuer last at most 15 minutes from the token's verification,
and the relay signs in again quietly to renew them. A renewal is a sign-in POST
that also carries a valid `Superbench-Web-Session` header: when the new identity
maps to the same principal, the session keeps its handle and gets a new
`grants_until`, with no new count against the per-principal cap; for a different
principal it is refused (`forbidden`) and the session is unchanged. Listed-key sessions are
rechecked against the key list on every call. At most 64 sessions are open on a
host and 8 per principal. `benchd` holds them in memory, so a restart ends them.
`DELETE /v2/web/sessions` (handle in the header) ends one (`web_session_end`).
`POST /v2/web/config` returns the issuers a viewer may use, with public values
only: `name`, `issuer`, `authorization_endpoint`, `token_endpoint`, `client_id`.
`remote_status` lists open web sessions as `web_sessions` (principal, method,
source, started_at; never a handle) and the feature `web` while it is on.

A token refused is `invalid_token` (401, message `token not accepted`); full caps
are `unavailable` (503). Never borrow another product's token or treat loopback as
user authentication. Reader deployment must preserve accepted lifecycle ownership
and keep write authority separate.

## Envelope and limits

Requests use `version: "superbench.observation.v1"` and one of `inventory`,
`now`, `host`, `timeline`, `checkpoints`, `tree`, `file`, `diff`, `log`. All are reads: there is no growth
request ID, lease token, claimed UID/org/role, arbitrary root, revision expression,
command, administrative stop or attachment operation. Closed schemas reject
unknown fields. Decode at most 64 KiB, strict UTF-8/Unicode scalars, no duplicate
keys, nulls, trailing JSON, noninteger/negative/exponent numeric spellings or
integers above 2^53-1. Responses are bounded to 1 MiB before transmission; a
producer refuses unavailable rather than truncating JSON or page entries.

A success has `version`, exact `operation`, `ok: true`, `snapshot`, `observed_at`,
`expires_at`, `result`. Times are valid UTC RFC3339 (millisecond precision at most).
TTL is at most five minutes. `snapshot` is an opaque lowercase SHA-256 observation
identity, **not** a bearer capability or proof of quiescence. The producer binds
it privately to current authorization identity/policy, host/state lineage,
selected immutable bench IDs, core rows, and a content-view manifest with member
physical identities and authorized file/log bytes/metadata. Keep canonical
encoding/version private until a producer publishes its algorithm; clients never
recompute the ID or choose roots from it. A digest of mutable source state is not
an atomic writer fence; report detected changes, not a fictitious stopped writer.

Snapshot storage has an independently bounded capacity/TTL; refusal at capacity
must not expire a lease or delete core checkpoints/history/receipts. A cursor is
opaque, at most 256 ASCII characters and bound server-side to this snapshot,
operation, scope and page position. First inventory has neither cursor nor
snapshot; a continuation has both. A first `timeline` page is the same: fresh,
without snapshot or cursor; its continuation names both. `now` and `host` may name
a snapshot or start a fresh observation without one. Other reads identify the snapshot. All pages
must refer to the same authorized observed set and declare `complete`; paginated
results have `next_cursor` exactly when incomplete. At most 100 rows/entries per
page, and a smaller response may be required by the byte limit. No silent
scalar/aggregate filtering. Cursor expiry is not permission to continue against
a different snapshot or silently restart a timeline.

Failures have `ok: false` and only `error {code,message}` plus optional parsed
operation. They carry no content, snapshot/grant or raw request. Generic messages
never include paths, URLs, credentials or private backing errors. HTTP mapping:
invalid_request 400, forbidden 403, not_found 404, stale_snapshot 409,
content_unavailable 409, snapshot_expired 410, unavailable 503. Malformed input
has no trusted operation. Authorization precedes resource existence reporting:
out of scope and missing are the same `not_found`.

## Inventory and checkpoint history

Inventory items are ordered by key, uniquely identify `key` plus immutable
`bench_id`, and disclose only `kind`, `phase`, `availability`, logical ordered
`member_names`, `pending_checkpoint`, `history`, optional `checkpoint` and
`transfer_state`, plus a server-owned logical `host {id,label}`, `storage`, and
optional current `holder`. Host IDs/labels are configured display/routing
identities, not raw machine IDs, DNS names or filesystem roots. `storage` has
`used`, `quota` and `allocated` byte observations, each `{status: available, bytes}`
or `{status: unavailable}`; unavailable must never be substituted with zero.
Each available observation is a safe nonnegative integer. These are observed
measurements, not reserved free space or capacity promises. `holder` has logical
`name`, `source` (local/run/agent/unknown), untrusted `display`, optional `run` and
`agent` identifiers. Held availability requires a holder; unleased has none.
An item may carry `held_since` (`{status: known, at}` or `{status: unknown}`: the
time of the current lease's `leased` event, unknown when the lease predates
recorded history), `known` only while held, and `needs_person`, the reasons the
bench needs a person (`archive_refused`, `held_for_reconciliation`,
`setup_failed`, `over_quota`, each with an optional `since`). A producer that does
not yet judge them sends `needs_person: []`.
A run/agent source requires its corresponding logical identifier; use local or
unknown when that association is not available. The display is not proof that the principal exists or a process is alive, nor
does it grant authority. No repository URLs, physical/local/log paths, holder token,
private continuation, argv, environment, allocation internals or raw manifest.
A `reclaiming` or `reclaimed` workspace is released and never acquirable, so its
availability is blocked. A ready phase with relinquishing/transferred state is blocked, as are incomplete
initialization/pending/archived records. `unleased` is an observation rather than
permission to write, and a held lease says nothing about process liveness.

A scalar checkpoint has a logical evidence `id` and confirmed `commit`. A grouped
checkpoint has `id`, `generation`, `seal`, `manifest_sha256`, logical
`checkpoint_repository`, and complete ordered `members {name,branch,object_format,commit}`
(maximum 32). Names are unique; commit and coordinator seal widths match object
format. All values come from producer-confirmed evidence, never current unpushed
HEADs. Pending work is a distinct flag; it cannot be substituted as confirmed.

`checkpoints` binds key plus bench ID and returns newest retained confirmed events
first. `coverage` is `retained`, `latest_only` or `unavailable`. A producer storing
only the latest checkpoint emits at most one item, complete, with `latest_only`.
An unavailable history emits no items. A retained page is not a claim of complete
lifetime history: retention can leave earlier events unavailable. Each record's
`time_source` is `recorded` with a genuine `confirmed_at`, or `unavailable` with no
invented timestamp. Observation time is never checkpoint creation time. Do not
construct service-confirmed history from Git reflogs, remote enumeration or UI
sample events. Duplicate evidence IDs within a snapshot are invalid.

`timeline` binds key plus bench ID and returns the bench's recorded history
merged with its saved runs and setup receipts, newest first (history `id`s
descending). It supersedes `checkpoints` for a producer that records bench
history; such a producer reports `retained` coverage. Each item has a `source`:

- `history`: `id`, `at`, `kind` (one of `history_started`, `created`, `recovered`,
  `setup_completed`, `ready`, `archived`, `reclaimed`, `reaped`, `phase_changed`,
  `leased`, `lease_renewed`, `stop_requested`, `released`, `checkpoint_recorded`,
  `checkpoint_confirmed`, `archive_refused`), the bench `generation`, optional
  `lease_generation`, `holder` (untrusted display) and `detail` (closed: `reason`,
  required for `archive_refused`; `from` and `to`, both required for
  `phase_changed`; `commit` for `recovered`; `members {name, commit}` for the
  checkpoint kinds, or `commit` for a scalar confirmation). No lease ID is shown.
  A refusal's `reason` is a code, never text: `unmerged`, `checkpoint_unconfirmed`,
  `workspace_unreadable`, `mirror_unavailable` or `other`. The producer maps its
  refusal errors to these codes and anything unmapped to `other`; raw error text
  (paths, Git output, URLs) never leaves the host. Identical consecutive refusals fold into one
  `archive_refused` row with `count` and `last_at` (never before `at`); no other
  kind folds. The first event of a bench upgraded from before history is
  `history_started`: nothing older is reconstructed.
- `run`: `run_id`, `at`, optional `finished_at`, and `outcome`, with `exit_code`
  exactly when the outcome is `known`.
- `setup`: a setup receipt: `at`, `outcome` and `exit_code` as for a run, optional
  `run_id`.

`coverage` is `retained` or `unavailable` (no items); `dropped` counts history rows
beyond the producer's cap. Paging is as above. People watching a bench are not
timeline items in this version; they arrive with the live work (the terminal
mirror and `bench attach`).

`now` binds key plus bench ID and returns the bench's present state: `phase`,
`availability`, `holder` (exactly when held), `held_since`, `last_write` (time of
the latest input on a writer session; `unknown` until measured, and after a
restart), the latest confirmed `checkpoint` with `checkpoint_confirmed_at`,
`pending_checkpoint`, `terminal_live` (false until a terminal mirror exists) and
`needs_person`.

`host` returns the host's `host {id, label}`, `disk {used, available, total}` byte
observations and the counts `benches` and `benches_held` (never more held than
benches). Only a principal with a host-wide watch grant may read it; anyone else
gets the same `not_found` as an unknown bench.

## Files, diffs and captured logs

Content requests bind snapshot/key/bench ID plus registered logical member (a
workspace requires it; scalar reads omit it). Paths are exact Unicode scalar
member-relative names, at most 1024 UTF-8 bytes. Root listing alone uses empty
path. Reject absolute/drive/backslash/control/NUL, empty/dot/parent components and
case-insensitive `.git` control components. Do not URL-decode a path or expand
pathspecs/revisions. Do not disclose symlink targets; tree can show a symlink as
unreadable, never follow it. A requested path with a symlink in any component is
`content_unavailable`. Directory entry names are single components.

A tree entry whose name matches the host's secret patterns (by default `.env`,
`.env.*`, `*.pem`, `*.key`, `id_*`, matched against every path component) carries
`hidden: true`, `readable: false` and no `size`; `file` and `diff` never return its
bytes: asking for one is `content_unavailable`. A git-ignored directory is one
entry with `kind: directory`, `ignored: true` and no `size`, and is never walked.

A producer must verify registered physical root/common mirror identities and use
bounded non-following descriptor-relative reads, rejecting replaced parents,
symlinks/special files or stale/reused roots. Bind source identity/size and bytes
before and after reading. A changed backing file returns stale_snapshot without
partial success. Do not mutate Git/index/config/cache, refresh status metadata,
run hooks/external diff helpers, acquire leases, migrate, or create/delete source
files during reads. Generic schema validation does not prove these filesystem
properties. File content (including ignored/untracked content) is default-denied
unless explicitly authorized by content policy; this is not a secret-free claim.
On the web transport that policy is the viewer's watch grant plus the hidden
patterns above.

`file` returns requested offset, total snapshot bytes, `data_base64`, SHA-256 of
the exact decoded chunk, and whether the range reached EOF. `diff` takes an
optional `compare`: `worktree_base` (working tree against the base branch),
`checkpoint_base` (the checkpoint against the base branch) or `worktree_checkpoint`
(working tree against the checkpoint, the meaning when `compare` is absent).
`base_checkpoint`, an explicit checkpoint evidence ID from this snapshot, is
required except for `worktree_base`, which refuses it. The producer resolves exact
member commits internally, never arbitrary refs. The result echoes `compare`.

Without `path`, `diff` is the changes list: a paged `files` list (at most 100 per
page, the snapshot and cursor rules above) of closed entries `{repository, path,
status}` (`added`, `modified`, `deleted` or `renamed`) with optional `binary`,
`too_large`, `additions` and `deletions`, and no bytes. A path matching the secret
patterns is listed with `hidden: true` and no counts. When the 2 000-file limit
cuts the list, its first page says `truncated: true`.

With `path`, `diff` returns that one file's bytes and echoes `path`; a file cut at
2 MiB says `truncated: true` on its last page. A hidden path is
`content_unavailable`. It returns
bounded literal diff bytes with chunk digest/cursor and no executable commands.
Each chunk is at most 64 KiB decoded; canonical base64 and hash must match. Do not
truncate hidden bytes without an explicit next page/range. Binary data can be
represented but must never be executed or treated as HTML.

`log` selects an actual retained run ID, not a path. It distinguishes `sealed`,
`interrupted`, `unsealed`, `collected`, `absent` capture with `known`/`unknown`
outcome, observed bytes, range and `capture_complete`. Unsealed/interrupted or
absent capture has unknown outcome and never complete capture. EOF of the
observed range (`complete`) is separate from completeness of the original capture.
Absent/collected records carry no bytes/hash; do not synthesize an empty file,
known exit or successful history. A sealed capture may still be truncated; its
`capture_complete` is false. Reads confer no collection, reconciliation, release
or writer-stopped authority. Active logs are point-in-time reads subject to the
same race refusal, not terminal attachment or a streaming protocol.

Render all names/diffs/logs/task output as untrusted text; never execute scripts,
HTML, terminal control sequences or auto-navigate child-supplied links. Content
can legitimately contain secrets/URLs; the product's content policy, not a
claimed universal string sanitizer, controls whether it is readable.

## Producer and consumer gates

The obligation corpus covers current authorization/revocation, complete mixed
inventory, latest-only/pruned history, reused IDs, descriptor/symlink races,
private content, actual byte bounds, log ambiguity/collection, expiry and
attachment separation. These are explicitly **unexecuted** here. A later producer
must implement and prove them with real files and actual authenticated transports.
The observation is an allowlisted projection, never a forwarding of private
engine or operation records. A schema cannot create confirmed history that the
producer has not retained.

The disabled SuperBench viewmodel will consume a pinned copy of this exact corpus
and reject incompatible fixtures. Its render/layout proof remains separate from
wire conformance and authenticated live integration. Files/diff/log implementations,
terminal read/write contract, network auth, remaining suite consumers and actual
integration verification remain separate implementation obligations. Inventory
alone does not implement the full reader or attachment boundary.
