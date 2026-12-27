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

const tokenFields = { input: ['input_tokens', 'inputTokens'], output: ['output_tokens', 'outputTokens'],
  cacheRead: ['cache_read_input_tokens', 'cacheReadInputTokens'],
  cacheCreation: ['cache_creation_input_tokens', 'cacheCreationInputTokens'] };
const known = values => values.length && values.every(x => x !== null) ? values.reduce((a, b) => a + b, 0) : null;

// A background task that ends after the answer makes Claude answer again in the same process.
// Cost and `modelUsage` are cumulative; `usage` and `num_turns` cover one answer of the main loop.
function continues(previous, next) {
  return Number.isInteger(previous.result_index) && next.result_index === previous.result_index + 1
    && number(next.total_cost_usd) !== null && next.total_cost_usd >= previous.total_cost_usd;
}

// Each parser belongs to ONE process. Partial assistant events never get counted twice.
export function streamParser(fullSuite) {
  const results = [];
  const agentTasks = new Set();
  const agentToolUses = new Map();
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
      if (results.length && event.type !== 'result') warnings.trailingEvents++;
      if (event.type === 'system' && event.subtype === 'task_started' && event.task_type === 'local_agent') agentTasks.add(event.task_id);
      if (event.type === 'system' && event.subtype === 'task_notification' && agentTasks.has(event.task_id)) {
        agentToolUses.set(event.task_id, number(event.usage?.tool_uses));
      }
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
        if (!results.length) results.push(event);
        else if (results.some(seen => isDeepStrictEqual(seen, event))) warnings.duplicateResults++;
        else if (continues(results.at(-1), event)) results.push(event);
        else malformed = true;
      }
    },
    value() {
      const result = results.at(-1) ?? null;
      const failed = results.find(r => r.is_error === true || r.subtype !== 'success') ?? result;
      const costMicros = malformed ? null : microDollars(result?.total_cost_usd);
      const spawned = number(result?.subagent_stats?.spawned);
      const tokens = {};
      const totalTokens = {};
      const subagentTokens = {};
      for (const [key, [main, all]] of Object.entries(tokenFields)) {
        tokens[key] = known(results.map(r => number(r.usage?.[main])));
        const models = Object.values(result?.modelUsage ?? {});
        totalTokens[key] = known(models.map(model => number(model?.[all])));
        // Everything outside the main loop: subagents, and any side call Claude makes itself.
        subagentTokens[key] = tokens[key] !== null && totalTokens[key] !== null && totalTokens[key] >= tokens[key]
          ? totalTokens[key] - tokens[key] : null;
      }
      return {
        costMicros, costUsd: costMicros === null ? null : dollars(costMicros),
        turns: known(results.map(r => number(r.num_turns))),
        tokens, totalTokens, subagentTokens,
        subagents: { spawned, toolUses: agentToolUses.size === agentTasks.size && spawned !== null
          ? [...agentToolUses.values()].reduce((a, b) => a === null || b === null ? null : a + b, 0) : null },
        completion: completion(results.findLast(r => r.structured_output)?.structured_output),
        subtype: failed?.subtype ?? null, isError: failed?.is_error === true,
        malformed, streamWarnings: { ...warnings }, hasResult: result !== null, modelIds: [...modelIds],
        initialized, permissionMode, rateLimitUtilization: { ...rateLimitUtilization },
        fullSuiteRuns: null, agentFullSuiteRuns: null, kyroFullSuiteRuns: null, kyroCliCalls: null,
        observedCommands: { fullSuite: fullCommands, kyro: kyroCommands, source: 'stream-tool-requests', exhaustive: false },
      };
    },
  };
}
