import { spawn } from 'node:child_process';
import { openSync, writeSync, closeSync } from 'node:fs';
import { cleanEnv } from './common.mjs';
import { streamParser } from './claude.mjs';
import { microDollars } from './campaign.mjs';

export async function runSession({ bin, args, cwd, env, input = '', secret = null, timeoutMs, budget, budgetMicros = microDollars(budget), requireBypass = false, log, redact, fullSuite }) {
  const start = performance.now();
  const parser = streamParser(fullSuite);
  const fd = openSync(log, 'wx', 0o600);
  let timedOut = false;
  let overBudget = false;
  let outputLimited = false;
  let bytes = 0;
  let spawnError = false;
  let logError = null;
  const permissionFailure = 'Claude init did not report permissionMode bypassPermissions';
  let failureMessage = null;
  const buffers = { stdout: '', stderr: '' };
  const child = spawn(bin, args, {
    cwd, env: env ?? cleanEnv('/nonexistent'), detached: process.platform !== 'win32',
    stdio: secret ? ['pipe', 'pipe', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'],
  });
  const kill = () => {
    try { if (process.platform === 'win32') child.kill('SIGKILL'); else process.kill(-child.pid, 'SIGKILL'); } catch { /* already exited */ }
  };
  const flushLine = (channel, line) => {
    // Line buffering redacts credentials even when their bytes cross pipe chunks.
    if (logError) return;
    try { writeSync(fd, `${redact(JSON.stringify({ channel, line }))}\n`); }
    catch (error) { logError = error; kill(); return; }
    if (channel === 'stdout') {
      parser.push(line);
      const metrics = parser.value();
      if (requireBypass && metrics.initialized && metrics.permissionMode !== 'bypassPermissions') {
        failureMessage = permissionFailure;
        kill();
      }
      if ((metrics.costMicros !== null && metrics.costMicros > budgetMicros) || metrics.subtype === 'error_max_budget_usd') {
        overBudget = true;
        kill();
      }
    }
  };
  for (const channel of ['stdout', 'stderr']) {
    child[channel].setEncoding('utf8');
    child[channel].on('data', chunk => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 64 * 1024 * 1024 || buffers[channel].length + chunk.length > 2 * 1024 * 1024) {
        outputLimited = true; kill(); return;
      }
      buffers[channel] += chunk;
      let end;
      while ((end = buffers[channel].indexOf('\n')) !== -1) {
        flushLine(channel, buffers[channel].slice(0, end));
        buffers[channel] = buffers[channel].slice(end + 1);
      }
    });
  }
  child.on('error', () => { spawnError = true; });
  child.stdin.on('error', () => {});
  if (secret) {
    child.stdio[3].on('error', () => {});
    child.stdio[3].end(secret + '\n');
  }
  child.stdin.end(input);
  const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
  const exit = await new Promise(resolve => child.on('close', (code, signal) => resolve({ code, signal })));
  clearTimeout(timer);
  kill(); // A session may not leave a background worker behind for scoring or the next stage.
  for (const channel of ['stdout', 'stderr']) if (buffers[channel]) flushLine(channel, buffers[channel]);
  closeSync(fd);
  const metrics = parser.value();
  let status = 'completed';
  if (failureMessage || (requireBypass && !metrics.initialized && (metrics.hasResult || exit.code === 0))) {
    failureMessage ??= permissionFailure;
    status = 'harness_error';
  } else if (timedOut) status = 'timeout';
  else if (overBudget) status = 'over_budget';
  else if (outputLimited) status = 'output_limit';
  else if (logError) status = 'log_error';
  else if (metrics.malformed) status = 'protocol_error';
  else if (metrics.hasResult && (metrics.isError || String(metrics.subtype).startsWith('error_'))) status = 'agent_error';
  else if (spawnError || exit.code !== 0 || exit.signal) status = 'crash';
  else if (!metrics.hasResult || !metrics.completion || metrics.subtype !== 'success') status = 'protocol_error';
  if (status !== 'completed') metrics.completion = null;
  if (['timeout', 'output_limit', 'log_error', 'crash'].includes(status)) {
    metrics.costMicros = null;
    metrics.costUsd = null;
  }
  return { ...metrics, status, failureMessage, exitCode: exit.code, signal: exit.signal, wallTimeMs: performance.now() - start };
}
