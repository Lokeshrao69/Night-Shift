# ProofShift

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

Only `fixtures/timeout.json` is admitted. Use positive integer milliseconds with `timeoutMs < observedMs <= 4000`. The proposal adds 25% headroom, rounded up. Inspect `.proofshift/report.json` for the latest review request and `.proofshift/events.jsonl` for the timeline. Keep that directory private. A restart uses the last completed superstep in `checkpoint.json`; do not change the input during recovery. The candidate write is repeatable, but interrupted rounds may repeat log lines. A checkpoint is trusted local state, not an authenticated record.

## Verification and limits

- The [Omega cookbook](https://github.com/future-agi/omega/blob/main/examples/cookbook/README.md) uses monorepo imports. Use the published `@future-agi/omega-core` root for the runner, registry, native schedule due-state, handoff and supervisor; SDK and memory roots are smoke-tested. All three are pinned at 1.9.0. The lock check rejects forbidden scopes before CI installs packages.
- Recipes 39/41: `node --test test/recovery.test.ts` exits a child with code 42 inside repair and resumes in a new process. The test checks that triage ran once. This is a process-exit test, not a power-loss guarantee. Timing uses the native due-state function, not the CLI queue or a distributed lease.
- Recipes 45/52: `test/omega.test.ts` tests allowlisted routing and completion/cancellation of fixed Node child commands without inheriting the full environment. LocalSandbox is not a security boundary for arbitrary commands. These probes are separate from the fixed production graph.
- Recipes 53/54 inform admission and fail-closed checks; there is no external worker pool, release promotion or deployment. The tests are not a six-hour run or an event quality-gate result.

## GitHub Actions and SonarQube Cloud

Pushes to main and PRs run lock verification, clean installation, type checking, compilation and tests with Node's LCOV reporter. For a trusted build, import the repository into the event's SonarQube Cloud organization during the event, confirm the project creation date and unchanged event gate, and select CI-based analysis rather than duplicate automatic analysis. Set repository variables `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY` to the assigned identifiers. Store `SONAR_TOKEN` only as an Actions secret. Set `SONAR_CLOUD_APPROVED=true` as a repository variable only after approving transmission of analysis and coverage to Cloud. Trusted builds fail until approved and then wait for the remote gate. Fork and Dependabot PRs run local checks without the token or scan. Verify the actual main result in Cloud; a local test pass is not that result.

## Event and attribution

Follow the [Night Shift rules](https://www.wemakedevs.org/hackathons/nightshift/rules). Use no employer material. During the event, record a genuine unattended run of at least six hours, demonstrate interruption and recovery, verify the unchanged main quality gate, make a demo of at most three minutes, and complete the feedback form. Never publish private state without review.

Tirion by Sonar was the primary implementer (implementation, tests and documentation). OpenAI Codex (Astra) supported planning and environment review and was the configured model behind this Tirion session. No other AI coding tool or paid model worker was invoked by the service.

License: MIT (see LICENSE).
