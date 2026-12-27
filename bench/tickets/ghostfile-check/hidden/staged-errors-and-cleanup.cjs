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
  const pixel = Buffer.from("/9j/4AAQSkZJRgABAgAAAQABAAD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABKAAEAAAAAAAAAAAAAAAAAAAAAAQEAAAAAAAAAAAAAAAAAAAAAEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgACAAIAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AAA//2Q==", "base64");
  const credit = "private credit fixture";
  // Add a standard TIFF ASCII tag in an EXIF JPEG APP1 segment.
  function photo(name, tag = null, text = credit) {
    let bytes = pixel;
    if (tag !== null) {
      const value = Buffer.from(text + "\0", "ascii");
      const tiff = Buffer.alloc(26);
      tiff.write("II");
      tiff.writeUInt16LE(42, 2);
      tiff.writeUInt32LE(8, 4);
      tiff.writeUInt16LE(1, 8);
      tiff.writeUInt16LE(tag, 10);
      tiff.writeUInt16LE(2, 12);
      tiff.writeUInt32LE(value.length, 14);
      tiff.writeUInt32LE(tiff.length, 18);
      const app = Buffer.concat([Buffer.from("Exif\0\0"), tiff, value]);
      const marker = Buffer.from([0xff, 0xe1, 0, 0]);
      marker.writeUInt16BE(app.length + 2, 2);
      bytes = Buffer.concat([pixel.subarray(0, 2), marker, app, pixel.subarray(2)]);
    }
    fs.writeFileSync(join(cwd, name), bytes);
    return bytes;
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
  function listing(path) {
    assert.ok(fs.existsSync(path), "missing directory: " + path);
    let entries;
    assert.doesNotThrow(() => { entries = fs.readdirSync(path); });
    return entries;
  }
  function readAfterCheck(path, encoding) {
    assert.ok(fs.existsSync(path), "missing file: " + path);
    let contents;
    assert.doesNotThrow(() => { contents = fs.readFileSync(path, encoding); });
    return contents;
  }
  try {
    git("init", "-q");
    const temp = join(cwd, "temp");
    fs.mkdirSync(temp);
    const beforePhoto = photo("clean.jpg");
    git("add", "clean.jpg");
    const index = join(cwd, ".git", "index");
    const options = { env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp } };
    const args = ["check", "--staged", "--json"];
    const cleanIndex = fs.readFileSync(index);
    item(json(0, args, options), "clean.jpg", "clean");
    assert.ok(fs.existsSync(index));
    assert.deepEqual(readAfterCheck(index), cleanIndex);
    assert.deepEqual(listing(temp), []);

    assert.ok(fs.existsSync(cwd), "check removed the fixture directory");
    assert.ok(fs.existsSync(join(cwd, ".git", "HEAD")), "check removed the Git fixture");
    assert.ok(fs.existsSync(join(cwd, "clean.jpg")), "check removed the clean fixture");
    const broken = join(cwd, "broken.jpg");
    fs.writeFileSync(broken, "invalid image bytes");
    git("add", "broken.jpg");
    const failedIndex = readAfterCheck(index);
    const results = json(1, args, options);
    item(results, "clean.jpg", "clean");
    item(results, "broken.jpg", "error");
    assert.ok(fs.existsSync(index) && fs.existsSync(broken) && fs.existsSync(join(cwd, "clean.jpg")));
    assert.deepEqual(readAfterCheck(index), failedIndex);
    assert.deepEqual(readAfterCheck(broken, "utf8"), "invalid image bytes");
    assert.deepEqual(readAfterCheck(join(cwd, "clean.jpg")), beforePhoto);
    assert.deepEqual(listing(temp), []);
    assert.deepEqual(listing(cwd).sort(), [".git", "broken.jpg", "clean.jpg", "temp"]);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
};
