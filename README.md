# ProofShift

**You sleep. Your bugs get fixed. Every fix comes with proof.**

ProofShift asks a coding worker to reproduce a bug before it can propose a repair. An independent verifier runs the frozen regression against both commits. The operator can review the evidence before authorizing a branch and a draft PR. A local pass stays pending until GitHub and SonarQube confirm that exact PR revision.

[Project progress](progress.md) · [Recovery capture](runs/recovery/timeout-79227b6d/observer.jsonl) · [Platform analysis](https://sonarcloud.io/project/overview?id=Lokeshrao69_Night-Shift)

[Open the console setup guide](docs/console.md) · [Original agent handover excerpt and post-run review](runs/2026-12-23/agent-handover.html)

## Night Shift requirements at a glance

| Requirement | Where to check it |
| --- | --- |
| Built with Tirion | Tirion was the primary implementer of the platform and console, mostly in bounded headless sessions with supervisor review. At runtime it also wrote the ORD-001 regression test and repair (see [Event and attribution](#event-and-attribution)). |
| Agents run on Omega | The investigator, repair engineer and verifier graph lives in [`src/workflow.ts`](src/workflow.ts). The overnight supervisor uses Omega's native schedule due-state and checkpoints ([docs/shift.md](docs/shift.md)). |
| SonarQube Cloud gate on main | [Platform analysis](https://sonarcloud.io/project/overview?id=Lokeshrao69_Night-Shift), using the unchanged event gate. On [PR #2](https://github.com/Lokeshrao69/Night-Shift/pull/2) the gate failed at 62.3% new-code coverage, plus rule S7773. Tirion added offline tests and fixed the rule, and the same gate passed at 91.2%. |
| Six or more unattended hours | [Sanitized seven-hour log](runs/shift-99e920a1-98fc-4e40-9ce7-9b9ac29445e4.jsonl): 84 Omega cycles, no gaps or restarts. Check it with `node --test test/verify-night.mjs`. |
| Pull-the-plug test | `node test/recovery-demo.mjs` kills the service after Omega checkpoints the repair. A new process resumes at verification without repeating the repair. See [Reproduce a process interruption](#reproduce-a-process-interruption). |
| Morning report | [morning.md](runs/2026-12-23/morning.md), with the original automatic excerpt kept apart from later review in [agent-handover.html](runs/2026-12-23/agent-handover.html). |
| Nothing merges on a local pass | A local pass stays `local_pass_pending_sonar` until GitHub Actions and SonarQube pass the exact draft revision. On 23 December, after the overnight run, the operator approved publication. Tirion's ORD-001 repair (`1d95889`) was opened as draft PR #2 in the private orders sample. The publisher marked it verified only after the baseline, tests and SonarCloud Code Analysis checks passed on that exact commit. It stays a draft; nothing was merged. |

## Overnight evidence · 23 December 2026

**84 cycles in seven hours. ORD-001 stayed pending.** The read-only shift reviewed the earlier controlled repair and polled seven discovery feeds. Four Sonar findings and four historical CI failures need review. Every cycle found the draft missing. All 252 failed attempts were for the candidate checks. The scheduler generated no new repairs or PRs.

[Morning report](runs/2026-12-23/morning.md) · [Downloadable HTML](runs/2026-12-23/morning.html) · [Summary and cycle times](runs/2026-12-23/morning.json) · [Sanitized log](runs/shift-99e920a1-98fc-4e40-9ce7-9b9ac29445e4.jsonl)

With Node 24, run `node --test test/verify-night.mjs` from this checkout. No installation or account is needed. The audit checks log integrity and continuity, including two negative tests on altered copies. Counts of distinct issues and main checks come from the operator's private receipts. The [separate recovery demo](test/recovery-demo.mjs) did not interrupt this run.

## What runs today

| Entry point | Scope | Evidence |
| --- | --- | --- |
| `npm start` | Controlled timeout fixture, deterministic providers, no credentials | One scheduling check, candidate, verification and review report |
| `node src/c1.ts start-approved` | Windows operator with a pinned orders sample and subscription-backed Tirion | Omega checkpoints, test bytes, repair commit, independent red/green checks and local Proof Card |
| `node src/c2.ts status c1d` | Read the independently pinned local proof | Revalidates exact inputs and receipts without calling a worker |
| `node src/c3.ts preview` | Operator with GitHub access and a reviewed publication plan | Checks branch and PR state before any separately authorized publication |
| `node src/shift.ts check` | Windows, approved repositories and stored GitHub CLI login | One read-only cycle, independent proof review and three report formats |
| `node src/shift.ts start` | Same operator setup, seven hours by default | [Omega scheduling, recovery and operator guide](docs/shift.md) |

The orders sample is a private, controlled test application. The local repair has passed independent tests. Both setup main gates passed. Publishing the repair and checking its PR are separate steps. The overnight supervisor checks GitHub issues, failed CI, both main revisions and public Sonar findings. It revalidates the earlier controlled repair and checks for its exact draft PR. New incidents remain in review. No automatic merge or deployment is supported.

## Architecture

```mermaid
flowchart LR
  Sample["Pinned sample and issue fixture"] --> I
  subgraph Omega["Omega workflow"]
    I["Investigator"] -->|Saved brief| R["Repair engineer"]
    R -->|Frozen test and candidate| V["Independent verifier"]
  end
  I -->|Insufficient evidence| Hold["Human review"]
  R -->|Limited task| T["Tirion CLI"]
  T -->|Test or expression| R
  V -->|Check failed| Q["Quarantine"]
  V -->|Local pass| P["Private proof and operator review"]
  P -->|Explicit grants| B["Create bot branch and draft PR"]
  B --> CI["GitHub Actions and SonarQube"]
  CI --> G{"Current SHA and checks match?"}
  G -->|Yes| E["Verified receipt"]
  G -->|No| Hold
  I -.-> C[(Omega checkpoints)]
  R -.-> C
  B -.-> J[(Publication intents)]
```

The worker receives a constrained task without repository access. The host validates its output and materializes only the approved test and pagination expression. The verifier uses fresh worktrees and Windows confinement probes. The GitHub reader also supports discovery of issues, CI failures and Cloud findings. Those inputs are review-only.

## Run the timeout fixture from the checkout root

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

## Reproduce a process interruption

After installing the locked dependencies, run the observer from the checkout root.

```sh
node test/recovery-demo.mjs
```

The observer starts the real timeout service in a new directory, waits for the Omega checkpoint after repair and sends `SIGKILL` to that child. It starts a second process only after the first has exited and the checkpoint and original events have been validated. Success requires the same run ID, unchanged candidate file and four unique operations. The final two events must indicate recovery. If the service finishes before the observer can interrupt it, the test fails and retains its capture.

Compare [the two events before restart](runs/recovery/timeout-79227b6d/events-before-restart.jsonl) with [the four final events](runs/recovery/timeout-79227b6d/capture-complete.json). The observer prints a private directory for each execution. Keep raw checkpoints private. This demonstration uses the deterministic timeout fixture. The separately tested publisher uses synthetic provider replies during interruption tests. Neither test establishes six unattended hours.

## A1 automated recovery tests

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

## C2 — operator proof, discovery and gate checks

The scheduler and workers do not run C2. From this trusted platform checkout:

```sh
npm run preflight
npm run c2 -- status
npm run c2 -- status c1d
npm run c2 -- plan
```

Preflight is offline and exits nonzero without a complete operator-approved `.proofshift-c2/approved.json`. It checks shape and separation, not ownership, permission or live availability. There is no default target. Keep the directory private and operator-controlled. The following non-secret template intentionally **does not validate**. Replace every placeholder and zero only after separately confirming both GitHub owner/names, immutable repository IDs, GitHub App IDs, workflow IDs and reviewed Git blob SHAs, exact job/check names and Cloud organization/project assignments. Do not derive authority from a remote, issue, session or successful preflight.

```json
{
  "github": "api.github.com", "sonar": "sonarcloud.io",
  "platform": {
    "name": "<platform-owner>/<platform>", "id": 0, "organization": "<approved-org>", "project": "<platform-key>",
    "actionsApp": 0, "sonarApp": 0, "workflow": "ci.yml", "workflowId": 0, "workflowBlob": "<reviewed-blob>",
    "job": "<platform-job>", "sonarCheck": "<platform-cloud-check>"
  },
  "target": {
    "name": "<target-owner>/<target>", "id": 0, "organization": "<approved-org>", "project": "<target-key>",
    "actionsApp": 0, "sonarApp": 0, "workflow": "ci.yml", "workflowId": 0, "workflowBlob": "<reviewed-blob>",
    "job": "<target-job>", "sonarCheck": "<target-cloud-check>"
  }
}
```

`status` reads the pinned pilot evidence and bundle HEAD `29d32dc17e4cfe354d7bede894df1fa51feaa2ff`, sole parent `c23a8676590b9ffbfc8684ad3563ec82d514d0fd`. It checks objects in a disposable clone without checkout or rerunning code. `plan` defaults to that pilot and records a deterministic, unauthorized draft intent in `.proofshift-c2/`. Use the `c1d` suffix for the fresh run. Only the separate C3 operator can request publication.

### C2b — separate ORD-001 baseline and proof

No new approval is supplied. Use a trusted standalone platform checkout with a real `.git` directory, one trusted writer, and the Windows C1d prerequisites above, including the private `.proofshift-c1/toolchain/node_modules`. Reserve `.git/proofshift-ord/` for the operator. Protect it by OS permissions; the code rejects links, but cannot authenticate a writer who can replace both the pins and state. Do not use a linked worktree, tracked configuration, environment overrides, agent output or a CLI SHA as approval. The legacy `start`/`recover` still use the old base and `.proofshift-c1/c1d`; they cannot supply fresh C2 evidence.

1. **Only after independent review of the exact-checkout infrastructure change**, put a self-contained Git bundle named `<runId>.bundle` with `main` at the new base in that operator directory. Use a new lowercase UUIDv4. Supply `active.json` there with exactly these keys (placeholders intentionally invalid):

   ```json
   {"trusted":"c23a8676590b9ffbfc8684ad3563ec82d514d0fd","base":"<40 lowercase hex>","ciBlob":"<approved 40-hex Git blob>","runId":"<uuid>"}
   ```

   The base must descend from the trusted sample, changing only `.github/workflows/ci.yml` to the reviewed, different `100644` blob. This checks the resulting trees, not workflow semantics. The manifest's exact UTF-8 bytes bind the run and Omega checkpoint. Do not edit or reformat it during a run.
2. **Future separately authorized live operation only:** `node src/c1.ts start-approved` uses real workers. It creates `run-<runId>/` exclusively beside the manifest. After interruption use `node src/c1.ts recover-approved` with the same inputs, never a second start. Keep the entire run directory, bundle and manifest. Recovery never replays generation. Missing or conflicting state requires review. Neither command is an offline test.
3. **Separate post-run review:** independently verify the candidate and private receipts. Only then supply `proof.json` beside `active.json`, with exactly `runId`, `base`, `binding` (SHA-256 of active.json), `head` and `tree` (full Git IDs), `test`, `evidence`, `run`, `checkpoint` (lowercase SHA-256 of frozen.txt, evidence.json, run.json and checkpoint.json respectively). No command auto-approves these pins. Do not copy the pilot or another run. `npm run c2 -- status c1d` rechecks those inputs, the private candidate ref and objects, incident, attempts, probe controls and positive Windows denial, and red/green receipts. It does not rerun code, attest billing or establish remote success. A local pass remains `local_pass_pending_sonar`.
4. `npm run c2 -- plan c1d` additionally requires the C2 target approval to match `ci.yml` and the new blob. Later authenticated reads use `npm run c2 -- read-state c1d` and `npm run c2 -- verify <PR_NUMBER> c1d` with the new full base/head and `proofshift/ord-001-<first 12 head hex>`. Without the suffix these commands retain the historic pilot. No fallback occurs on an invalid fresh proof.

Offline checks: `npm run typecheck`, `npm run build`, `node --test --test-concurrency=1 test/c1.test.ts test/c2.test.ts test/c2b.test.ts`, then `npm test`. `test/c2b.test.ts` uses only temporary history, test-only trust-root substitution, synthetic worker/probe/check results and real Git and Omega restart. Private pilot and C1d recovery tests remain separate and skip when the private candidate bundle is absent.

### C2c — automated recovery, not a live demonstration

The portable tests kill a child after repair and after each independent `checks_recorded` rename. Restart validates the candidate, journal and recorded admissions, obtains fresh confinement receipts and runs only missing checks. Keep the exclusive `check-*.json` receipts with the run. Missing or conflicting receipts are not reconstructed from a claimed pass. The original live pilot resumed from triage; a live mid-verification restart remains pending.

C2's `draftStep` is a decision function, not a transport. C3 supplies its durable journal and separate operator command.

### C3 — reviewed ORD-001 draft only

Published once on 23 December 2026 with the operator's explicit grant, after the overnight run. The draft at `1d95889` was verified by fresh passing GitHub Actions and SonarCloud checks on that exact revision and remains unmerged. Do not publish it again.

For a later authorized operator only, use Node 24 from the trusted Windows checkout above. Require the exact reviewed C2b pins, private sample, approved.json and existing unauthorized `plan c1d` receipt. Protect all operator files with OS permissions; keep the checkout, PATH, executables and credential stores trusted and stable. Use the standard `C:\Program Files\Git\cmd\git.exe` with authenticated Git Credential Manager and `C:\Program Files\GitHub CLI\gh.exe` signed in to github.com. No token arguments. Even preview and watch make authenticated GETs.

```text
node src/c3.ts preview
node src/c3.ts publish <create_bot_branch_grant>
node src/c3.ts publish <open_draft_grant>
node src/c3.ts publish <create_bot_branch_grant> <open_draft_grant>
node src/c3.ts watch
```

Review preview's full receipt, immutable target ID, base, branch, head, evidence and configuration against the approved inputs. Substitute the **64 lowercase hex `grant`** from the corresponding `operations` entry only when explicitly authorized for that operation. These are scope confirmations, not secrets or signatures. The two-grant form is an alternative to separate invocations. The first operation creates only an absent ref; the second opens only a same-repository draft to main. No regular PR fallback, ready transition, merge or notifications.

Preserve `.git/proofshift-ord/c3-<repoId>-<head prefix>/` across restarts, even on failure. Never edit, delete or reset intents. Re-run preview or watch to reconcile; supply grants again only for authorized publication. Missing state after bounded polling, incompatible drafts, conflicting PRs or interrupted journal creation require manual investigation, not another send. A reconciled PR remains pending. Watch takes one fresh gate snapshot; repeat after pending checks finish. Only exact success writes a separate `c3-verified-<uuid>.json` beside the journal. A past receipt is not current status. Main and PR state cannot be locked atomically across providers; keep the repositories stable during publication.

Focused offline checks: `node --test --test-concurrency=1 test/c2.test.ts test/c2b.test.ts test/c3.test.ts`, `npm run typecheck`, `npm run build`. The C3 crash scenario runs inside C2b's disposable synthetic child.

### Later authenticated reads only — not part of offline setup

After independent operator authorization, inject a least-privilege read token as `C2_GITHUB_READ` into the isolated operator process only; `discover` also needs `C2_CLOUD_READ`. Never pass tokens as arguments, put them in shared dotenv files, or launch the service, models, tests or workers in that environment. Substitute the actual PR number and platform main SHA:

```sh
npm run c2 -- discover
npm run c2 -- read-state
npm run c2 -- verify <PR_NUMBER>
npm run c2 -- main <PLATFORM_MAIN_40_HEX_SHA>
```

Discovery snapshots GitHub open issues, failed runs and open unresolved Cloud issues into a review-only queue, excluding PRs and free text. A missing Cloud permalink stays null. `read-state` checks branch and all PR states for conflicts; it cannot create or resume writes. Unsuffixed `verify` requires the immutable pilot and an open same-repository draft from `proofshift/ord-001-29d32dc17e4c` to main. `main` independently checks the platform push gate. Both take one bounded snapshot and re-read the revision. Missing, ambiguous, older than 24 hours, skipped or unrecognized evidence blocks acceptance. Retry manually after pending checks finish. Only successful snapshots produce gate receipts; do not treat a previous receipt as current status.

**CI contract** — The [platform workflow](.github/workflows/ci.yml) and the separate orders workflow select `github.event.pull_request.head.sha` for PRs and `github.sha` for pushes. The `tests` job checks its checkout, runs the repository checks and produces coverage. A separate job (`verify` on the platform, `baseline` on orders) checks out the same revision and requires the tested SHA and job result to match. It runs the Cloud scan only for trusted events. The named steps for C2 are `Assert checkout <sha>`, `Repository tests` and `Cloud gate <organization>/<project> <sha>`.

Configure [GitHub Actions analysis](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/ci-based-analysis/github-actions-for-sonarcloud) separately for each repository. Use distinct Cloud project keys and project-specific credentials. Both workflows currently target `https://sonarcloud.io`. Confirm the Cloud region and the [event gate](https://www.wemakedevs.org/hackathons/nightshift/rules) before enabling scans. Review and pin the actual workflow blob on both head and merge ref. The verifier also requires an approved Cloud app check linked to the exact project and PR or main context. Live payloads and check links still require confirmation. After the sample workflow lands, use a **new baseline and fresh repair evidence**. Never transfer the old pilot receipts to another SHA.

## Event and attribution

Follow the [Night Shift rules](https://www.wemakedevs.org/hackathons/nightshift/rules). Use no employer material. During the event, record a genuine unattended run of at least six hours, demonstrate interruption and recovery, verify the unchanged main quality gate, make a demo of at most three minutes, and complete the feedback form. Never publish private state without review.

Tirion by Sonar was the primary implementer using ChatGPT sign-in. It also authored the orders regression and repair during execution. Future AGI Omega runs the agent graph, supervises the CLI worker and persists checkpoints. OpenAI Codex (Astra) handled architecture, environment checks, operator launchers, independent review, transport and recovery tests, documentation and handover preparation. Anthropic Claude Code was used on 23 December for supervision, review of Tirion's output, test execution, CI and Sonar triage, and documentation. The timeout fixture uses deterministic TypeScript providers.

License: MIT (see LICENSE).
