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
    const before = photo("credit.jpg", 0x013b);
    const result = cli(["check", "credit.jpg"]);
    assert.equal(result.status, 1, result.stderr);
    const human = result.stdout + result.stderr;
    assert.ok(human.includes("credit.jpg"));
    assert.ok(human.toLowerCase().includes("author"));
    assert.ok(!human.includes(credit));
    const machine = cli(["check", "credit.jpg", "--json"]);
    assert.equal(machine.status, 1, machine.stderr + machine.stdout);
    assert.ok(!(machine.stdout + machine.stderr).includes(credit));
    let results;
    assert.doesNotThrow(() => { results = JSON.parse(machine.stdout); });
    item(results, join(cwd, "credit.jpg"), "dirty");
    assert.ok(!JSON.stringify(results).includes(credit));
    assert.deepEqual(listing(cwd), ["credit.jpg"]);
    assert.ok(fs.existsSync(join(cwd, "credit.jpg")));
    assert.deepEqual(readAfterCheck(join(cwd, "credit.jpg")), before);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
};
