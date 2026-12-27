import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PACKAGE_ROOT } from './constants';

// Adapters use readPackageVersion while initializing. Load the registry only
// when rendering help, after the adapter definitions have been initialized.
const implementedAgents = (): string => {
  const { getInstallableAdapters } = require('./adapters/registry') as typeof import('./adapters/registry');
  return getInstallableAdapters().map((adapter) => adapter.agent).join('|');
};

export function readPackageVersion(): string {
  return (JSON.parse(readFileSync(resolve(PACKAGE_ROOT, 'package.json'), 'utf-8')) as { version: string }).version;
}

export function printHelp(): void {
  console.log(`Kyro — Multi-Agent Harness

Usage:
  kyro                         Open interactive TUI
  kyro install                 Install/update the global Kyro runtime
  kyro detect                  Detect local agent adapters
  kyro adapters <subcommand>   List, enable, or disable machine adapters
  kyro doctor                  Check package/workspace health
  kyro analyze [options]       Semantic cross-check of a scope (clarity, coverage, deps, debt)
  kyro quick start|finish|grow Small change: one call to start, one to finish
  kyro verify <task>           Run the task's trusted checks and record executed evidence
  kyro record-evidence <task>  Tool-owned maker evidence or disposition write (reported)
  kyro plan --from <file>      Bootstrap, next sprint, or explicit --update-active definition changes
  kyro review <task> [options] Tool-owned maker/checker verdict write
  kyro record-qa [options]     Tool-owned sprint QA verdict write (gates close-sprint)
  kyro debt <subcommand>       Tool-owned debt mutation: add, start, resolve, defer, escalate
  kyro add-emergent [options]  Tool-owned append to activeSprint.emergentTasks[]
  kyro scenario <subcommand>   Tool-owned scenario add / task link (no hand-edit)
  kyro adr <subcommand>        Tool-owned ADR append (full v4 record)
  kyro rule <subcommand>       Tool-owned scope/global convention append
  kyro repair [options]        Normalize a scope, or repair integrity (prepare/apply)
  kyro remediate <subcommand>  Typed, append-only correction of a CLOSED scope: preview, apply
  kyro recertify <subcommand>  Certify a remediated scope against re-verified evidence: preview, apply
  kyro status [mode]           Read-only scope progress, review debt, and debt report
  kyro close-sprint [options]  Checkpoint + close the active sprint (lossless, tool-owned)
  kyro close-validation        Check, record, or clear the active sprint's close-validation stamp
  kyro clarify --from <file>   Tool-owned clarification resolution write
  kyro context-pack [options]  Emit a context package for a scope from sprint.json
  kyro capabilities [--json]   List supported tool-owned verbs (runtime handshake)
  kyro eval [options]          Run deterministic behavioral eval cases
  kyro mcp <subcommand>        Run or inspect the Kyro MCP server
  kyro trace [options]          Read or clear the append-only scope trace
  kyro scope <subcommand>      List, inspect, activate, complete, reopen, or retire Kyro scopes
  kyro sync [options]          Refresh managed workspace assets
  kyro update [options]        One-step update: latest release + runtime + workspace
  kyro uninstall [options]     Remove managed workspace assets

Options:
  --agent <name>               Agent adapter: ${implementedAgents()}
  --scope <scope>              Install scope: workspace (default)
  --kyro-scope <scope>         Select Kyro artifact scope
  --tokens                     Include token/context budget audit for doctor
  --artifacts                  Include Kyro artifact integrity audit for doctor
  --adapters                   Include adapter inventory for doctor
  --trace                      Include trace summary for doctor
  --json                       Print machine-readable output where supported
  --integrations               Opt in to config blocks for selected/detected adapters
  --verbose                    Show detailed install/sync operation plans
  --verbosity <level>          Output depth for context-pack: concise or detailed (default)
  --sprint-file <path>         context-pack scope pack: add a git-reconciled file before close selection (repeatable)
  --purge-adapter-assets       Legacy workspace option; machine projections are preserved
  --machine                    Remove machine-owned skills, projections, and integrations
  --prune                      Clean obsolete adapter-owned files during sync
  --check                      Report update status without changing anything (update)
  --init-workspace             Initialize Kyro in this workspace during install
  --no-init-workspace          Install runtime only; never initialize a new workspace
  --dry-run                    Preview changes
  --yes, -y, --confirm         Skip confirmation prompts where available
  --help, -h                   Show help
  --version, -v                Show version

Examples:
  kyro install --scope workspace --dry-run
  kyro install --init-workspace
  kyro detect --json
  kyro doctor --tokens --artifacts
  kyro repair --kyro-scope auth-refactor --dry-run
  kyro repair integrity prepare --json
  kyro repair integrity apply --digest <sha256> --yes
  kyro remediate preview --kyro-scope auth-refactor --manifest remediation.json
  kyro recertify preview --kyro-scope auth-refactor --manifest certification.json
  kyro status --kyro-scope auth-refactor --json
  kyro status debt --kyro-scope auth-refactor
  kyro record-evidence T1.1 --kyro-scope auth-refactor --summary "..." --validation "npm test" --file src/x.ts
  kyro plan --from lean-plan.json --kyro-scope auth-refactor --dry-run
  kyro clarify --from clarifications.json --kyro-scope auth-refactor --dry-run
  kyro review T1.1 --kyro-scope auth-refactor --verdict pass --yes
  kyro record-qa --verdict approved --target <digest> --by qa --kyro-scope auth-refactor
  kyro debt add --title "Missing test" --priority high --kyro-scope auth-refactor
  kyro add-emergent --title "Add missing migration" --description "..." --acceptance "Migration runs clean." --kyro-scope auth-refactor
  kyro scenario add --id S10 --requirement R1 --given "..." --when "..." --then "..." --kyro-scope auth-refactor
  kyro scenario link --task T1.2 --scenario S10 --kyro-scope auth-refactor
  kyro adr add --title "..." --context "..." --decision "..." --consequence "..." --alternative "..." --kyro-scope auth-refactor
  kyro rule add --rule "..." --tag process [--global] --kyro-scope auth-refactor
  kyro context-pack --kyro-scope 01-token-cost-optimization --json
  kyro eval --json
  kyro trace --kyro-scope auth-refactor --tail 20
  kyro scope list
`);
}

const COMMAND_HELP = new Map<string, () => string[]>([
  ['install', () => [`Usage: kyro install [--agent ${implementedAgents()}] --scope workspace [--init-workspace|--no-init-workspace] [--integrations] [--dry-run] [--yes]`]],
  ['adapters', () => [`Usage: kyro adapters list | enable|disable <${implementedAgents()}> [--integrations] [--json] [--dry-run]`, 'Disable preserves canonical ~/.agents/skills skills shared by Codex, Pi, and OpenCode.']],
  ['detect', () => [`Usage: kyro detect [--agent ${implementedAgents()}] [--json]`]],
  ['doctor', () => ['Usage: kyro doctor [--tokens] [--artifacts] [--adapters] [--trace] [--kyro-scope <scope>]']],
  ['repair', () => ['Usage: kyro repair [--kyro-scope <scope>] [--dry-run] [--yes|--confirm]']],
  ['remediate', () => ['Usage: kyro remediate preview|apply --manifest <path> [--kyro-scope <scope>] [--json] (apply requires --yes)']],
  ['recertify', () => ['Usage: kyro recertify preview|apply --manifest <path> [--kyro-scope <scope>] [--json] (apply requires --yes)']],
  ['status', () => ['Usage: kyro status [brief|full|debt] [--kyro-scope <scope>] [--json]']],
  ['analyze', () => ['Usage: kyro analyze [--matrix] [--kyro-scope <scope>] [--json]']],
  ['record-evidence', () => ['Usage: kyro record-evidence <task> [--kyro-scope <scope>] --summary <text> --validation <text> [--validation <text> ...] [--file <path> ...] [--notes <text>] [--by <actor>] [--status done|blocked] [--disposition deferred|blocked|superseded|cancelled --reason <text> [--target debt:<id>|task:<id>|sprint:<n>]] [--review] [--dry-run]']],
  ['quick', () => [`Usage:
  kyro quick start --objective <text> --criterion <text> [...] --check <id>:<criterion numbers>[@file,...] [...] [--file <expected> ...] [--kyro-scope <name>]
  kyro quick finish [--kyro-scope <scope>] --yes [--notes <text>]
      [--verdict <v> --target <digest> --reviewer independent|same_session --results <file> --by <actor> [--note <text>]]
      [--waive --reason <text> --by <human>]
  kyro quick grow [--kyro-scope <scope>] [--risk high]
start writes one scope, sprint and task; it runs nothing. finish runs the checks, records them,
closes and completes. It closes without a review only when executed checks cover every criterion.
The review flags are record-qa's: finish records the review or a human's waiver and closes in one call.`]],
  ['verify', () => [`Usage:
  kyro verify <task> [--kyro-scope <scope>] [--summary <text>] [--file <path> ...] [--notes <text>] [--by <actor>] [--dry-run] [--json]
  kyro verify --final [--kyro-scope <scope>] [--dry-run] [--json]
  kyro verify --init [--dry-run] [--json]
  kyro verify --trust
Runs the task's checks from .agents/kyro/validation.json (validationVersion 2) without a shell, only
after a human approved them on this machine, and records the receipts as evidence when all pass.
A failed, timed-out or killed check exits non-zero and leaves sprint.json unchanged. Raw output goes
to the gitignored .agents/kyro/runs/.
--final runs the close and integration tiers and writes the close-validation stamp from those results.
--init proposes a check map from the project's files; it never overwrites one. --trust prints every
command and asks a human to approve them on a terminal (CI: set KYRO_TRUST_CHECKS_DIGEST).`]],
  ['plan', () => ['Usage: kyro plan --from <file> [--kyro-scope <scope>] [--dry-run] | plan --update-active --from <file> --kyro-scope <scope> (--dry-run | --digest <sha256> --yes). Run kyro plan --help for input shapes.']],
  ['review', () => ['Usage: kyro review <task> [--kyro-scope <scope>] [--verdict pass|fail] [--checked-criterion <text>] [--finding severity:detail] [--by <actor>] [--dry-run] [--yes]']],
  ['record-qa', () => [`Usage:
  kyro record-qa --verdict approved|approved_with_notes|changes_required|rejected --target <digest> --by <actor> [--note <short>] [--kyro-scope <scope>] [--dry-run] [--json]
  kyro record-qa --clear --reason <text> --yes [--kyro-scope <scope>] [--dry-run] [--json]
  kyro record-qa --waive --reason <text> --by <human> --yes [--kyro-scope <scope>] [--dry-run] [--json]
A process-2 sprint also requires --reviewer independent|same_session --results <file>, one result per acceptance criterion.
--target is qa.auditTarget from the context-pack read before the audit; it fails with QA_TARGET_DIVERGED once the contract or code changes.
A recorded failing verdict blocks close-sprint until a new passing verdict replaces it, and cannot be cleared. A passing one blocks close once stale.`]],
  ['debt', () => [`Usage:
  kyro debt add --title <text> --priority <critical|high|medium|low> [--target <n>] [--note <text>] [--kyro-scope <scope>] [--dry-run]
  kyro debt start <id> [--kyro-scope <scope>] [--dry-run]
  kyro debt resolve <id> [--note <text>] [--kyro-scope <scope>] [--dry-run]
  kyro debt defer <id> --target <n> --note <text> [--kyro-scope <scope>] [--dry-run]
  kyro debt escalate <id> --priority <critical|high|medium|low> [--kyro-scope <scope>] [--dry-run]`]],
  ['add-emergent', () => ['Usage: kyro add-emergent --title <text> --description <text> --acceptance <text> [--acceptance <text> ...] [--file <path> ...] [--context <text>] [--depends-on <id> ...] [--kyro-scope <scope>] [--dry-run]']],
  ['scenario', () => [`Usage:
  kyro scenario add --id <S#> --requirement <R#> --given <text> --when <text> --then <text> [--kyro-scope <scope>] [--dry-run]
  kyro scenario link --task <T#> --scenario <S#> [--kyro-scope <scope>] [--dry-run]`]],
  ['adr', () => ['Usage: kyro adr add --title <text> --context <text> --decision <text> --consequence <text> [--consequence ...] --alternative <text> [--alternative ...] [--id ADR-0001] [--status accepted|proposed|rejected|superseded] [--date YYYY-MM-DD] [--kyro-scope <scope>] [--dry-run]']],
  ['rule', () => ['Usage: kyro rule add --rule <text> [--tag <tag> ...] [--id <id>] [--global] [--kyro-scope <scope>] [--dry-run]']],
  ['close-sprint', () => ['Usage: kyro close-sprint [--kyro-scope <scope>] [--outcome shipped|completed|partial|abandoned] [--note <text>] [--summary <text>] [--recommendation <text>] [--learning <text>] [--dry-run] [--yes]']],
  ['close-validation', () => [`Usage:
  kyro close-validation [--kyro-scope <scope>] [--json]                 Check the stamp (read-only)
  kyro close-validation --record --command <cmd> [--command <cmd> ...] [--status ran|reused|deferred|not_configured|pending] [--note <text>] [--kyro-scope <scope>] [--dry-run] [--json]
  kyro close-validation --clear [--kyro-scope <scope>] [--dry-run] [--json]
Record only after the commands passed on the current tree. Kyro stores them with a git fingerprint of everything outside .agents/kyro/; it does not run them. --status defaults to ran.`]],
  ['context-pack', () => ['Usage: kyro context-pack [--kyro-scope <scope>] [--task <id>] [--verbosity concise|detailed] [--json]']],
  ['eval', () => ['Usage: kyro eval [--case <id>] [--tag <tag>] [--agent <name>] [--json] [--list] [--keep-sandbox]', 'Exit codes: 0 all passed; 1 expectation failed; 2 harness error.']],
  ['mcp', () => ['Usage: kyro mcp serve | tools']],
  ['trace', () => ['Usage: kyro trace [scope|--kyro-scope <scope>] [--json] [--tail N] [--type <event>] [--clear <scope>]']],
  ['scope', () => ['Usage: kyro scope list | inspect <scope> | set-active <scope> | complete --kyro-scope <scope> [--summary <text>] [--yes] | reopen --kyro-scope <scope> --reason <reason> [--yes] | retire --kyro-scope <scope> --reason <reason> [--digest <sha256> --yes]']],
  ['sync', () => [`Usage: kyro sync [--agent ${implementedAgents()}] [--integrations] [--prune] [--dry-run]`]],
  ['update', () => ['Usage: kyro update [--agent <agent>] [--integrations] [--check] [--dry-run] [--yes] [--verbose]', 'Checks the registry for the latest kyro-ai release, updates the global package when behind, and refreshes the runtime + current workspace from the fresh package. Prompts before changing anything unless --yes.']],
  ['uninstall', () => ['Usage: kyro uninstall [--machine|--purge-adapter-assets] [--dry-run] [--json] [--yes]']],
]);

export function printCommandHelp(command: string): void {
  const lines = COMMAND_HELP.get(command)?.();
  if (!lines) {
    printHelp();
    return;
  }
  for (const line of lines) console.log(line);
}
