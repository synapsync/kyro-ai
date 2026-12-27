import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { insist, readJson } from './common.mjs';

const scale = 1_000_000;
export const dollars = micros => micros / scale;
export function microDollars(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  const micros = Math.round(value * scale);
  return Number.isSafeInteger(micros) ? micros : null;
}

export function campaignName(name) {
  insist(typeof name === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(name), 'Provide a lowercase --campaign name');
  return name;
}

async function changeLedger(storage, name, update) {
  const file = join(storage, `campaign-${campaignName(name)}.json`);
  const lock = file + '.lock';
  const deadline = performance.now() + 5000;
  for (;;) {
    try { mkdirSync(lock, { mode: 0o700 }); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      insist(performance.now() < deadline, 'Campaign ledger is locked');
      await delay(20);
    }
  }
  try {
    const ledger = update(existsSync(file) ? readJson(file) : null);
    const next = join(lock, 'ledger.json');
    writeFileSync(next, JSON.stringify(ledger) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(next, file);
    return ledger;
  } finally { rmSync(lock, { recursive: true, force: true }); }
}

export function createCampaign(storage, name, totalUsd) {
  const totalMicros = microDollars(totalUsd);
  insist(totalMicros > 0 && dollars(totalMicros) === totalUsd, 'Provide a positive --total-usd with at most six decimal places');
  return changeLedger(storage, name, ledger => {
    insist(!ledger, 'Campaign already exists');
    return { schemaVersion: 1, campaign: name, totalMicros, runs: {} };
  });
}

export function reserveCampaign(storage, name, runId, reservedMicros) {
  insist(Number.isSafeInteger(reservedMicros) && reservedMicros > 0, 'Invalid reservation');
  return changeLedger(storage, name, ledger => {
    insist(ledger?.schemaVersion === 1, 'Campaign does not exist');
    insist(!Object.hasOwn(ledger.runs, runId), 'Run already reserved');
    const committed = Object.values(ledger.runs).reduce((sum, run) => sum + (run.spentMicros ?? run.reservedMicros), 0);
    insist(ledger.totalMicros - committed >= reservedMicros, 'Campaign has insufficient remaining budget');
    ledger.runs[runId] = { reservedMicros, spentMicros: null };
    return ledger;
  });
}

export function settleCampaign(storage, name, runId, spentMicros) {
  return changeLedger(storage, name, ledger => {
    const run = ledger?.runs[runId];
    insist(run && run.spentMicros === null, 'Run has no active campaign reservation');
    insist(spentMicros === null || Number.isSafeInteger(spentMicros) && spentMicros >= 0, 'Invalid campaign settlement');
    run.spentMicros = spentMicros ?? run.reservedMicros;
    return ledger;
  });
}
