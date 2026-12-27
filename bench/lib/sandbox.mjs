import { closeSync, existsSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { insist, cleanEnv, sandboxHome } from './common.mjs';
import { metricsPath } from './metrics.mjs';

const systemNode = process.platform === 'linux' && existsSync('/usr/bin/node') && existsSync('/usr/bin/npm') && existsSync('/usr/bin/npx');
const hostNodePrefix = process.platform === 'linux' && !systemNode ? dirname(dirname(realpathSync(process.execPath))) : null;
export const sandboxNodeBin = hostNodePrefix ? '/opt/node/bin' : '/usr/bin';
export const hostNodeBinary = systemNode ? '/usr/bin/node' : realpathSync(process.execPath);

export function hasBwrap() {
  return process.platform === 'linux' && spawnSync('bwrap', ['--version'], { env: cleanEnv('/nonexistent') }).status === 0;
}

// Allowlist mounts only. In particular, never bind /, /home, /run, host /tmp or host /proc.
export function sandboxArgs({ work, home, tools, metricsLog, network = false, env = {} }, argv) {
  const args = ['--die-with-parent', '--new-session', '--unshare-all', '--hostname', 'devbox'];
  if (network) args.push('--share-net');
  for (const path of ['/usr', '/bin', '/sbin', '/lib', '/lib64']) {
    if (existsSync(path)) args.push('--ro-bind', realpathSync(path), path);
  }
  if (hostNodePrefix) args.push('--ro-bind', hostNodePrefix, '/opt/node');
  args.push('--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/etc');
  for (const path of ['/etc/resolv.conf', '/etc/ssl/certs', '/etc/ca-certificates', '/etc/hosts', '/etc/nsswitch.conf', '/etc/passwd', '/etc/group']) {
    if (existsSync(path)) args.push('--ro-bind', realpathSync(path), path);
  }
  args.push('--bind', work, '/work', '--bind', home, sandboxHome);
  if (tools) args.push('--ro-bind', tools, '/tools');
  if (metricsLog) args.push('--bind', metricsLog, metricsPath);
  args.push('--clearenv');
  const base = {
    ...cleanEnv(sandboxHome), PATH: hostNodePrefix ? '/tools/bin:/opt/node/bin:/usr/bin:/bin' : '/tools/bin:/usr/bin:/bin', SHELL: '/bin/bash',
    XDG_CONFIG_HOME: `${sandboxHome}/.config`, XDG_DATA_HOME: `${sandboxHome}/.local/share`,
    XDG_CACHE_HOME: `${sandboxHome}/.cache`, TMPDIR: '/tmp', ...env,
  };
  for (const [key, value] of Object.entries(base)) args.push('--setenv', key, value);
  args.push('--chdir', '/work', '--', ...argv);
  return args;
}

export function sandboxCommand(config, argv) {
  insist(hasBwrap(), 'Real runs require Linux bubblewrap (bwrap)');
  return { bin: 'bwrap', args: sandboxArgs(config, argv) };
}

export function nativeClaude(path) {
  const full = realpathSync(path);
  insist(statSync(full).isFile(), '--claude-bin must name a native executable');
  // Wrappers can import host account switching, settings and runtime directories.
  const magic = Buffer.alloc(4);
  const fd = openSync(full, 'r');
  try {
    insist(readSync(fd, magic, 0, 4, 0) === 4 && magic.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])),
      '--claude-bin must be a standalone Linux ELF binary, not a shell/npm/account wrapper');
  } finally { closeSync(fd); }
  return full;
}
