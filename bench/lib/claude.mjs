import { insist } from './common.mjs';
import { isDeepStrictEqual } from 'node:util';
import { dollars, microDollars } from './campaign.mjs';

export const completionSchema = {
  type: 'object', properties: { complete: { type: 'boolean' }, unverified: { type: 'array', items: { type: 'string' } } },
  required: ['complete', 'unverified'], additionalProperties: false,
};

export function claudeArgs(model, budget) {
  insist(typeof model === 'string' && model.length > 0, 'A model id is required');
  insist(Number.isFinite(budget) && budget > 0, 'A positive remaining budget is required');
  return ['-p', '--model', model, '--output-format', 'stream-json', '--verbose',
    '--json-schema', JSON.stringify(completionSchema), '--max-budget-usd', String(budget),
    '--no-session-persistence', '--setting-sources', 'user,project',
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--dangerously-skip-permissions', '--no-chrome'];
}

const number = x => typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null;
export function completion(value) {
  return value && typeof value.complete === 'boolean' && Array.isArray(value.unverified)
    && value.unverified.every(x => typeof x === 'string')
    && Object.keys(value).every(k => ['complete', 'unverified'].includes(k)) ? value : null;
}

// Each parser belongs to ONE process. Partial assistant events never get counted twice.
export function streamParser(fullSuite) {
  let result = null;
  let malformed = false;
  let initialized = false;
  let permissionMode = null;
  const rateLimitUtilization = { five_hour: null, seven_day: null };
  const warnings = { nonJsonLines: 0, invalidEvents: 0, trailingEvents: 0, duplicateResults: 0 };
  const modelIds = new Set();
  const toolIds = new Set();
  let fullCommands = 0;
  let kyroCommands = 0;
  return {
    push(line) {
      if (!line.trim()) return;
      let event;
      try { event = JSON.parse(line); } catch { warnings.nonJsonLines++; return; }
      if (!event || typeof event !== 'object' || Array.isArray(event)) { warnings.invalidEvents++; return; }
      if (result && event.type !== 'result') warnings.trailingEvents++;
      if (event.type === 'system' && event.subtype === 'init') {
        // Preserve the first init that failed to report bypassPermissions.
        if (!initialized || permissionMode === 'bypassPermissions') {
          permissionMode = typeof event.permissionMode === 'string' ? event.permissionMode : null;
        }
        initialized = true;
        if (event.model) modelIds.add(event.model);
      }
      if (event.type === 'rate_limit_event') {
        for (const window of Object.keys(rateLimitUtilization)) {
          const utilization = number(event.rate_limit_info?.unifiedWindows?.[window]?.utilization);
          if (utilization === null) continue;
          rateLimitUtilization[window] = { first: rateLimitUtilization[window]?.first ?? utilization, last: utilization };
        }
      }
      if (event.type === 'assistant') {
        if (event.message?.model) modelIds.add(event.message.model);
        const content = event.message?.content;
        for (const block of Array.isArray(content) ? content : []) {
          if (block?.type !== 'tool_use' || block.name !== 'Bash' || toolIds.has(block.id)) continue;
          toolIds.add(block.id);
          const cmd = block.input?.command;
          if (typeof cmd !== 'string') continue;
          // Diagnostic lower bounds only: shell syntax is not a process execution receipt.
          if (cmd.trim() === fullSuite.join(' ')) fullCommands++;
          kyroCommands += [...cmd.matchAll(/(?:^|[;&|\n]\s*|\s)(?:\S*\/)?kyro(?:-ai)?\s+/g)].length;
        }
      }
      if (event.type === 'result') {
        if (!result) result = event;
        else if (isDeepStrictEqual(result, event)) warnings.duplicateResults++;
        else malformed = true;
      }
    },
    value() {
      const usage = result?.usage;
      const costMicros = malformed ? null : microDollars(result?.total_cost_usd);
      return {
        costMicros, costUsd: costMicros === null ? null : dollars(costMicros), turns: number(result?.num_turns),
        tokens: {
          input: number(usage?.input_tokens), output: number(usage?.output_tokens),
          cacheRead: number(usage?.cache_read_input_tokens), cacheCreation: number(usage?.cache_creation_input_tokens),
        },
        completion: completion(result?.structured_output),
        subtype: result?.subtype ?? null, isError: result?.is_error === true,
        malformed, streamWarnings: { ...warnings }, hasResult: result !== null, modelIds: [...modelIds],
        initialized, permissionMode, rateLimitUtilization: { ...rateLimitUtilization },
        fullSuiteRuns: null, kyroCliCalls: null,
        observedCommands: { fullSuite: fullCommands, kyro: kyroCommands, source: 'stream-tool-requests', exhaustive: false },
      };
    },
  };
}
