import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KYRO_PROJECT_ROOT, WORKSPACE_ROOT } from '../constants';
import type { CheckDefinition, CheckMap, LoadedChecks, ValidationMap } from '../types';
import { sha256 } from './digest';
import { KyroCoreError } from './errors';

/** `validation.json` v2: closed input surface, plus the single read that trust and execution share. */

export const CHECK_MAP_PATH = `${KYRO_PROJECT_ROOT}/validation.json`;
export const MAX_TIMEOUT_SECONDS = 86_400;
const CHECK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ROOT_KEYS = ['validationVersion', 'checks', 'task', 'fallback', 'close', 'integration', 'integrationBoundary', 'escalate'];
const CHECK_KEYS = ['id', 'argv', 'timeoutSeconds', 'acceptsFiles'];
const RULE_KEYS = ['id', 'paths', 'checks'];

export function validateCheckMap(value: unknown): string[] {
  if (!isRecord(value)) return ['<root>: must be an object'];
  const issues: string[] = [];
  if (value.validationVersion !== 2) issues.push('validationVersion: must be literal 2');
  unknownKeys(value, ROOT_KEYS, '', issues);
  for (const key of ROOT_KEYS.slice(1)) {
    if (!(key in value)) issues.push(`${key}: required (use ${key === 'integrationBoundary' ? 'null' : '[]'} for none)`);
  }

  const ids = new Set<string>();
  rows(value, 'checks', issues).forEach((check, index) => {
    const field = `checks[${index}]`;
    if (!isRecord(check)) { issues.push(`${field}: must be an object`); return; }
    unknownKeys(check, CHECK_KEYS, `${field}.`, issues);
    if (typeof check.id !== 'string' || !CHECK_ID.test(check.id)) issues.push(`${field}.id: must match ${CHECK_ID.source}`);
    else if (ids.has(check.id)) issues.push(`${field}.id: duplicate check id "${check.id}"`);
    else ids.add(check.id);
    const argv = check.argv;
    if (!Array.isArray(argv) || argv.length === 0 || !argv.every((arg) => typeof arg === 'string' && !arg.includes('\0'))) issues.push(`${field}.argv: must be a non-empty array of strings without NUL`);
    else if (!(argv[0] as string).trim()) issues.push(`${field}.argv[0]: must name a program`);
    if (!Number.isInteger(check.timeoutSeconds) || (check.timeoutSeconds as number) < 1 || (check.timeoutSeconds as number) > MAX_TIMEOUT_SECONDS) {
      issues.push(`${field}.timeoutSeconds: must be an integer from 1 to ${MAX_TIMEOUT_SECONDS}`);
    }
    if (typeof check.acceptsFiles !== 'boolean') issues.push(`${field}.acceptsFiles: must be a boolean`);
  });

  const references = (list: unknown, field: string): void => {
    if (!Array.isArray(list)) { issues.push(`${field}: must be an array of check ids`); return; }
    list.forEach((id, index) => {
      if (typeof id !== 'string' || !ids.has(id)) issues.push(`${field}[${index}]: unknown check id ${JSON.stringify(id)}`);
    });
  };
  const ruleIds = new Set<string>();
  rows(value, 'task', issues).forEach((rule, index) => {
    const field = `task[${index}]`;
    if (!isRecord(rule)) { issues.push(`${field}: must be an object`); return; }
    unknownKeys(rule, RULE_KEYS, `${field}.`, issues);
    if (typeof rule.id !== 'string' || !CHECK_ID.test(rule.id)) issues.push(`${field}.id: must match ${CHECK_ID.source}`);
    else if (ruleIds.has(rule.id)) issues.push(`${field}.id: duplicate rule id "${rule.id}"`);
    else ruleIds.add(rule.id);
    if (!isStringList(rule.paths) || rule.paths.length === 0) issues.push(`${field}.paths: must be a non-empty array of strings`);
    if (Array.isArray(rule.checks) && rule.checks.length === 0) issues.push(`${field}.checks: must not be empty`);
    references(rule.checks, `${field}.checks`);
  });
  for (const key of ['fallback', 'close', 'integration'] as const) if (key in value) references(value[key], key);
  if ('escalate' in value && !isStringList(value.escalate)) issues.push('escalate: must be an array of strings');
  const boundary = value.integrationBoundary;
  if ('integrationBoundary' in value && boundary !== null && (typeof boundary !== 'string' || !boundary.trim())) {
    issues.push('integrationBoundary: must be a non-empty string or null');
  }
  return issues;
}

/**
 * Read, validate and digest the map in one pass. Callers execute the returned definitions, so what
 * trust approved and what runs cannot differ. The digest covers the whole file content as parsed.
 */
export function loadChecks(workspaceRoot: string = WORKSPACE_ROOT): LoadedChecks {
  let text: string;
  try {
    text = readFileSync(join(workspaceRoot, CHECK_MAP_PATH), 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    throw new KyroCoreError('INVALID_INPUT', `There is no ${CHECK_MAP_PATH}, so there are no checks to run.`, 'Run kyro verify --init to propose one, or record the work with kyro record-evidence (shown as reported).');
  }
  let value: unknown;
  try { value = JSON.parse(text); }
  catch (error) { throw new KyroCoreError('INVALID_JSON', `${CHECK_MAP_PATH}: invalid JSON (${escapeInvisible((error as Error).message)})`); }
  if (isRecord(value) && value.validationVersion === 1) {
    throw new KyroCoreError('INVALID_INPUT', `${CHECK_MAP_PATH} is validationVersion 1: its commands are advice and Kyro never executes them.`, 'To execute checks, a human must rewrite it as validationVersion 2 (docs/validation-tiers.md). Otherwise use kyro record-evidence.');
  }
  const issues = validateCheckMap(value);
  if (issues.length > 0) throw new KyroCoreError('INVALID_INPUT', `${CHECK_MAP_PATH} is invalid: ${issues.join('; ')}`, 'Fix the named fields; nothing was executed.');
  const map = value as CheckMap;
  return { map, digest: checkMapDigest(map) };
}

export function checkMapDigest(map: CheckMap): string {
  return sha256({ schemaVersion: 1, checkMap: map });
}

export function definitionDigest(check: CheckDefinition): string {
  return sha256({ schemaVersion: 1, check });
}

/** The command-string shape the read-only tier consumers already understand. Display only. */
export function commandView(map: CheckMap): ValidationMap {
  const commands = new Map(map.checks.map((check) => [check.id, renderArgv(check.argv)]));
  const resolve = (ids: string[]): string[] => ids.map((id) => commands.get(id) as string);
  return {
    validationVersion: 2,
    task: map.task.map((rule) => ({ id: rule.id, paths: [...rule.paths], commands: resolve(rule.checks) })),
    fallback: resolve(map.fallback),
    close: resolve(map.close),
    integration: resolve(map.integration),
    integrationBoundary: map.integrationBoundary,
    escalate: [...map.escalate],
  };
}

/**
 * One line that shows argv exactly: anything a terminal would interpret or hide (control, format and
 * line separator characters) is escaped, and arguments that are not plain words are JSON-quoted.
 */
export function renderArgv(argv: string[]): string {
  return argv.map((arg) => /^[A-Za-z0-9_./:@=+-]+$/.test(arg) ? arg : escapeInvisible(JSON.stringify(arg))).join(' ');
}

/** Multi-line text bound for a terminal: line breaks and tabs stay, everything it would interpret does not. */
export function printableBlock(value: string): string {
  return value.replace(/[^\n\t]+/g, escapeInvisible);
}

export function escapeInvisible(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) => `\\u{${(char.codePointAt(0) as number).toString(16)}}`);
}

function unknownKeys(value: Record<string, unknown>, allowed: string[], prefix: string, issues: string[]): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) issues.push(`${prefix}${escapeInvisible(key)}: unknown field`);
}

function rows(value: Record<string, unknown>, key: string, issues: string[]): unknown[] {
  if (!(key in value)) return [];
  if (Array.isArray(value[key])) return value[key] as unknown[];
  issues.push(`${key}: must be an array`);
  return [];
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string' && entry.trim().length > 0);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
