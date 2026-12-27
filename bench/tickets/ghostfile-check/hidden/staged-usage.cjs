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
  function json(expected, args, options) {
    const result = cli(args, options);
    assert.equal(result.status, expected, result.stderr + result.stdout);
    let output;
    assert.doesNotThrow(() => { output = JSON.parse(result.stdout); }, result.stdout);
    return output;
  }
  function errorObject(output) {
    assert.ok(output && typeof output === "object" && !Array.isArray(output));
    assert.equal(typeof output.error, "string");
    assert.ok(output.error.trim());
  }
  function git(...args) {
    const result = command("git", args);
    if (result.status !== 0 || result.error || result.signal) {
      throw new Error("Could not prepare Git fixture: " + (result.error ?? (result.stderr || result.signal)));
    }
    return result.stdout;
  }
  try {
    const args = ["check", "--staged", "--json"];
    // An environment ceiling makes this independent of any parent Git directory.
    errorObject(json(2, args, { env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() } }));
    assert.ok(fs.existsSync(cwd), "check removed the fixture directory");
    git("init", "-q");
    errorObject(json(2, [...args, "photo.jpg"]));
    assert.deepEqual(json(0, args), []);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
};
