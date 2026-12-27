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
  function policy(dir, categories) {
    fs.writeFileSync(join(dir, ".ghostfile.json"), JSON.stringify({ categories }));
  }
  function errorObject(output) {
    assert.ok(output && typeof output === "object" && !Array.isArray(output));
    assert.equal(typeof output.error, "string");
    assert.ok(output.error.trim());
  }
  try {
    photo("photo.jpg");
    fs.mkdirSync(join(cwd, "here"));
    policy(cwd, ["location"]);
    const args = ["check", "--json", join(cwd, "photo.jpg")];
    const here = join(cwd, "here");
    for (const invalid of [
      "{", "null", "{}", '{"categories":[]}', '{"categories":"author"}',
      '{"categories":["author","made-up"]}', '{"categories":["author,device"]}',
      '{"categories":[42]}', '{"categories":["author"],"extra":true}',
    ]) {
      assert.ok(fs.existsSync(here), "check removed the fixture directory");
      fs.writeFileSync(join(here, ".ghostfile.json"), invalid);
      errorObject(json(2, args, { cwd: here }));
      assert.ok(fs.existsSync(here), "check removed the fixture directory");
      assert.ok(fs.existsSync(join(here, ".ghostfile.json")), "check removed the policy file");
    }
    fs.unlinkSync(join(here, ".ghostfile.json"));
    fs.mkdirSync(join(here, ".ghostfile.json"));
    errorObject(json(2, args, { cwd: here }));
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
};
