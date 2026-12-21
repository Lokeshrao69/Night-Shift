# ProofShift

[Project progress and open contributor tasks](progress.md)

A local, zero-spend overnight timeout repair service. Three Omega agents confirm an incident, propose an updated timeout, and verify that the proposal covers the observed delay without exceeding 5 seconds. Their model providers are deterministic TypeScript functions, **not live LLMs**. This is a fixture-only implementation, not an authorization to repair external code. It never applies a proposal, creates a PR, merges or deploys.

## Run from the checkout root

Tested with Node 24.19.0 and npm 12.0.2. No credentials are required.

```sh
node check-lock.mjs
npm ci --ignore-scripts
npm run typecheck
npm run build
npm test
npm run coverage
npm start
```

`npm start` makes one scheduling check. For continuous operation set `PROOFSHIFT_WATCH=1` in your environment, or copy `.env.example` to `.env`, set the value to `1`, then run `node --env-file=.env dist/src/main.js`. Run **one instance** in a trusted checkout. Stop with Ctrl+C. It polls every minute and becomes due 15 minutes after the previous successful round. The same fixture will be checked again; rounds do not represent distinct production incidents. A failure stops the process for review.

Only `fixtures/timeout.json` is admitted. Use positive integer milliseconds with `timeoutMs < observedMs <= 4000`. The proposal adds 25% headroom, rounded up. Inspect `.proofshift/report.json` for the latest review request and `.proofshift/events.jsonl` for the timeline. Keep that directory private. The 15-minute interval is measured from the pinned scheduling time of the last completed round, not the timestamp of its last event.

## C1d · local pilot and recovery (Windows only)

The separate `src/c1.ts` entry point uses real Omega-supervised Tirion sessions. The commands below are for an authorized **new** local pilot, not instructions to repeat the completed ORD-001 incident. Never point a pilot at another checkout's private state. Run one trusted writer from this checkout root, with Node 24, Git with a local commit identity, Windows PowerShell, AppContainer support and a private IPv4 interface for the existing admission checks. No remote or cloud integration is required. Do not install packages into a candidate.

1. In the ignored `.proofshift-c1/` directory supply `orders.bundle` with branch `main` at `c23a8676590b9ffbfc8684ad3563ec82d514d0fd` and `toolchain/node_modules/` with the prepared, trusted sample compiler and types from the pinned lockfile. Keep the original pilot receipts and candidate bundle separate. No old run is migrated or overwritten.
2. Use the Windows per-user `Programs/tirion/tirion.exe` installation under Local AppData, or set `PROOFSHIFT_TIRION_EXE` in the trusted operator environment to a local absolute `tirion.exe` path. Verify the `chatgpt` profile is subscription-backed before starting. Additional spending budget: **$0**. No API-key or paid-provider fallback is authorized. Fixed provider, request, token and time limits are not a billing control: the service cannot independently attest the subscription or enforce provider-side charges. If billing is uncertain, do not start. Unknown cost is `null`.
3. For a newly authorized run only, `node src/c1.ts start` creates `.proofshift-c1/c1d/` exclusively. After a stop use **`node src/c1.ts recover`**, never `start`. Recovery cannot call a worker. Preserve the whole directory, including `sample/.git`, `refs/proofshift/candidate`, `run.json`, Omega checkpoint, frozen test and attempt receipts. Missing or conflicting state requires review, not a reset. Corrupt or unsafe paths can yield a quarantine reason on stdout only. An uncertain worker/commit side effect is never automatically replayed.
4. Private results are `evidence.json`, `proof-card.md` and `morning.md` inside `c1d/`. The verifier rechecks candidate bytes, parent and scope and obtains new confinement evidence before running fresh checkouts. It does not rely on the stored admission bit. A completed decision can fill missing reports without re-running verification or rewriting matching receipts. Two repair attempts total, including the first. No publishing or merge. As with A1, checksums are consistency checks, not authentication against coordinated state replacement, and there is no multi-writer or power-loss guarantee.

### Automated crash regression

`node --test test/c1-recovery.test.ts` needs the above local inputs and the preserved `ORD-001-29d32dc.bundle` under `.proofshift-c1/ORD-001-c23a8676590b9ffbfc8684ad3563ec82d514d0fd-appcontainer/`, with HEAD at `29d32dc17e4cfe354d7bede894df1fa51feaa2ff`. Tests skip when that private fixture is unavailable; a skip is not recovery proof. Only disposable directories are written. Child-only doubles replace model, admission and launcher boundaries. The positive restart test uses actual Omega checkpoints, Git commits, subprocess termination, pinned code, Node assertions and the prepared compiler. Failure injection is automated test evidence, not a live worker, AppContainer, billing or unattended-shift demonstration.

## A1 recovery and local crash demo

```sh
node --test test/durability.test.ts
```

Run from the checkout root with Node 24.19 and installed dependencies. Each test copies the fixture to a disposable directory inside the checkout. A child-only filesystem wrapper counts completed replacements and sends itself `SIGKILL` immediately after candidate, verification or report publication, or after checkpoint removal. A fresh process restarts without a fault. The tests check the write trace, IDs, ordered events, a not-due poll and a later generation. A separate case alters verified bytes. There are no service kill flags or timing sleeps. This is a local regression demo, **not a qualification run**.

1. Before Omega starts, `run.json` pins the admitted input, its SHA-256 incident ID, scheduling time, generation, a random logical run ID independent of Omega attempt IDs, and hashes of prior output slots. The same incident can have a new run when due.
2. Unfinished work uses native Omega superstep snapshots in `checkpoint.json`. A retry accepts only the planned bytes for an operation or the exact predecessor pinned at round start. A committed candidate is not rewritten. A successful workflow permits `verification.json` to record the digest of that exact candidate. This is a local policy check, **not external verification**.
3. After a receipt, recovery skips Omega and rechecks the candidate and receipt before publishing `report.json` for `review_required` only. An existing matching report needs at most event reconciliation and checkpoint cleanup. The report embeds its candidate; during the next round the standalone slots may already belong to a newer generation.
4. Each completed operation has one sequenced event with stable IDs, a wall-clock timestamp and `recovered` indicating whether recovery recorded it. A not-due poll adds no event. Writes flush a temporary file and rename it in the same directory; the small fixture journal is atomically rewritten, not a scalable log.

Use one trusted writer. Stop and inspect mismatches rather than deleting individual files. Older pre-A1 state is not migrated: with the service stopped, preserve the entire old private directory separately before starting fresh. Checksums detect inconsistent bytes, not malicious coordinated edits or rollback. No concurrent-writer, disk-loss, directory-fsync or power-loss guarantees. No external side effects are covered.

## Verification and limits

- The [Omega cookbook](https://github.com/future-agi/omega/blob/main/examples/cookbook/README.md) uses monorepo imports. Use the published `@future-agi/omega-core` root for the runner, registry, native schedule due-state, handoff and supervisor; SDK and memory roots are smoke-tested. All three are pinned at 1.9.0. The lock check rejects forbidden scopes before CI installs packages.
- Recipes 39/41: `node --test test/recovery.test.ts` exits a child with code 42 inside repair and resumes in a new process. The test checks that triage ran once. This is a process-exit test, not a power-loss guarantee. Timing uses the native due-state function, not the CLI queue or a distributed lease.
- Recipes 45/52: `test/omega.test.ts` tests allowlisted routing and completion/cancellation of fixed Node child commands without inheriting the full environment. LocalSandbox is not a security boundary for arbitrary commands. These probes are separate from the fixed production graph.
- Recipes 53/54 inform admission and fail-closed checks; there is no external worker pool, release promotion or deployment. The tests are not a six-hour run or an event quality-gate result.

## GitHub Actions and SonarQube Cloud

Pushes to main and PRs run lock verification, clean installation, type checking, compilation and tests with Node's LCOV reporter. For a trusted build, import the repository into the event's SonarQube Cloud organization during the event, confirm the project creation date and unchanged event gate, and select CI-based analysis rather than duplicate automatic analysis. Set repository variables `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY` to the assigned identifiers. Store `SONAR_TOKEN` only as an Actions secret. Set `SONAR_CLOUD_APPROVED=true` as a repository variable only after approving transmission of analysis and coverage to Cloud. Trusted builds fail until approved and then wait for the remote gate. Fork and Dependabot PRs run local checks without the token or scan. Verify the actual main result in Cloud; a local test pass is not that result.

## Event and attribution

Follow the [Night Shift rules](https://www.wemakedevs.org/hackathons/nightshift/rules). Use no employer material. During the event, record a genuine unattended run of at least six hours, demonstrate interruption and recovery, verify the unchanged main quality gate, make a demo of at most three minutes, and complete the feedback form. Never publish private state without review.

Tirion by Sonar was the primary implementer using ChatGPT sign-in. OpenAI Codex (Astra) supported planning, environment review, independent testing and contributor documentation. The local fixture service uses deterministic TypeScript providers.

License: MIT (see LICENSE).
