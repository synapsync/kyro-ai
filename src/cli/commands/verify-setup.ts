import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { proposeChecks, writeProposedChecks } from '../core/check-init';
import { describeDefinitions, isTrusted, recordTrust, TRUST_DIGEST_ENV } from '../core/check-trust';
import { isMachineInvocation, setCliMachineResult } from '../core/cli-envelope';
import { KyroCoreError } from '../core/errors';
import { CHECK_MAP_PATH, escapeInvisible, loadChecks, renderArgv } from '../core/validation-checks';
import { withStateWriterLock } from '../pipeline/state-writer-lock';

/** `kyro verify --init` and `--trust`: the human's side of declared checks. */

export function runVerifyInit(dryRun: boolean): void {
  const map = proposeChecks();
  if (!dryRun) withStateWriterLock(() => writeProposedChecks(map));
  setCliMachineResult(dryRun ? 'preview' : 'applied', { outcome: dryRun ? 'preview' : 'applied', path: CHECK_MAP_PATH, map });
  console.log(`${dryRun ? 'Proposed' : 'Wrote'} ${CHECK_MAP_PATH}:`);
  for (const check of map.checks) console.log(`  ${check.id}: ${renderArgv(check.argv)}`);
  console.log(`  task fallback: ${map.fallback.join(', ')} | close: ${map.close.join(', ') || '—'} | integration: ${map.integration.join(', ') || '—'}`);
  console.log(dryRun ? 'Dry run complete. No files changed.' : 'Nothing has run. A human reviews it and approves in an interactive terminal: kyro verify --trust');
}

/**
 * Approval needs a real terminal on both ends and a typed answer. There is deliberately no flag, and
 * the test override other prompts honour (KYRO_TEST_ASSUME_TTY) is not read here.
 */
export async function runVerifyTrust(): Promise<void> {
  const loaded = loadChecks();
  const { map } = loaded;
  const list = (ids: string[]): string => ids.map(escapeInvisible).join(', ') || '—';
  console.log(`  task rules: ${map.task.map((rule) => `${escapeInvisible(rule.id)} → ${list(rule.checks)}`).join(' | ') || '—'}`);
  console.log(`  fallback: ${list(map.fallback)} | close: ${list(map.close)} | integration: ${list(map.integration)}`);
  // Printed last on every path, directly above the prompt: nothing the repository says follows them.
  const commands = (): void => console.log(`Commands declared in ${CHECK_MAP_PATH}:\n${describeDefinitions(loaded)}`);
  if (stdin.isTTY !== true || stdout.isTTY !== true || isMachineInvocation()) {
    commands();
    throw new KyroCoreError(
      'CHECKS_NOT_TRUSTED',
      'Approval needs a human at an interactive terminal; this is not one. Nothing was approved.',
      `Run kyro verify --trust yourself in a terminal (without --json or pipes). CI and benchmarks set ${TRUST_DIGEST_ENV} to the digest that command shows, in their own configuration.`,
    );
  }
  console.log(`Definitions digest (for ${TRUST_DIGEST_ENV}): ${loaded.digest}`);
  if (isTrusted(loaded)) {
    commands();
    console.log('These definitions are already approved. No changes made.');
    return;
  }
  console.log('Approving lets Kyro run the commands below, and whatever the project scripts they start do, as you.');
  commands();
  const prompt = createInterface({ input: stdin, output: stdout });
  const closed = new AbortController();
  prompt.once('close', () => closed.abort());
  let answer = '';
  try { answer = await prompt.question('Type "yes" to approve: ', { signal: closed.signal }); }
  catch { /* End of input is a refusal. */ }
  finally { prompt.close(); }
  if (answer.trim() !== 'yes') throw new KyroCoreError('HUMAN_APPROVAL_REQUIRED', 'Not approved. No changes made.', 'Run kyro verify --trust again to approve.');
  console.log(`Approved for this workspace: ${recordTrust(loaded)}`);
}
