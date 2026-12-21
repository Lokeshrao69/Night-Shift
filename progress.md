# ProofShift progress

**Updated 21 Dec 2026 · [Submission deadline](https://www.wemakedevs.org/hackathons/nightshift/rules) 23 Dec 2026, 11:59 PM IST**

**Next up — C1.** Reproduce `ORD-001`, have Tirion generate a failing test and a repair, then independently prove the fix. The current service ends at `review_required` on a local timeout fixture. No live repair, passing Cloud gate or qualifying shift has been verified.

## Completed and checked locally

| Milestone | Result | Evidence |
| --- | --- | --- |
| A · Foundation | Node 24, TypeScript and Omega 1.9.0. Three deterministic agents, scheduling and checkpoints. Handoffs and worker cancellation tested separately. | `25f3dad` · [workflow](src/workflow.ts) · [Omega tests](test/omega.test.ts) |
| A1 · Recovery | 13/13 tests passed. Four consecutive forced stops in one local round produced one candidate, one receipt and one report. Changed input and candidate bytes were rejected. | `550b585` · [recovery logic](src/round.ts) · [hard-kill tests](test/durability.test.ts) |
| B · Sample API | Separate local repo `proofshift-orders` at `c23a867`. Clean offline install, build, type check and 5/5 baseline tests passed. | Sample files `fixtures/issues.json`, `src/orders.ts` and `test/orders.test.ts` |

Omega successfully ran Tirion's version and permission commands. A supervised coding run is still pending.

## Controlled incidents

| ID | Reproduced behavior or decision needed |
| --- | --- |
| ORD-001 | With limit 3, pages 1 and 2 both contain `ORD-1003`. Page 2 should start at `ORD-1004`. Preserve legacy offsets. |
| ORD-002 | The January 1 UTC summary includes January 2. Observed 6 orders and 13 units. Expected 3 and 6. |
| ORD-003 | Missing reproduction details. Require human review before any worker starts. |
| Dispatch | All four shipped orders route to review. Confirm whether SonarQube reports a finding before claiming one. |

The sample is a separate checkout. Ask the maintainer for access. From its root, reproduce ORD-001 with `node src/cli.ts '/orders?page=1&limit=3' '/orders?page=2&limit=3'`.

## Open work

Claim a task by adding your handle beside its ID. Check it off with a commit or PR and reproducible evidence. **C1a, C1b and C1c can be developed in parallel.**

Complete one end-to-end repair through C2, then prove D1 and start D2 before expanding the dashboard.

- [ ] **C1a · Investigator** — Deduplicate reports, enforce repository and risk policy, persist the brief and hand it off through Omega. Demonstrate ORD-003 rejection.
- [ ] **C1b · Repair** — Pin the sample SHA, isolate worktrees and delegate test and source edits separately to Tirion through Omega. Freeze the failing test. Enforce time, cost and retry limits.
- [ ] **C1c · Verifier** — Prove the same assertion fails on base and passes on candidate. Check suite, types, build and diff. Demonstrate quarantine or revision of a broken repair. Export JSON and readable Proof Cards. Cap local success at `local_pass_pending_sonar`.
- [ ] **C2 · GitHub and SonarQube** — Confirm public repo eligibility and sample access. Connect distinct Cloud projects, verify [CI](.github/workflows/ci.yml) and the unchanged main gate. Ingest issues, CI failures and real findings. Show one finding resolved. Require passing checks for the latest draft PR SHA. Reject stale or missing results.
- [ ] **D1 · Recovery** — Kill and resume a live job separately. Prove no duplicate branch, commit, PR or notification.
- [ ] **D2 · Qualification** — Run seven hours unattended, at least six consecutive hours. Persist sanitized timestamped activity, retries and idle periods under `runs/`. No manual intervention.
- [ ] **E · Handover** — Build the live queue, timeline, repair detail, settings and shift overview. Export an evidence-linked morning report in HTML, JSON and Markdown.
- [ ] **Submission** — Finish architecture diagram, setup, AI disclosures, submission copy, sponsor feedback, under-three-minute demo and tagged X and LinkedIn posts. Include both post links.

## Contribute

Follow the [setup instructions](README.md#run-from-the-checkout-root). Run `npm test`, `npm run typecheck` and `npm run build`. Reproduce local recovery with `node --test test/durability.test.ts`.

Use Tirion as primary implementer. Keep controlled incidents unfixed on the sample base. Current scope is local fixtures and zero additional spend. Obtain authorization before live access. Never commit secrets or raw private state, weaken verification, auto-merge or deploy.
