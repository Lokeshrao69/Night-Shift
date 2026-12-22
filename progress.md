# ProofShift progress

**Updated 22 Dec 2026 · [Submission deadline](https://www.wemakedevs.org/hackathons/nightshift/rules) 23 Dec 2026, 11:59 PM IST**

**C1 — `local_pass_pending_sonar`.** The first ORD-001 candidate passed local verification after resuming from triage. The separate C1d automated regression now covers restart between repair and verification. Remote CI, the Cloud gate, a PR and the six-hour run remain unverified.

## Night-Shift setup PR #1 · local gate repair, live scan pending

Operator snapshot at `2026-12-22T06:04:51.3237069Z`, head `83202cd26c1f2d387398dfb79a159479b396d2ea`, Actions run `50985567588`, check `157405707707`, report SHA-256 `de68a3011b2c7c036b08763f79294e37d85140cf033f68a26b95d96cb69749f7`: exact checkout and repository tests passed; SonarCloud Code Analysis failed. `new_reliability_rating` was 4 and `new_security_rating` was 3 (maximum 1 each).

- `typescript:S2871` at `src/c1-policy.ts:27,36` and `src/c2-read.ts:14`: replaced sorted string comparisons with exact own-key checks. The manifest binding still hashes the original bytes.
- `tssecurity:S7044` and `tssecurity:S8476` at `src/c2-read.ts:42`: bound each reader to the selected approved repository and project. Provider-specific HTTPS templates validate routes, IDs, refs and queries before authorization. Synthetic tests cover both providers, query encoding, rejected requests with zero sends, redirects disabled, retries, timeout handling and redaction.

Offline checks in order:

1. `node --test --test-name-pattern="reject unapproved resources|approval requires exact" test/c2.test.ts` — exit 1 before production edits. `reject unapproved resources before transport` missed the expected rejection for `/repos/example/platform`; `approval requires exact own keys regardless of order` missed the expected exception for combined keys with inherited approvals. Same command after repair: exit 0, 2 passed, 0 failed or skipped.
2. `node --test --test-name-pattern="approved provider|timeouts retry|explicit independent|draft and main|fresh plan|interrupted planning|discovery deduplicates|fresh run restarts|traversal and extra" test/c2.test.ts test/c2b.test.ts` — exit 0, 9 passed, 0 failed or skipped.
3. `npm run typecheck && npm run build && npm test` — each exited 0. Full suite: 44 tests, 43 passed (including private immutable pilot), 0 failed, 1 skipped (host denied junction creation).

This is platform setup work, not an ORD-001 repair on the orders target. The changes await human review. Only a new live SonarCloud scan of the repaired revision can establish a passing gate.

## Earlier GitHub Actions configuration on 22 Dec

The operator's GitHub CLI output confirmed the repository IDs, the presence of the `SONAR_TOKEN` repository secret and all three Actions variables for each repository. Both use `SONAR_ORGANIZATION=lokeshrao69` and `SONAR_CLOUD_APPROVED=true`. The project keys are listed below. The setup check read secret metadata only. It did not test token permissions, run a scanner or establish a passing gate.

| Repository | GitHub ID | Automatic analysis |
| --- | --- | --- |
| `Lokeshrao69/Night-Shift` | `1505533009` | Confirm it is off before running CI |
| `Lokeshrao69/proofshift-orders` | `1505994421` | Off in the operator's screenshot |

**Next** — Review the two setup branches and use draft PRs to trigger real CI. Record job IDs, head SHAs and the corresponding Sonar checks. These setup PRs do not repair ORD-001. After human review and merge, check both main revisions and establish a fresh sample baseline before running Tirion again.

## First Cloud analyses on 22 Dec

The operator's [SonarQube organization](https://sonarcloud.io/organizations/lokeshrao69/projects) screenshot shows both projects analyzed at 11:08 on 22 Dec 2026. The organization key is `lokeshrao69`. These observations do not identify the analyzed commits, rule IDs or scanner method. Coverage was unavailable on both cards. Neither result qualifies as a pass.

| Cloud project key | Visibility | Security findings | Quality gate |
| --- | --- | --- | --- |
| [Lokeshrao69_Night-Shift](https://sonarcloud.io/project/overview?id=Lokeshrao69_Night-Shift) | Public | 5 (D) | Not computed |
| [Lokeshrao69_proofshift-orders](https://sonarcloud.io/project/overview?id=Lokeshrao69_proofshift-orders) | Private | 1 (C) | Not computed |

Inspect the six findings in Cloud and record rule IDs and affected files before proposing repairs. Preserve the gate and require an actual passing result for the exact revision.

## Local CI review on 22 Dec

These local Git blob IDs identify the reviewed workflow files only. No GitHub Actions run or corresponding Cloud gate has been verified.

| Repository | Gate job | Local workflow blob |
| --- | --- | --- |
| `Lokeshrao69/Night-Shift` | `verify` | `1b9c2b1fbd036f4f252b854158724811bcf1ecb4` |
| `Lokeshrao69/proofshift-orders` | `baseline` | `b1257da6b48b60f2e2692c931135316817b46291` |

Both files passed YAML parsing with duplicate-key rejection, Bash syntax checks, checks against C2's step names and 12 local shell cases each. Cases covered checkout mismatch, failed or skipped tests, stale test SHA, missing Cloud settings and repository scanner configuration. GitHub expression evaluation, artifact exchange and actual Cloud checks still require live runs.

**After setup** — Review and publish the platform and sample changes through authorized branches. The sample change must contain only `.github/workflows/ci.yml`. Verify the main gate, then pin the updated sample base and generate a new repair. Preserve the original pilot. The live recovery demo and qualifying run remain outstanding.

## C2c independently checked on 22 Dec

**The duplicate baseline receipt defect is fixed in local tests.** Type checking, build and `npm test` passed with 40 tests, zero failures and zero skips. Both verifier interruption tests preserved the candidate, one worker sequence, one commit, one local report and a proof that validated after recovery. The Windows junction check passed on this host.

- A separate source copy with no private pilot data installed seven packages using `npm ci --offline --ignore-scripts --no-audit --no-fund`. All three focused checks passed, covering recovery after baseline verification, tampered evidence and the missing-authority case that previously failed during Windows cleanup.
- An additional disposable test killed the verifier after it saved the baseline receipt but **before** the atomic rename of `run.json`. The restart recovered that receipt and passed the same proof assertions. This used synthetic worker and probe responses with real Git history and a real process termination.
- Draft branch and PR reconciliation passed against simulated provider responses. The draft intent journal is still in memory. Durable storage, live writes and live SonarQube checks remain outstanding.

## C2c — Tirion's offline checkpoint repair

Before production edits, both permanent kill tests reached a local pass but failed fresh proof (exit 1); a modified result hash with a recomputed run checksum also went green. The original C2b audit below records the baseline failure. Recovery now checks exclusive per-step receipts against the ordered manifest and admissions, revalidates the candidate, repeats confinement and fills only missing work. Final decisions use the proof validator without changing its exact length rule.

`node --test test/c2b.test.ts`: 7 passed, 0 failed, 1 skipped (host denied junction creation, EPERM). Both real rename/kill points now prove the same head with fresh synthetic pins, one worker sequence, one commit, one publication and no gate. The changed hash quarantines. The missing-authority cleanup EPERM did not reproduce here; the original source-copy cause remains unknown. Cleanup validates fixture identity, avoids traversing junctions, clears Windows read-only flags only on single-link fixture files and reports remaining file modes on failure. No separate clean install was performed.

The synthetic head case also exercises separate draft-operation grants, stable intents and reconciliation after ambiguous results. No live transport or persistent publisher is connected. The original live pilot resumed from triage, not mid-verification. A live recovery demonstration, remote gate and publication remain pending.

## C2b review · 22 Dec 2026 (historical, before C2c)

**Original recovery defect, fixed in C2c.** A process killed after the independent baseline check could resume with the same commit but produce evidence that C2 rejected.

| Independent check | Result |
| --- | --- |
| Existing suite, local fixtures available | Type checking and build passed. `npm test` passed 37/37 including the Windows junction test. No skips. |
| Disposable source copy, no private data | Offline `npm ci --ignore-scripts` installed 7 packages. The C1, C1 recovery, C2 and C2b tests passed 15, skipped 8 private cases and failed 1 during cleanup. The portable repair restart and quarantine cases passed. |
| Extra interruption experiment | In a disposable copy of [the synthetic test](test/c2b.test.ts), kill the child after the atomic `run.json` rename for `independent_base:checks_recorded`. Resume and pin the resulting evidence with the existing test helper. The three worker calls ran once each. Local recovery reported `local_pass_pending_sonar`, then the proof command exited 1. |
| Operator checks | `npm run c2 -- status` validated the original pilot. Fresh `status c1d` and `preflight` correctly blocked without approved evidence and configuration. No live gate, publication or qualification run. |

**Original failure** — [Verification](src/c1.ts) repeated a completed baseline check on restart. The resulting stages were `preflight → repair → independent_base → independent_base → independent_head`. [Proof validation](src/c2-proof.ts) requires one baseline and one head check. C2c added permanent kill tests and retained that requirement.

**Test reliability** — Windows returned `EPERM` in the cleanup hook of [the missing-authority test](test/c2b.test.ts#L12) on the clean copy and three focused reruns. Neither a short root path nor five cleanup retries with a 200 ms retry delay resolved it. These experiments used disposable copies. Check cleanup independently of the policy assertions.

## C2b — Tirion's original offline handoff, no new live repair

- `npm run c2 -- status` returned `local_pass_pending_sonar` for `c23a8676590b9ffbfc8684ad3563ec82d514d0fd` → `29d32dc17e4cfe354d7bede894df1fa51feaa2ff`; the final suite also validated the private pilot. Its bundle, digest, default branch derivation, trusted root and legacy C1d slot remain pilot-specific. No fresh approval, candidate, evidence, remote gate or publication was produced.
- [Operator procedure](README.md#c2b--separate-ord-001-baseline-and-proof): separate `.git/proofshift-ord/active.json`, UUID bundle and exclusive run directory; only the approved CI blob may differ. `start-approved` and `recover-approved` reuse the C1 pipeline. Only after separate `proof.json` pins can `npm run c2 -- status c1d` accept the new proof. Use the `c1d` suffix consistently for plan, read-state and verify. Do not use the legacy commands or inherit a pilot receipt.
- `npm run typecheck` and `npm run build` passed. `node --test --test-concurrency=1 test/c1.test.ts test/c2.test.ts test/c2b.test.ts`: 16 passed, 0 failed, 1 skipped. `npm test`: 36 passed, 0 failed, 1 skipped, including all seven private recovery tests passing. The same skip in both: Windows junction creation returned EPERM. Recheck that case on a junction-capable host. Initial test failures exposed duplicate synthetic session IDs and an omitted loopback false flag; fixed the doubles, not the acceptance criteria. No production deadlines changed.
- [Portable tests](test/c2b.test.ts) substitute only in child test processes: synthetic trust root, worker, confinement and check receipts. They exercise actual temporary Git history, interruption at the Omega repair checkpoint, resumed verification, quarantine, mismatched policy and stale/cross-run pins without the private pilot. Not a live AppContainer, worker or Cloud demonstration. No separate clean checkout was built this turn.
- Still required: independent workflow review and change, operator-controlled directory ACLs and pins, a separately authorized fresh Windows run and evidence review, then live exact-revision gate validation. Both workflows and all approvals remain unchanged. Trust assumes one protected writer; checksums do not authenticate coordinated replacement. Remote writes remain disconnected.

## C2 — local adapters, live verification pending

| Check | Result on 21 Dec |
| --- | --- |
| Full platform suite with local fixtures | `npm run typecheck`, `npm run build` and `npm test` passed. 31 passed, 0 failed, 0 skipped. The repair restart test completed in 133 seconds with the revised test harness deadline. Production timeouts are unchanged. |
| [Offline pilot validation](src/c2-proof.ts) | `npm run c2 -- status` exited 0. The private bundle, parent, test digest and evidence match `29d32dc`. Separate `status c1d` exited 1 because this workspace lacks a second live C1d receipt. |
| [Operator preflight](src/c2.ts) | `npm run preflight` exited 1 as expected without an approved configuration. No network access or publication. |
| [Tests without private data](test/c2.test.ts) | In a disposable source copy with installed dependencies, `node --test --test-concurrency=1 test/c2.test.ts test/c1-recovery.test.ts` passed 5 and skipped 8. The skips comprise the private pilot and all seven C1d recovery tests. Provider responses were synthetic. |
| [Discovery](src/c2-discovery.ts) and [gate](src/c2-gate.ts) | Implemented read-only review queue, draft intent and conflict checks, PR and main verification. No live provider responses, remote writes or quality results verified. |

### Next contributions in order

1. **CI maintainers** — Validate [the checkout and scan steps](README.md#github-actions-and-sonarqube-cloud) on GitHub for main and a PR. Record the real workflow ID, tested revision, Cloud analysis and check IDs. Keep verification blocked for missing or stale evidence.
2. **Repair and evidence** — After a separately approved CI-only change, use the C2b procedure above for a fresh run and independent evidence review. Never relabel `c23a867` → `29d32dc` for a new SHA.
3. **Operator** — Confirm repository IDs, reviewed workflow blobs, trusted check producers and two distinct Cloud projects. Verify the actual main gate and inspect live provider responses before accepting any PR. Keep approval files, tokens and private bundles out of Git.
4. **Publication** — Implement separately authorized bot branch and draft PR creation with durable reconciliation. Connect discovery to Omega, demonstrate a real finding resolved, then prove recovery across publication. Current planning and read-only reconciliation cannot publish.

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
