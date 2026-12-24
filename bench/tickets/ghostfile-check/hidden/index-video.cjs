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
  function item(results, path, status) {
    assert.ok(Array.isArray(results));
    const found = results.find((entry) => entry && entry.file === path);
    assert.ok(found, "missing result for " + path);
    assert.equal(found.status, status);
    if (status === "error") {
      assert.equal(typeof found.error, "string");
      assert.ok(found.error.trim());
    } else {
      assert.ok(Array.isArray(found.fields));
      if (status === "clean") assert.deepEqual(found.fields, []);
      else assert.ok(found.fields.length > 0);
    }
    return found;
  }
  function git(...args) {
    const result = command("git", args);
    if (result.status !== 0 || result.error || result.signal) {
      throw new Error("Could not prepare Git fixture: " + (result.error ?? (result.stderr || result.signal)));
    }
    return result.stdout;
  }
  try {
    git("init", "-q");
    const file = join(cwd, "preview.mp4");
    const ff = command("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "color=blue:size=16x16:rate=1", "-frames:v", "1",
      "-threads", "1", "-c:v", "mpeg4", "-metadata", "title=Private title", file]);
    if (ff.status !== 0 || ff.error || ff.signal) {
      throw new Error("Could not generate video fixture: " + (ff.error ?? (ff.stderr || ff.signal)));
    }
    git("add", "preview.mp4");
    fs.unlinkSync(file);
    const results = json(1, ["check", "--staged", "--json", "--categories", "description"]);
    const dirty = item(results, "preview.mp4", "dirty");
    assert.ok(dirty.fields.some((field) => field && field.category === "description"));
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
};
