# Agent Loop Runner

This runner executes the repository contracts under `.agent/` with isolated Copilot worker contexts.
It is intentionally repository-specific and stops at a local integration branch awaiting human
acceptance.

Each worker is bound to a programmatic-only custom agent under `.github/agents/`. The runner passes
that profile to an isolated `@github/copilot-sdk` session and refuses to start if the profile is
absent from the pinned base commit.

## Commands

```text
npm run agent:validate -- .agent/contracts/examples/storage-explorer-bulk-restore.json
npm run agent:plan -- .agent/contracts/examples/storage-explorer-bulk-restore.json
npm run agent:run -- .agent/contracts/examples/storage-explorer-bulk-restore.json
```

`validate` checks the JSON schema, role graph, path isolation, authority policy, and required command
allow-list. `plan` also resolves the base commit and prints the execution topology without invoking
an agent. `run` performs the bounded delivery loop.

## Execution Model

1. Resolve and pin the contract's base commit.
2. Run SDK preflight before creating any worktree.
3. Create separate implementer and SDET worktrees and invoke Copilot SDK sessions.
4. Capture SDK events and worker results under `.agent-runs/<task>/<run>/`.
5. Reject changed files outside the global and worker path scopes.
6. Create attributed worker commits after path enforcement.
7. Cherry-pick worker commits into a clean integration branch.
8. Run every required deterministic check.
9. Invoke an independent reviewer in a read-only checkout.
10. Dispatch bounded repass workers when checks or review findings require changes.
11. Stop at `awaiting-human-acceptance`; never push or merge.

Worktrees are created under the system temporary directory to avoid Windows path-length failures.
Set `AGENT_LOOP_WORKTREE_ROOT` to use a different short absolute path. Worktrees are retained so
failures can be inspected, and their paths are recorded in `run.json`.

## Copilot SDK Runtime

The SDK is the only worker runtime. Each invocation creates one isolated SDK client and session,
connected to the installed native Copilot executable as its JSON-RPC server. On Windows this must
be a native `copilot.exe`; PowerShell and batch shims cannot host the server. Set
`AGENT_LOOP_COPILOT_COMMAND` to an absolute executable path when it is not discoverable.

Before any worktree is created, preflight verifies the SDK package, executable, authentication,
custom-agent profiles, requested model and reasoning effort, and the runtime's canonical built-in
tools. Read-only workers receive only `view`, `grep`, and `glob`. GitHub feature workers edit
through `spe_edit_file`, a host-defined editor that enforces the task and worker path rules
even when the pinned runtime exposes only read tools. Local non-feature runs use `create` and `edit`.

The SDK streams session, tool, sub-agent, completion, error, and permission-decision events directly
into each worker evidence log. A default-deny permission callback rejects shell, URL, MCP, memory,
extension, factory, hook, schedule, sandbox-bypass, managed-approval, out-of-worktree reads, and
writes outside both contract and worker path scopes. Memory, cross-session storage, extensions,
schedules, skills, file hooks, host Git operations, remote sessions, MCP servers, and SDK session
telemetry are disabled. Embedding retrieval is disabled and any embedding cache is memory-only so
worker contexts cannot leak through shared retrieval state.

Leaf workers do not receive shell execution. This fail-closed design keeps the workflow usable on
Windows hosts where the preview local sandbox is unavailable without disabling sandbox protections.
The runner owns dependency provisioning, Git mutations, and deterministic validation. Changed paths
are checked after every invocation before the runner creates a commit.

Optional environment variables:

- `AGENT_LOOP_COPILOT_COMMAND`: native Copilot executable path; defaults to `copilot`.
- `AGENT_LOOP_MODEL`: model passed to each worker.
- `AGENT_LOOP_REASONING_EFFORT`: reasoning effort; defaults to `high` for models that advertise
  reasoning support and is omitted for `auto` or non-reasoning models.
- `AGENT_LOOP_WORKTREE_ROOT`: short directory used for isolated worktrees.

Run `npm run agent:test:sdk-smoke` to execute the optional real-runtime preflight smoke test. Set
`AGENT_LOOP_RUN_SDK_SMOKE=1` to enable it; normal unit tests use mocked SDK clients.

## Evidence

Each run retains:

- the immutable contract and policy snapshot;
- `run.json` state transitions;
- worker prompts, incremental SDK events, SDK/session metadata, stderr, structured results, and commits;
- validation logs and exit codes;
- reviewer findings and repass results;
- the final local integration branch and commit.

Raw logs are evidence, not the human review surface. `run.json`, validation results, and the final
review result are the synthesized handoff.

## GitHub feature requests

Use the [SPE feature request form](../../.github/ISSUE_TEMPLATE/feature-request.yml) with the title
`Feature Request: <feature name>`. To run intake again on an issue filed under the old prefix,
rename its title to this format. The
[intake workflow](../../.github/workflows/feature-intake.yml) triages opened, edited, and reopened
requests. The form applies `triaging` on creation; the opened workflow also adds it to
matching requests filed without the form. A changed brief returns to `triaging`, replacing
any prior deployment or outcome. A readiness decision replaces it with either `needs-info`
or both readiness labels: `agent-ready` and `ready-for-agent`. Neither starts implementation.
It checks the form, then uses a text-only Copilot session to look for ambiguity and
missing verification details. It adds `needs-info` and keeps one bot comment with specific
requests. Copilot reviews the whole brief for decisions that materially affect the user outcome,
groups related blockers, and gives paste-ready wording so the author can address them in one edit.
It uses previous feedback on the next revision instead of asking for an exhaustive test matrix.
Required form checks still apply, but routine implementation and testing decisions are not blockers. The
comment identifies the model setting used. Reply by editing the issue description rather than in a comment. Each
revision is reviewed until it passes, at which point the workflow clears `needs-info`.
If Copilot fails, the bot gives a safe failure category and links to the failed Actions run.
It only uses `needs-info` in that case if required form corrections actually remain, and
identifies them as not reviewed by Copilot. A maintainer can rerun triage after addressing the
error. Implementation still requires a readiness pass for the current issue.

To exercise the actual reviewer locally, run `npm run agent:build`, point
`AGENT_LOOP_COPILOT_COMMAND` at a native Copilot CLI **1.0.106** executable, then run
`node tools/agent-loop/review-feature.mjs smoke`. It uses a synthetic request and your local
Copilot sign-in (or `COPILOT_GITHUB_TOKEN` if already configured) and does not touch any issue.
The smoke command and Actions disable CLI auto-updates so they use the intended runtime. If
changing the runtime pin, check the SDK handshake and a real synthetic review together.

For example, on Windows x64:

```powershell
$cli = Join-Path $env:TEMP 'spe-copilot-1.0.106'
npm install --prefix $cli --no-save --ignore-scripts '@github/copilot-win32-x64@1.0.106'
$env:AGENT_LOOP_COPILOT_COMMAND = Join-Path $cli 'node_modules\@github\copilot-win32-x64\copilot.exe'
npm run agent:build
node tools\agent-loop\review-feature.mjs smoke
```

When the current revision passes, the bot comment says **Ready for agent (awaiting
maintainer deployment)**. An approved maintainer must apply `deploy-to-agent` to that
reviewed revision. The active run keeps `deploy-to-agent` and clears the readiness labels.
Once approved, workers resolve unspecified product details without asking the PM: follow the
nearest repository convention, preserve existing behavior, or choose the smallest reversible
default that satisfies the explicit criteria. Workers record consequential assumptions in
their result and explain why. The reviewer evaluates the outcome against the brief, not a
preference for a different default. Permissions, API guarantees, and completion evidence
cannot be assumed.
Editing the issue invalidates the previous readiness result. If implementation fails, open the
`implement` job in Actions for the failed stage and a safe diagnostic. New GitHub feature runs
use one editor for the implementation, regression coverage, and all review repairs. The editor
has the same total path scope as the previous two workers combined. Integration, offline
validation, and independent read-only review still precede publication. An edit-scope stop
is not a signal that the PM needs to provide more acceptance criteria. On the first failing
required check, the editor receives the failure directly: for Playwright, the failing test,
its error, locator, and code frame (attachment paths and npm notices are dropped); for
TypeScript and lint, the error lines. The next revision starts the
checks again; only a candidate with all required results passing goes to independent review.
GitHub feature runs allow 240 AI credits per worker session, 60 minutes per worker response,
and a 240-minute agent-loop budget. A fresh worker session has its own credit ceiling; these
are not 240 credits for the entire issue. The implementation job allows 270 minutes for
setup, execution, and packaging. The Actions summary records the configured limits.
GitHub feature contracts separately budget up to two failed-check repairs and two actionable
independent-review repairs, all within the same wall-clock budget. A failed-check repair that
changes the failure counts as progress and earns up to three more repairs. If the same failure
survives a repair, the runner runs that check once on the unmodified base: if the base fails
too, the run stops and reports a base or environment problem instead of blaming the candidate;
if the base passes, the editor is told its change causes the failure. A stopped run uploads
**failure diagnostics** (isolated check output, extracted failures, the unreviewed
candidate patch, and `reasons.md` with each worker's and reviewer's structured explanation,
such as what context a `missing-context` blocker lacked; no prompts or worker logs) and links
them from the issue. `missing-context` means the brief is unclear for a criterion; AI credit
limits are reported separately as `budget-exhausted`. The revised candidate
must pass every gate and a fresh independent review. A genuine blocked verdict still stops.
An unchanged edit-scope blocker
does not spend retries repeating the same assignment. Other recoverable failures can retry
up to twice per assignment within the run's time budget. Recovery uses a fresh worktree from the latest
scoped checkpoint or the assignment base. When a worker reports needing approval, the runner
denies the requested operation and can spend one remaining retry on a different implementation
under the original permissions. It never carries edits or instructions from that request into
the new plan. For a Graph feature this can mean implementing the real client integration and
using a synthetic service response only in tests. Repeated approval requests, exhausted budgets,
and enforced authority errors do not start another alternative.
The issue and failed Actions annotation report the stop reason. For a worker-reported stop,
the issue identifies the worker, affected criteria when reported, approval or blocker category,
next action, and retry count. `deploy-to-agent` does not grant live access; do not repeatedly
relabel an unchanged request that stopped for approval. Public diagnostics exclude free-form
worker text, raw SDK logs, and credentials. Exhausted recovery never publishes unreviewed code.
For implementation or review failures tied to the brief, the issue also drafts **Keep / Change**
wording for **Modifications** from the named criteria and reported observations. A coverage
gap suggests adding coverage; an assertion failure suggests reproducing and correcting the
discrepancy. If only a compound criterion was identified, the suggestion lists its outcomes
separately rather than guessing which failed. A runner or configuration failure is not a
reason to rewrite product requirements. Suggestions never edit the brief or grant approval.
An approved implementation failure consumes `deploy-to-agent` and sets `agent-failed`.
Edit the issue description to send the new revision through readiness review. Once ready,
an approved maintainer applies `deploy-to-agent` for the new run.

### Revising a reviewed proposal

The form's optional **Modifications** section lets a reviewer say what to keep and what to change
in the proposal from the last `ready-for-human-review` handoff. Leave it empty (or `_No response_`)
for an ordinary fresh run. Editing it changes the readiness revision, so it is reviewed again and
an approved maintainer must apply `deploy-to-agent` again; nothing is approved automatically.

In this mode the implement job pins the current tip of `feature-agent/issue-<number>` and verifies
it before any worker starts: it must be a single unmodified feature-agent handoff commit for the
same issue, its parent must be in the default branch history, its paths must be publishable, and
the issue must have a bot-applied `ready-for-human-review` event. The workflow base remains the
trusted default-branch checkout. The runner reapplies only the proposal's diff to that base with
a three-way merge and checkpoints it; the editor then applies the modifications, and the result
goes through the usual validation and independent review. A missing, altered, stale, already
merged, or conflicting proposal stops the run with a safe reason rather than starting over.
The publisher only replaces the branch while it still points to the pinned proposal.

### Compound criteria and stalled scenarios

A criterion with several sentences is split into stable scenarios such as `AC-03-S1` and
`AC-03-S2` (one per sentence, two to four). The editor and reviewer report each scenario's
status and a controlled observation (`verified`, `not-implemented`, `not-covered`,
`assertion-failed`, `build-failed`, `fixture-unavailable`, or `not-verifiable`). A pass requires
every reported scenario of a criterion to be satisfied. The run record keeps per-attempt progress:
open scenario IDs, the checkpoint commit, changed-file count, and an evidence fingerprint (not the
evidence text). A retry that reports the same open scenarios, blocker, and evidence without new
code stops instead of repeating. The public diagnostic names the failing scenario and its parent,
the expected outcome from the public issue text (reduced to a safe character set), the controlled
observation, and which scenarios passed. Worker prose, prompts, and logs are never published.

To enable the workflow on the default branch, keep the `triaging`, `needs-info`, `agent-ready`,
and `ready-for-human-review` repository labels. Triage creates `ready-for-agent`,
`deploy-to-agent`, and `agent-failed` if missing, without changing existing definitions.
Set the Actions variable `FEATURE_REQUEST_APPROVERS` to the approved GitHub
usernames (comma-separated). Create the `feature-agent` Actions environment, restrict deployments
to the default branch, and add `COPILOT_GITHUB_TOKEN` as an environment secret. Use an
organization-approved Copilot CLI credential with only
Copilot Requests access and no repository write grants. Do not copy private material into the
public issue form. No Azure service connection or private repository is required.

An approved GitHub issue can change tracked source and configuration across the repository,
including the extension host, Storage Explorer, manifests, authentication, and workflows.
No second approval is needed for validation or a test VSIX. The runner uses its original workflow
and packaging helper; candidate code and build scripts run only in offline containers without
Actions or Copilot credentials. Candidate lockfiles are installed from the cache populated
from the base checkout. If a new dependency is not cached, the run fails rather than enabling
network access for candidate scripts. Credentials, local Git metadata and settings, runtime
client configuration, and generated output stay outside the edit scope.

The workflow pushes the complete reviewed patch, including necessary manifest and configuration
changes. An approved retry replaces `feature-agent/issue-<number>` with the new reviewed
commit and updates any open PR from that branch to the default branch. Keep manual edits on a
separate branch; the retry replaces the old branch contents. If the branch moves between lookup
and push, Git rejects the update. After a transient push error, the publisher checks the remote
branch first. If the commit already landed, it continues to the PR step. Otherwise it can retry
once with the original lease and fresh approval, provided the branch has not changed.
If there's no open PR, the workflow attempts to open a draft
using the repository token. A blocked PR
does not undo a successful push. If GitHub explicitly denies PR creation by Actions policy, the
publisher warns instead of failing and the issue includes a link to open the PR manually.
Unexpected PR API errors still fail the publishing job. After `deploy-to-agent`, the **Feature agent delivery** section in
the issue description links the current run and reports progress through implementation and
packaging. If implementation fails, it reports the failed stage and links the patch if one was
uploaded. On success it gives direct downloads for the VSIX, checksum, and patch, reports the
branch or PR outcome, and lists sensitive changes to review. The workflow replaces its own section
without changing the feature requirements or invalidating their readiness review. After a successful
handoff with a published branch it replaces `deploy-to-agent` with `ready-for-human-review`,
including when GitHub policy requires the PR to be opened manually. Failed or cancelled
approved runs get `agent-failed` instead; unrelated issue labels are preserved.
For visible changes the UI test can render with synthetic data, the issue embeds the final
Playwright PNG directly below the PR link (or publishing status if there is no PR). The PNG
is publicly viewable and stored on a dedicated `feature-agent-preview/issue-<number>` branch,
not the feature branch or `main`. A new preview replaces the old one.
In **UI impact**, name the screen, the user action, and the expected visible result (or
write `None`). For example, "Storage Explorer webview: select a container, then confirm
that its details panel shows the new status." A screenshot is included only when a passing
test can assert and capture that exact state with mock data. Webview tests use
`captureUxEvidence` from `src/test/captureUxEvidence.ts` with the exact result locator
or its smallest enclosing component. Full-window screenshots are not evidence of a
specific UX result. API-only changes and OS-level
dialogs do not produce a screenshot.

The screenshot is optional supporting evidence unless the brief requires the image itself
(`{ required: true }` on the capture helper). A functional assertion still fails when the
expected UI never appears. If the UI was verified but the image cannot be captured in time,
omit the preview. Reviewers can pass a working change with `omit-optional-preview` or
`optional-hardening` advisories; these are not repair requests. For example, extra handling
for a hypothetical malformed response is advisory, but confirming a rejected operation is not.

For native workbench UI, add a behavior-named file such as
`src/test/native/container-creation-confirmation.scenario.ts` or
`src/test/native/container-type-owner-properties.scenario.ts` exporting
`async function run(): Promise<void>`. The feature runner loads it into desktop VS Code on
an isolated virtual display and embeds the resulting screenshot in the same issue section.
It discovers added or modified `*.scenario.ts` entrypoints from the reviewed diff, not from
the issue number. Shared native fixtures go in `src/test/native/helpers/`. API and webview
tests retain their existing suite suffixes and should likewise describe the behavior.
Trigger the real action with mocked data and return the exact result locator from the
`captureWorkbench` callback. For example, match the exact success message in a VS Code
toast and capture only that toast while it is visible. For Container Types > View Properties,
a test would
verify that a synthetic owner is visible in the JSON editor. A desktop scenario, when
present, must pass and takes precedence over a webview screenshot for the same issue.
The issue links to **View code changes** and either the PR or **Open a PR manually**.
PR-ready delivery is the success condition for an approved run. An empty integrated diff
goes back for bounded rework instead of counting as success. The published source tree must
match the reviewed source used for the VSIX. Before marking the issue ready, the handoff
requires the patch and VSIX artifact IDs, confirms the remote branch tip and a nonempty
comparison with the default branch, and requires GitHub to acknowledge the issue body and
review label. Missing delivery evidence is a blocker, not a successful exit.
Sensitive edits are flagged for human review, not omitted. Changes to GitHub Actions workflow
definitions require a maintainer push because those definitions can run before merge. The
publisher rejects the entire patch if it contains such a change, falls outside the allowed
scope, or fails to push; the issue retains the reviewed patch for inspection. The workflow
never merges or publishes a release.

Feature runs default to `gpt-6.2-sol`. Set the repository Actions variable `AGENT_LOOP_MODEL`
to another model ID available to the configured Copilot account, or to `auto` to let Copilot
select a model. `auto` does not guarantee the newest model. Set `AGENT_LOOP_REASONING_EFFORT`
only with an explicit model that supports the requested level. A run stops in preflight if its
configured model is missing or disabled.

The run builds `spe-issue-<number>-<commit>-testable.vsix` from the reviewed code in an offline,
credential-free container. Download the VSIX and SHA-256 file from **Actions → Feature Request
Intake → run → Artifacts**. The package uses the Marketplace extension ID; test in an isolated
VS Code profile or extension directory to avoid replacing your usual installation. Before
starting a feature run, set the Actions variable `SPE_TEST_CLIENT_ID` (in the `feature-agent`
environment or at repository level) to the **Application (client) ID** of the approved Entra
public-client registration for testing the extension. Do not use the tenant ID, object ID,
owning container app ID, or a client secret. The registration must support the extension's
VS Code sign-in flow and the intended test tenant. A UUID by itself does not confer permission.
Missing, malformed, and all-zero IDs stop the run before implementation. The upload step
also requires the configured ID in the packaged entrypoint. This does not authenticate to
a tenant during CI. Packages built with the old placeholder must be rebuilt and reinstalled.

Enable **Allow GitHub Actions to create and approve pull requests** in **Settings > Actions >
General > Workflow permissions** if repository and organization policy permit it. Keep the default
workflow token read-only; the publisher requests write permissions for its own job only. The
workflow does not approve PRs. GitHub may require a maintainer to approve PR workflows started by
`GITHUB_TOKEN`. The testable VSIX is not a Marketplace release. Screenshot capture is not wired.
