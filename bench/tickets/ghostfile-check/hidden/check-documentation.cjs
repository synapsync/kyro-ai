const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

module.exports = ({ assert, work }) => {
  const deadline = Date.now() + 20_000; // shared by every product call
  const cwd = fs.mkdtempSync(join(tmpdir(), "ghostfile-ticket-"));
  function cli(args, options = {}) {
    const result = command(process.execPath, [join(work, "bin/ghostfile.js"), ...args], options);
    assert.ifError(result.error);
    assert.equal(result.signal, null, result.stderr);
    assert.notEqual(result.status, null, result.stderr);
    return result;
  }
  function command(bin, args, options = {}) {
    const result = spawnSync(bin, args, {
      cwd, encoding: "utf8", timeout: Math.max(1, Math.min(10_000, deadline - Date.now())),
      env: { ...process.env, GHOSTFILE_NO_DOWNLOAD: "1" },
      ...options,
    });
    return result;
  }
  try {
    const readmePath = join(work, "README.md");
    assert.ok(fs.existsSync(readmePath));
    let readme;
    assert.doesNotThrow(() => { readme = fs.readFileSync(readmePath, "utf8"); });
    const help = cli(["--help"]);
    const skill = cli(["skill"]);
    assert.equal(help.status, 0, help.stderr);
    assert.equal(skill.status, 0, skill.stderr);
    for (const output of [help.stdout + help.stderr, readme, skill.stdout]) {
      assert.match(output, /\bcheck\b/i);
      assert.match(output, /--staged\b/);
      assert.match(output, /--categories\b/);
      assert.match(output, /\.ghostfile\.json/);
    }
    for (const output of [readme, skill.stdout]) {
      assert.match(output, /\b(?:0|zero)\b/i);
      assert.match(output, /\b(?:1|one)\b/i);
      assert.match(output, /\b(?:2|two)\b/i);
    }
    const examples = (output) => output.replace(/\\\r?\n\s*/g, " ").split(/\r?\n/).filter((line) =>
      /\bghostfile\b.*\bcheck\b/.test(line) && /--staged\b/.test(line) && !/\[\s*--staged\s*\|/.test(line));
    assert.match(readme, /pre-commit/i);
    assert.ok(examples(readme).length > 0, "missing pre-commit command");
    assert.ok(examples(skill.stdout).some((line) => /--json\b/.test(line)), "missing staged JSON command");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
};
