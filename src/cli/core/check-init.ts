import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readJsonSafely } from '../artifacts/json';
import { WORKSPACE_ROOT } from '../constants';
import { assertSafeManagedPath, ensureDurableDirectory } from '../pipeline/state-writer-lock';
import type { CheckDefinition, CheckMap } from '../types';
import { KyroCoreError } from './errors';
import { CHECK_MAP_PATH } from './validation-checks';

/** Proposes a `validation.json` v2 from well-known project files. A proposal, never trusted by itself. */

const PLACEHOLDER_TEST = 'echo "Error: no test specified" && exit 1';
const SCRIPTS = ['lint', 'typecheck', 'test', 'build', 'check'] as const;

export function proposeChecks(workspaceRoot: string = WORKSPACE_ROOT): CheckMap {
  const has = (file: string): boolean => existsSync(join(workspaceRoot, file));
  const checks: CheckDefinition[] = [];
  const add = (id: string, argv: string[], extra: Partial<CheckDefinition> = {}): void => {
    checks.push({ id, argv, timeoutSeconds: 900, acceptsFiles: false, ...extra });
  };

  const manifest = readJsonSafely(join(workspaceRoot, 'package.json'));
  const scripts = (manifest.value as { scripts?: Record<string, unknown> } | null)?.scripts ?? {};
  const runner = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : 'npm';
  for (const name of SCRIPTS) {
    const script = scripts[name];
    if (typeof script !== 'string' || !script.trim() || script.trim() === PLACEHOLDER_TEST) continue;
    add(name, name === 'test' ? [runner, 'test'] : [runner, 'run', name]);
  }
  if (typeof scripts.test === 'string' && /\bnode\b[^&|;]*\s--test(?![\w-])/.test(scripts.test)) add('test-files', ['node', '--test'], { acceptsFiles: true });
  if (has('pytest.ini') || has('pyproject.toml')) add('pytest', ['pytest'], { acceptsFiles: true });
  if (has('Cargo.toml')) add('cargo-test', ['cargo', 'test']);
  if (has('go.mod')) add('go-test', ['go', 'test', './...']);
  if (has('Makefile') && /^test\s*:(?!=)/m.test(readFileSync(join(workspaceRoot, 'Makefile'), 'utf-8'))) add('make-test', ['make', 'test']);

  if (checks.length === 0) {
    throw new KyroCoreError('INVALID_INPUT', 'No check command was found in package.json, pyproject.toml, pytest.ini, Cargo.toml, go.mod or a Makefile test target.', `Write ${CHECK_MAP_PATH} by hand (docs/validation-tiers.md).`);
  }
  const pick = (...ids: string[]): string[] => ids.filter((id) => checks.some((check) => check.id === id));
  const tests = pick('test', 'pytest', 'cargo-test', 'go-test', 'make-test');
  const focused = [...pick('typecheck'), ...tests];
  return {
    validationVersion: 2,
    checks,
    task: [],
    fallback: focused.length ? focused : [checks[0].id],
    close: pick('lint', 'typecheck', 'build'),
    integration: pick('check').length ? pick('check') : tests,
    integrationBoundary: null,
    escalate: [],
  };
}

/** Create the map only if nothing is there: any existing file, valid or not, is left alone. */
export function writeProposedChecks(map: CheckMap): void {
  const path = assertSafeManagedPath(CHECK_MAP_PATH);
  ensureDurableDirectory(dirname(path));
  try {
    writeFileSync(path, `${JSON.stringify(map, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new KyroCoreError('INVALID_INPUT', `${CHECK_MAP_PATH} already exists; --init never overwrites it.`, 'Edit it by hand, or move it away first. Changing it requires approving the checks again.');
  }
}
