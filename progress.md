# ProofShift progress

**Updated 21 Dec 2026 · [Submission deadline](https://www.wemakedevs.org/hackathons/nightshift/rules) 23 Dec 2026, 11:59 PM IST**

**C1 — `local_pass_pending_sonar`.** The first ORD-001 candidate passed local verification after resuming from triage. The separate C1d automated regression now covers restart between repair and verification. Remote CI, the Cloud gate, a PR and the six-hour run remain unverified.

## Completed and checked locally

| Milestone | Result | Evidence |
| --- | --- | --- |
| A · Foundation | Node 24, TypeScript and Omega 1.9.0. Three deterministic agents, scheduling and checkpoints. Handoffs and worker cancellation tested separately. | `25f3dad` · [workflow](src/workflow.ts) · [Omega tests](test/omega.test.ts) |
| A1 · Recovery | 13/13 tests passed. Four consecutive forced stops in one local round produced one candidate, one receipt and one report. Changed input and candidate bytes were rejected. | `550b585` · [recovery logic](src/round.ts) · [hard-kill tests](test/durability.test.ts) |
| B · Sample API | Separate local repo `proofshift-orders` at `c23a867`. Clean offline install, build, type check and 5/5 baseline tests passed. | Sample files `fixtures/issues.json`, `src/orders.ts` and `test/orders.test.ts` |

### C1 local pilot · 21 Dec 2026

- The investigator admitted `ORD-001` for a local pagination-only repair and rejected `ORD-003` as `insufficient_evidence`. A separate Omega-supervised Tirion handshake returned `C1_READY`; it did not generate code.
- Instrumentation identified `CreateProcessW` error 2 with a derived SID. Creating a temporary zero-capability profile exposed error 203. Supplying the Windows profile environment allowed Node to start. Preserving module paths avoided an unauthorized `lstat` on the drive root. The [launcher](src/c1-container.ps1) deletes its temporary profile on exit.
- In the initial blocked trial, the allowed write worked. Outside read, outside write and protected write returned `ERR_ACCESS_DENIED`. The host reached the loopback listener before and after the trial. The child did not reach it but returned `ETIMEDOUT`, not an explicit permission denial. [Admission](src/c1-admission.ts) remained closed. No test or repair worker ran.
- The subsequent run retained the loopback control and added a second local test on the host's private IPv4 address. In the same temporary AppContainer as the Node probe, a Winsock client called [FirewallAPI](https://learn.microsoft.com/en-us/windows/win32/api/networkisolation/nf-networkisolation-networkisolationdiagnoseconnectfailureandgetinfo) after connect failed (10060). The API succeeded and returned [cause 2](https://learn.microsoft.com/en-us/windows/win32/api/networkisolation/ne-networkisolation-netiso_error_type), missing `internetClient`. Both host controls succeeded, neither confined connection arrived, and unauthorized file operations were denied. A timeout without positive attribution remains insufficient. The subscription-backed Tirion process ran separately with model tools denied; the AppContainer confined the probe and verification commands, not the provider connection.
- Omega supervised separate Tirion sessions for the handshake, test and repair. All exited 0. The platform validated and materialized the supplied test and offset expression in an isolated checkout.
- `ORD-001` test SHA-256: `e313d9b98d198683df3e19ebaee9f46adc66cb2e721738df239160e26aa1dc0b`. In independent checkouts the frozen assertion failed on `c23a8676590b9ffbfc8684ad3563ec82d514d0fd` (exit 1, `ERR_ASSERTION`, IDs 1003–1005) and passed on `29d32dc17e4cfe354d7bede894df1fa51feaa2ff` (exit 0, IDs 1004–1006). Existing 5/5 tests, type checking and build passed on both. Only `src/orders.ts` and `test/ord-001.test.ts` changed. The original sample remains clean at base.
- Private evidence: `.proofshift-c1/ORD-001-c23a8676590b9ffbfc8684ad3563ec82d514d0fd-appcontainer/` contains `evidence.json`, `proof-card.md`, `morning.md`, the checkpoint and `run-EXWM6A/sample/independent-head/`. Recovery true, one attempt, 123,956 ms, gate not run, cost unknown. No push or publication.
- A separate review reconstructed both Git trees, checked the frozen test against the committed bytes and reproduced the red/green result. All 48 page/offset comparisons passed on the candidate. A private backup named `ORD-001-29d32dc.bundle` preserves the detached commit alongside the evidence.
- The original pilot did not exercise a failed candidate retry or quarantine. Its evidence remains separate from C1d.

### C1d · automated recovery checks, not a live demonstration

- Reproduced the old failure in a disposable child: exit 1, `admitted`, no head or checks after a kill at the post-repair Omega checkpoint. [The pilot](src/c1.ts) now anchors the commit before the checkpoint. [Recovery](src/c1-state.ts) validates the manifest, exact frozen bytes, receipts, candidate ref, tree, parent and diff before reuse. A new verifier must repeat admission. An interrupted worker with an uncertain outcome is quarantined, not retried.
- [Seven recovery tests](test/c1-recovery.test.ts) passed without skips. The restart test preserved the logical run, incident, test and candidate across a real subprocess kill. It observed one candidate and one publication, no repeated worker calls, and matching red/green results with the prepared compiler. Other cases covered changed state, missing test bytes, ref replacement, admission denial, failed compatibility, two failed attempts and partial report publication. Worker, probe and launcher doubles are test-only; this was not another live repair or Windows isolation test.
- `npm run typecheck`, `npm run build`, `node --test test/c1-recovery.test.ts` (7/7) and `npm test` (25/25) passed locally. See [setup and recovery](README.md#c1d--local-pilot-and-recovery-windows-only). Cost stays unknown without authoritative usage data. The $0 policy relies on operator-verified subscription routing; provider-side billing is not independently enforced.

## Controlled incidents

| ID | Reproduced behavior or decision needed |
| --- | --- |
| ORD-001 | With limit 3, pages 1 and 2 both contain `ORD-1003`. Page 2 should start at `ORD-1004`. Preserve legacy offsets. |
| ORD-002 | The January 1 UTC summary includes January 2. Observed 6 orders and 13 units. Expected 3 and 6. |
| ORD-003 | Missing reproduction details. Require human review before any worker starts. |
| Dispatch | All four shipped orders route to review. Confirm whether SonarQube reports a finding before claiming one. |

The sample is a separate checkout. Ask the maintainer for access. From its root, reproduce ORD-001 with `node src/cli.ts '/orders?page=1&limit=3' '/orders?page=2&limit=3'`.

## Open work

Claim a task by adding your handle beside its ID. Check it off with a commit or PR and reproducible evidence.

Complete one end-to-end repair through C2, then prove D1 and start D2 before expanding the dashboard.

- [x] **C1a · Investigator** — Deduplicate reports, enforce repository and risk policy, persist the brief and hand it off through Omega. Demonstrate ORD-003 rejection.
- [x] **C1b · Repair** — Pin the sample SHA, isolate worktrees, delegate test and source edits separately to Tirion through Omega and freeze the failing test.
- [x] **C1c · Verifier** — Run the same assertion on both commits, check suite, types, build and diff, and export local JSON and Markdown evidence.
- [x] **C1d · Local recovery** — Automated recovery and rejection checks passed with two attempts maximum and portable worker discovery. Provider billing enforcement remains a limitation; no live recovery demonstration is claimed.
- [ ] **C2 · GitHub and SonarQube** — Confirm public repo eligibility and sample access. Connect distinct Cloud projects, verify [CI](.github/workflows/ci.yml) and the unchanged main gate. Ingest issues, CI failures and real findings. Show one finding resolved. Require passing checks for the latest draft PR SHA. Reject stale or missing results.
- [ ] **D1 · Recovery** — Kill and resume a live job separately. Prove no duplicate branch, commit, PR or notification.
- [ ] **D2 · Qualification** — Run seven hours unattended, at least six consecutive hours. Persist sanitized timestamped activity, retries and idle periods under `runs/`. No manual intervention.
- [ ] **E · Handover** — Build the live queue, timeline, repair detail, settings and shift overview. Export an evidence-linked morning report in HTML, JSON and Markdown.
- [ ] **Submission** — Finish architecture diagram, setup, AI disclosures, submission copy, sponsor feedback, under-three-minute demo and tagged X and LinkedIn posts. Include both post links.

## Contribute

Follow the [setup instructions](README.md#run-from-the-checkout-root). Run `npm test`, `npm run typecheck` and `npm run build`. Reproduce local recovery with `node --test test/durability.test.ts`.

Use Tirion as primary implementer. Keep controlled incidents unfixed on the sample base. Current scope is local fixtures and zero additional spend. Obtain authorization before live access. Never commit secrets or raw private state, weaken verification, auto-merge or deploy.
