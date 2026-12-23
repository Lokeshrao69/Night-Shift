# ProofShift operator console

Use Node 24 with native TypeScript stripping and `import.meta.main` (24.2+). From the checkout root:

```text
npm --prefix console ci --ignore-scripts
npm --prefix console run typecheck
npm --prefix console test
npm --prefix console run build
npm --prefix console start
```

Only the console dependencies are needed to display the shell. The operator checkout also needs the platform dependencies for local proof validation. Use the production server. Tests use temporary state, built-in Node test APIs and loopback only.

On 23 December the reviewer verified a clean offline Windows install, type checking, four tests and a production build. A local Chromium test opened all six pages, switched between two real runs, filtered incidents and downloaded all three report formats. The reviewer account could read the shift but Git declined to validate the separate candidate checkout because its owner differed. Recheck from the original Windows operator account. Do not relax Git ownership checks.

Open the printed loopback URL in a trusted private window. The fragment is removed at startup; the bearer remains in page memory. Reloading requires reopening the original link. Keep the terminal, clipboard, browser, downloads and URL private. Stop the server with Ctrl+C to revoke access. No cookies, session persistence or remote services. Only the compiled shell and its two hashed assets are public on loopback. GETs with no Origin are necessary for ordinary same-origin navigation and fetch; any supplied Origin must exactly match the bound numeric host and ephemeral port. The API always requires the bearer. The UI polls every five seconds while visible.

## Observation

Use the operator prerequisites in [shift.md](shift.md) separately. With the approved Windows checkout and root dependencies already configured, run one of these from its root, not from `console`:

```text
node src/shift.ts check
node src/shift.ts start --minutes 10
node src/shift.ts start
node src/shift.ts resume <exact-lowercase-shift-UUID>
```

The console never starts or resumes a shift. It reads fixed paths beneath `.git/proofshift-shifts/runs` and `.git/proofshift-ord`, not the discovery grant, provider API, Git remotes or saved reports. A selector handle is a per-launch keyed alias, not a filesystem path. Report downloads rebuild the completed projection; they are not the platform's private reports. Treat even projected issue numbers and commits as private.

Seals, checkpoint identity, ordered station hashes, completion markers and the journal chain detect corruption, not forgery by the local account. Use an ACL-protected local checkout with a real `.git`, no links or concurrent metadata changes except the trusted supervisor. Partial reads fail closed; a poll during append may temporarily hide the run. No automatic repair. Limits include 500 runs, 100 cycles per run, 40,000 events, 10,000 distinct incidents, 16 MiB journal, 8 MiB individual station receipts and 32 MiB individual proof-tree files. An unsupported layout or exceeded limit can withhold data.

The strip uses five-minute cells (at least one), rounding partial scheduled cells up. Each full five minutes beyond schedule adds a cell; smaller overruns stay in the last cell. The coverage ledger reports the exact excess in milliseconds. Axis endpoints show actual event times, not rounded boundaries. Range endpoints always include UTC dates; other times include dates when the UTC day differs from the start.

Morning Report downloads sit below the summary. `failureGroups` counts cycles by source and reason, with the first and last affected cycles (not necessarily consecutive). Individual read attempts include retries; failed reads are separate from cycle-level failed observations. Do not add these counts together.

Coverage excludes restarts, reversed clocks and intervals over 15 seconds. The strip shows observed process time, not provider uptime. Only the latest active run with a recent event can show a fresh draft snapshot. The console compares the recorded gate, candidate checks, observed target base and active C1d proof; it checks age (315 seconds for snapshots, 24 hours for checks) and continuity. It cannot query a live PR head. Completed gates and raw check states in the ledger are historical, never a claim that a fix remains verified. Disappearance is not resolution.

The optional existing `localProof('c1d')` validator requires the reviewed root dependencies and its own read-only Git object checks. The console issues no Git commands itself. Missing dependencies, changed pins or validation failure withhold local confirmation. A quarantined terminal manifest is a recorded decision, not passing proof; unknown reasons are withheld. Only the pinned replacement arithmetic can be shown: the prior expression is not in the returned proof or receipts. No guessed deletion or worktree source is served. File roles replace private paths. Check links stay within the local ledger: these receipts do not bind a safe public repository URL. The current discovery grant, general incident priority, model billing and measured costs are not available. Settings describe recorded aliases and platform limits, not a new authorization.
