import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { WORKSPACE_ROOT } from '../constants';
import type { CheckRun } from '../types';
import { isRepositoryControlled } from './check-trust';
import { sha256 } from './digest';

/**
 * Which receipts this machine produced for this workspace. Receipts travel in committed scope files,
 * so only a local record lets one be reused. One file per receipt, named by its digest: concurrent
 * writers cannot lose each other's entries. Every problem means "not recorded here", never an error.
 */

export const MAX_LEDGER_ENTRIES = 4_000;
const DIGEST = /^[a-f0-9]{64}$/;

export function receiptLedgerPath(): string {
  return join(homedir(), '.agents', 'kyro', 'receipts');
}

function entryName(run: CheckRun, workspaceRoot: string): string {
  return sha256({ schemaVersion: 1, workspace: realpathSync(workspaceRoot), run });
}

function ledgerDirectory(workspaceRoot: string): string | null {
  const directory = receiptLedgerPath();
  if (!isAbsolute(directory) || !statSync(directory).isDirectory() || isRepositoryControlled(directory, workspaceRoot)) return null;
  return directory;
}

export function isLocalReceipt(run: CheckRun, workspaceRoot: string = WORKSPACE_ROOT): boolean {
  try {
    const directory = ledgerDirectory(workspaceRoot);
    if (!directory) return false;
    const name = entryName(run, workspaceRoot);
    const stat = lstatSync(join(directory, name));
    return stat.isFile() && stat.size === name.length && readFileSync(join(directory, name), 'utf-8') === name;
  } catch {
    return false;
  }
}

/** Returns false when the receipt could not be recorded; it will then simply run again. */
export function recordReceipt(run: CheckRun, workspaceRoot: string = WORKSPACE_ROOT): boolean {
  let temporary = '';
  try {
    mkdirSync(receiptLedgerPath(), { recursive: true, mode: 0o700 });
    const directory = ledgerDirectory(workspaceRoot);
    if (!directory) return false;
    const name = entryName(run, workspaceRoot);
    temporary = join(directory, `${randomUUID()}.tmp`);
    writeFileSync(temporary, name, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, join(directory, name));
    temporary = '';
    prune(directory);
    return true;
  } catch {
    return false;
  } finally {
    if (temporary) remove(temporary);
  }
}

/** Keeps the newest entries. A concurrent prune may remove the same files, which is harmless. */
function prune(directory: string): void {
  const names = readdirSync(directory).filter((name) => DIGEST.test(name));
  if (names.length <= MAX_LEDGER_ENTRIES) return;
  const age = (name: string): number => { try { return lstatSync(join(directory, name)).mtimeMs; } catch { return 0; } };
  const oldest = names.map((name) => ({ name, at: age(name) })).sort((a, b) => a.at - b.at);
  for (const { name } of oldest.slice(0, names.length - Math.floor(MAX_LEDGER_ENTRIES * 0.9))) remove(join(directory, name));
}

function remove(path: string): void {
  try { unlinkSync(path); }
  catch { /* Already gone. */ }
}
