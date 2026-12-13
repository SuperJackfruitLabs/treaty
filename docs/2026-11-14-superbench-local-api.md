# SuperBench local API v1

Status: the host-local ownership and wire boundary was accepted in charter
#37/#38 and treaty #29. This contract is not evidence that suite adapters are
deployed. The proposed [checkpoint-generation extension](2026-11-15-superbench-checkpoint-generations.md)
adds multi-repository evidence beside v1; it does not replace these operations.

The canonical request is `schemas/superbench/operation.v1.json`; shared positive,
negative and lexical-decoder vectors are `fixtures/superbench-api/operations.json`.
They are plain data, not CloudEvents and not additions to the event catalogue.
Go consumers pin copies with source revision/hashes and run the same vectors;
Node's schema test covers structural vectors, while duplicate-key and
trailing-document rejection belongs to the decoder.

## Transport and authority

POST `/v1/operations` over a host-local Unix socket, JSON, at most 64 KiB. The
server authenticates the Unix peer uid from the kernel. Operator uids can mutate;
reader uids may use status/host_status only. Header/body uid, role or admin claims
confer no authority. Unknown request fields, duplicate object keys, trailing JSON,
unknown versions, null optional values and operation-inappropriate fields fail.
Readers ignore new response fields. Response `version` is `superbench.v1`.

`create`, `recover`, `lease`, `run` and `setup` require a caller-chosen request_id.
Reusing it with another body is a conflict. A completed receipt may be replayed
only to the same Unix peer uid. A pending/interrupted receipt is never dispatched
again automatically: inspect bench state, then stop/reconcile explicitly. A
client disconnect does not cancel task-owned execution. Service shutdown does.

Checkpoint, release and stop are reconciliation operations and do not require a
new request receipt to be writable. They still require the held lease token.
A repeated release may report forbidden/conflict after the lease was already cleared;
clients reconcile with status rather than clearing a new holder's lease.
`stop_admin` is a distinct operator action, not a client-provided privilege flag.
It fences first and retains the lease; the operator can inspect/checkpoint/release.

Lease tokens are opaque holder capabilities, not Accounts tokens, agent sessions
or work-run identities. Run IDs can name holders without authorizing the caller.
Local operator access permits arbitrary trusted commands with the service user's
authority. It is not tenant isolation. Remote HTTP, Accounts audiences/grants,
relay events, viewer/file APIs and suite adapters are separate contracts; this
local socket must not be exposed by an unauthenticated TCP proxy.

## Responses and failure

A response has version, optional operation, ok, optional result and optional
error `{code,message}`. Success requires result. Operation failures can retain
result/lease information so an authenticated operator can reconcile a failed run.
Status never returns a holder token. Error messages must not echo the submitted
token or raw request. Wire errors distinguish invalid_request, forbidden,
not_found, conflict, in_progress, operation_in_doubt, unavailable and
operation_failed. HTTP uses 400/403/404/409/503/422 respectively; oversized bodies
are 413 and unsupported media types 415. Malformed requests have no operation.

A receipt-save failure after core effects is operation_in_doubt with any available
retained result. No timeout or transport error proves a writer stopped or permits
reassignment. Errors do not erase the core's lease/checkpoint evidence.

## Creation and initial setup

`create` and `recover` accept optional `initialize: true`. The new CLI requests
it by default. Omitted `initialize` preserves legacy cold registration for old
clients; `false`, null, an unrelated operation or a setup-bypass flag is rejected.
Older producers reject the new field before effects. A client that requires a
warm bench must send it and must not fall back to a cold request after rejection.
This is producer-first rollout, not a new authorization or identity claim.

With `initialize: true`, the registered
checkout is reserved in the same authoritative transaction that publishes it,
before any setup can start or another holder can acquire it. Repositories with
setup instructions or a supported frozen dependency lockfile are prepared before
success. A repository without setup can become ready without running a command.
No caller-provided setup-bypass or holder claim is accepted in these requests.

Success means the initial setup, if present, stopped/fenced, produced durable
output evidence and reached its confirmed checkpoint/release. On setup or
checkpoint failure, a preserved registered checkout can return a held lease in
`result.bench.lease`, including its token to the authenticated operator that
submitted the operation. A reserved initialization that never launched a command
can also retain ownership. Status still redacts tokens. An error response or an
existing path is never permission to start an agent; reconcile using the
returned capability and current status. Even successful creation returns ready
for acquisition, not permission to write without a separate lease/run. Retrying creation with a new ID does
not rerun initialization on an already registered key.

A single request receipt covers registration, setup and completion. An interrupted
receipt is never automatically redispatched, including when only registration
completed. Cached results remain historical; replay never recreates ownership.
The local administrative cold-create path is not a socket operation. Legacy cold requests remain compatible. Clients must honor `ok`/error before
using paths and must request initialization to rely on warm completion.

Canonical `fixtures/superbench-api/creation.json` gives ready and retained-failure
outcomes without embedding setup implementation. Node checks the request shapes
and case consistency; the producer executes the lifecycle assertions with actual
Git and process fencing. These cases do not claim suite-consumer deployment.

## Execution limits

A manual `lease` returns mode `cooperative`; it coordinates trusted writers but
cannot prove that a process launched outside SuperBench stopped. `run`, `setup` and initial preparation for `create`/`recover` use mode
`supervised` execution on Linux with an atomic cgroup fence. A returned
cooperative lease can follow fenced preparation; its external writer is still
cooperative.
Suite adapters must not treat a cooperative lease as proof of fenced execution.
V1 grants neither terminal attachment nor managed external-writer registration;
those require separate contracts.

The response budget is 1 MiB. Status over that budget fails with unavailable;
clients can query a specific key. Growth receipts reserve 64 KiB per pending
operation, at most 10,000 receipts and 64 MiB of encoded receipts. Exhaustion
refuses new growth; reconciliation remains available. Automatic receipt deletion
is not part of this version. Cached lease replies can contain a historic token;
replaying them never restores the lease, and status is the current authority.

## Remote credentials (proposed)

`POST /v2/remote/credentials` on the same socket asks for a writer certificate for
a public key, on the lease its token owns. It is proposed: SuperBench produces it on
its remote-access branch, and no consumer is deployed against it. The request is
`schemas/superbench/remote-credential-request.v1.json`: exactly `version`
(`superbench.remote.v1`), `operation` (`writer_certificate`), `key`, a 32-hex
`lease_token` and a `public_key`; any other field is refused. The reply is
`schemas/superbench/remote-credential-response.v1.json`: `ok` with a `result`
(certificate, user, address, host key and fingerprint, lease id, generation, an RFC
3339 UTC `valid_before` and the absolute `working_directory` every session starts
in), or `ok: false` with an `error` code of `invalid_request`, `forbidden`,
`not_found`, `conflict` or `unavailable`. The reply schema is closed, as every other
SuperBench reply schema is. `fixtures/superbench-api/remote-credentials.json` holds
the valid and invalid cases. The lease token is never echoed in a reply.

## Watch grants and watcher certificates (proposed)

A watcher is look-only: it runs commands in its workspace's bench (`git log`, `ls`, `cat`) and its
writes fail at the kernel. It needs no lease. SuperBench enforces this itself; these two routes are
the only way a coordinator or an operator asks for one. Both are proposed: SuperBench produces them
on its remote-access branch, and no consumer is pinned to them.

`POST /v2/remote/grants` adds, removes and lists grants. The request is
`schemas/superbench/remote-grant-request.v1.json`: one closed object per operation, and any other
field is refused. `grant_add` names a `principal` and exactly one of `scope` (`bench:<id>` or
`label:<key>=<value>`) and `key` (a workspace key, which SuperBench resolves to `bench:<id>`), and an
optional `expires_at`. `grant_remove` names a 32-hex `grant_id`. `grant_list` takes an optional
`principal` and `key`. A grant is read-only; there is no `mode` field, and `mode: "write"` is refused.
The reply is `schemas/superbench/remote-grant-response.v1.json`: a grant (`grant_id`, `principal`,
`scope`, `mode`, `created_by`, `created_at`, `expires_at`, `removed_at`) for `grant_add` and
`grant_remove`, or `{grants}` for `grant_list` (active grants only, newest first, at most 200).

`POST /v2/remote/watch` asks for a read-only watcher certificate for a `public_key` (ssh-ed25519 or
ecdsa-sha2-nistp256) on the workspace `key`, under a grant that covers `principal`. The request is
`schemas/superbench/remote-watch-request.v1.json`. The reply is
`schemas/superbench/remote-watch-response.v1.json`, and its ten result fields are all required:
`certificate` (valid 15 minutes; ask again to renew), `user`, `address`, `host_key`,
`host_key_fingerprint`, `grant_id`, `principal`, `valid_before`, `working_directory` and
`grant_expires_at`. It names the grant, never a lease.

Every time is RFC 3339 UTC to whole seconds, like `2026-11-29T20:00:00Z`, with no fraction and no
offset. An empty time is `""`: `grant_expires_at` is `""` for a grant that never expires, and
`removed_at` is `""` until a grant is removed.

Refusals use the same envelope as the credential route, with these codes:

| Status | Code                  | Meaning                                                                                                                                   |
| ------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `invalid_request`     | a malformed request, or a public key SuperBench refuses                                                                                   |
| 403    | `forbidden`           | the peer is not an operator or coordinator, no grant covers the principal, or the grant is outside a coordinator's ceiling or not its own |
| 404    | `watchers_off`        | remote watchers are off on this host                                                                                                      |
| 404    | `workspace_not_found` | no such workspace                                                                                                                         |
| 404    | `not_found`           | no such grant                                                                                                                             |
| 409    | `conflict`            | the workspace is not watchable                                                                                                            |
| 503    | `unavailable`         | the state, or the certificate record, is unavailable; no certificate is returned                                                          |

An unknown workspace and a switch that is off are different codes, so a missing workspace is never
hidden by a host that does not offer watchers.

On the grants route the operation is in the body, so a refusal that comes before the body is parsed
carries `"operation": ""`. The method, media-type and size checks come first and come before
`watchers_off`: `405` (`POST required`), `415` (`application/json required`) and `413`
(`request body too large`) are `invalid_request`. Then `watchers_off` and `forbidden` carry the
operation if the body names a known one, and `""` if it does not. On the watch route the caller is
checked first, so a `405`, `415` or `413` there carries `watcher_certificate`.

`fixtures/superbench-api/remote-watch.json` holds the valid and invalid cases for the five schemas
of this section and the next. The grant schemas are strict about shape and leave the rest to
SuperBench: whether a scope names a bench that exists, whether a time is a real instant, and which
public keys are accepted.

## Workspace labels and status features (proposed)

A `create` or `recover` request may carry `labels` (`schemas/superbench/operation.v2.json`): 1 to 8
pairs, set once and never changed, and not part of the creation identity. A key is a lowercase letter
then up to 31 of `a-z`, `0-9`, `_`, `.` or `-`; a value is 1 to 128 of letters, digits, `_`, `.`, `:`
or `-`, starting with a letter or digit. An empty or `null` `labels` is refused. A label grants
nothing by itself; a `label:` grant scope matches workspaces by them.

`remote_status` answers `schemas/superbench/remote-status-response.v1.json`. Its result requires
`features`, the list of what the host supports, sorted: `labels`, `keys` while the operator key list
is on, `oidc` while remote OIDC is on, `public` while the public listener serves, and `watchers` while remote watchers are on. The list is open: each entry matches `^[a-z][a-z0-9_]{0,31}$`, a client ignores an entry it
does not know, and a later milestone adds one without a new version. When the request names a
`key`, the result also carries `workspace`: its `key`, `bench_id`, `labels` (`{}` for none) and
`labels_by`, the uid that set them. The result allows other properties.

## Key list: the credential door and policy reload (proposed)

An operator can list people's SSH keys in benchd's remote policy file. Each listed key names a
principal and its grants (`read` or `write`, each on a `bench:` or `label:` scope). A listed key gets
its own certificates over SSH, with no socket access and no lease token. Both surfaces are
proposed: SuperBench produces them on its remote-access branch, and no consumer is pinned to them.

**The door.** A listed key connects to the fleet listener as user `credential` and sends one exec
command, `schemas/superbench/remote-door-command.v1.json`: exactly `read <workspace key>` or
`write <workspace key>`, one ASCII space, nothing before or after and no newline. SuperBench
certifies only the key the connection authenticated with, so the command carries no public key.
Stdout is one envelope, `schemas/superbench/remote-door-response.v1.json`, with operation
`key_credential`; the exit status is 0 with a certificate and 1 with a refusal, and says nothing the
envelope does not. Its eleven result fields are all required: `certificate`, `user`, `address`,
`host_key`, `host_key_fingerprint`, `mode`, `principal`, `grant_id`, `valid_before`,
`working_directory` and `grant_expires_at`. A `read` certificate is a 15-minute watcher certificate;
a `write` certificate lasts 30 minutes and needs the workspace's lease held for the key's principal.
The reply names the grant and principal, never a lease, its token or a public key. Times are RFC
3339 UTC to whole seconds. A `read` credential issued under an operator socket grant carries that
grant's expiry in `grant_expires_at`; a credential under a key-list grant, which never expires, and
every `write` credential carry `""`.

| Code                  | Meaning                                                                    |
| --------------------- | -------------------------------------------------------------------------- |
| `invalid_request`     | the command is not `read KEY` or `write KEY`                               |
| `forbidden`           | the key is not listed, or no grant covers the workspace for it             |
| `workspace_not_found` | no such workspace                                                          |
| `conflict`            | the workspace is not watchable (read) or not grantable (write)             |
| `not_holder`          | write: the workspace's lease is not held for the key's principal           |
| `watchers_off`        | read while remote watchers are off                                         |
| `unavailable`         | the state, or the certificate record, is unavailable; no certificate given |

**The policy route.** `POST /v2/remote/policy` on the socket is for operators only: a uid the policy
names as a coordinator is refused. The request, `schemas/superbench/remote-policy-request.v1.json`,
is exactly `version` and `operation`, `policy_show` or `policy_reload`. A reload re-reads the whole
file; if the file is refused, the running policy is kept. The reply,
`schemas/superbench/remote-policy-response.v1.json`, is the policy in force: `keys_enabled`,
`watchers_enabled`, the `coordinators` (`name`, `uid`, `ceiling`, `max_grant_hours`) and the `keys`.
A key is shown by `name`, `principal` and its SHA256 `fingerprint`, never its public key line. Each
of its `grants` carries the `grant_id` its certificates name. A key-list grant keeps its ID while
its entry is unchanged and gets a new one when the entry's name, key, principal, mode or scope
changes.

| Status | Code              | Meaning                                                          |
| ------ | ----------------- | ---------------------------------------------------------------- |
| 400    | `invalid_request` | a malformed request; also 405, 413 and 415, with operation `""`  |
| 400    | `invalid_policy`  | the reloaded file was refused: `remote policy refused: <reason>` |
| 403    | `forbidden`       | the peer is not an operator, or is a coordinator                 |
| 404    | `policy_off`      | remote watchers, remote keys and remote OIDC are all off         |
| 503    | `unavailable`     | the state is unavailable, or the reload could not be applied     |

`fixtures/superbench-api/remote-keys.json` holds the valid and invalid cases for these four schemas.

## OIDC: the token door and issuer summaries (proposed)

When remote OIDC is on and at least one token issuer is configured, any SSH key, listed or not, may
use the credential door with an identity token instead of a key-list entry. The command,
`schemas/superbench/remote-door-command.v1.json`, is `oidc read <workspace key>` or
`oidc write <workspace key>`. The token is the exec's stdin, at most 8192 bytes read to EOF, and is
never in the command. The certificate is for the key that authenticated. Stdout is the same envelope
and eleven-field result as the key-list door, with operation `oidc_credential`. Its grants come from
the issuer's rules and last as long as the certificate. Codes: those of the key-list door, and
`oidc_off` (remote OIDC is off or no issuer is configured) and `invalid_token` (message always
`token not accepted`). A token whose principal has no grant of the asked mode, from the issuer's
rules or an operator grant, is answered `forbidden` (`no grant covers this workspace for this
principal`) before any workspace lookup. A principal with 32 live tokens is answered `unavailable`
(`asking too often; try again later`).

The policy reply gains `oidc_enabled` and `issuers`. Each issuer shows `name`, `issuer`, `audience`,
`jwks` (the `https://` URI, or `inline (N keys)`), `max_token_seconds`, its `rules` (`id`, `match`,
`grants` of `mode` and `scope`) and `status` (`last_fetched`, `keys`, `last_error`), never key
material. `fixtures/superbench-api/remote-oidc.json` holds the cases.

While the public listener serves, the status result and every certificate result (writer, watcher,
`key_credential`, `oidc_credential`) may carry `public_address`, that listener's `ip:port` with the
pattern of `address`. It is optional and absent otherwise; a client that ignores it still dials
`address`. `fixtures/superbench-api/remote-public.json` holds the cases.
