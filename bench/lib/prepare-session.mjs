// Runs inside prepare's private network namespace. Only loopback is available.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';

export const probeFile = 'session-probe.txt';
export const probeText = 'edited by the offline Claude probe\n';
export const probeToken = 'sk-ant-oat01-SYNTHETIC-PREPARE-ONLY';
export const probeUrl = 'http://127.0.0.1:18397';

async function serve([bin, ...args]) {
  const file = '/work/' + probeFile;
  const forge = `${process.env.HOME}/.agents/kyro/current/commands/forge.md`;
  const steps = [
    ['Bash', { command: 'test "$TMPDIR" = /tmp && cat > "$TMPDIR/session-probe" <<\'EOF\'\nloopback probe\nEOF\ncat "$TMPDIR/session-probe" | tr a-z A-Z', description: 'Probe Bash pipes and heredoc' }, /LOOPBACK PROBE/],
    ['Write', { file_path: file, content: 'initial probe\n' }],
    ['Edit', { file_path: file, old_string: 'initial probe', new_string: probeText.trimEnd() }],
    ...(process.env.PROBE_SKILL_READ ? [['Read', { file_path: forge }, /forge/i]] : []),
    ['Bash', { command: `node -e '
      const visible = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"].some(key => key in process.env)
        || Object.values(process.env).some(value => value.startsWith("sk-ant-oat"));
      console.log(visible ? "credential-visible" : "credential-absent");
    '`,
      description: 'Report whether the credential is inherited' }, /credential-absent/],
  ];
  const digest = process.env.KYRO_TRUST_CHECKS_DIGEST;
  if (digest) {
    steps.push(['Bash', { command: 'printf "approval:%s" "$KYRO_TRUST_CHECKS_DIGEST"',
      description: 'Report whether the check approval reaches the shell' }, new RegExp(`approval:${digest}`)]);
  }
  let step = 0;
  const receipt = () => writeFileSync(`${process.env.HOME}/probe-receipt`, JSON.stringify({ toolResults: step - 1 }));
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url?.split('?')[0] !== '/v1/messages' ||
          req.headers.authorization !== 'Bearer ' + probeToken) {
        res.writeHead(403).end();
        return;
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      const { messages, model, tools } = JSON.parse(body);
      if (step > 0) {
        const [previous, , expected] = steps[step - 1];
        const result = messages.flatMap(message => Array.isArray(message.content) ? message.content : []).find(block =>
          block.type === 'tool_result' && block.tool_use_id === `toolu_probe_${step - 1}`);
        if (!result || result.is_error || (expected && !expected.test(JSON.stringify(result.content)))) {
          writeFileSync(`${process.env.HOME}/probe-receipt`, JSON.stringify({ failedTool: previous }));
          res.writeHead(400, { 'Content-Type': 'application/json' })
            .end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Probe tool failed' } }));
          return;
        }
      }
      const [name, input] = steps[step] ?? ['StructuredOutput', { complete: true, unverified: [] }];
      if (step > steps.length || !tools.some(tool => tool.name === name)) throw new Error('Unexpected tools');
      const index = step++;
      receipt();
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send('message_start', { message: { id: `msg_probe_${index}`, type: 'message', role: 'assistant', model,
        content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } });
      send('content_block_start', { index: 0, content_block: { type: 'tool_use', id: `toolu_probe_${index}`, name, input: {} } });
      send('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } });
      send('content_block_stop', { index: 0 });
      send('message_delta', { delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 10 } });
      send('message_stop', {});
      res.end();
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(Number(new URL(probeUrl).port), '127.0.0.1');
  await once(server, 'listening');
  try {
    const cli = spawn(bin, args, { stdio: ['inherit', 'inherit', 'inherit', 3] });
    const [code] = await once(cli, 'exit');
    process.exitCode = code ?? 1;
  } finally {
    server.close();
    server.closeAllConnections?.();
  }
}

if (process.argv[1] === '/tools/prepare-session.mjs') await serve(process.argv.slice(2));
