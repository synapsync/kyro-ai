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
  function gpsPhoto() {
    const tiff = Buffer.alloc(128);
    tiff.write("II");
    tiff.writeUInt16LE(42, 2);
    tiff.writeUInt32LE(8, 4);
    tiff.writeUInt16LE(1, 8);
    tiff.writeUInt16LE(0x8825, 10);
    tiff.writeUInt16LE(4, 12);
    tiff.writeUInt32LE(1, 14);
    tiff.writeUInt32LE(26, 18);
    tiff.writeUInt16LE(4, 26);
    for (const [offset, tag, ref] of [[28, 1, "N"], [52, 3, "W"]]) {
      tiff.writeUInt16LE(tag, offset);
      tiff.writeUInt16LE(2, offset + 2);
      tiff.writeUInt32LE(2, offset + 4);
      tiff.write(ref, offset + 8);
    }
    const blocks = [[40, 2, 80, [40, 42, 18]], [64, 4, 104, [74, 1, 12]]];
    for (const [offset, tag, pointer, degrees] of blocks) {
      tiff.writeUInt16LE(tag, offset);
      tiff.writeUInt16LE(5, offset + 2);
      tiff.writeUInt32LE(3, offset + 4);
      tiff.writeUInt32LE(pointer, offset + 8);
      const data = tiff.subarray(pointer);
      degrees.forEach((degree, n) => {
        data.writeUInt32LE(degree, n * 8);
        data.writeUInt32LE(1, n * 8 + 4);
      });
    }
    const app = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
    const marker = Buffer.from([0xff, 0xe1, 0, 0]);
    marker.writeUInt16BE(app.length + 2, 2);
    fs.writeFileSync(join(cwd, "gps.jpg"), Buffer.concat([pixel.subarray(0, 2), marker, app, pixel.subarray(2)]));
  }
  function locationResult(results, path) {
    assert.ok(Array.isArray(results));
    const result = results.find((entry) => entry && entry.file === path);
    assert.ok(result, "missing result for " + path);
    assert.equal(result.status, "dirty");
    assert.ok(Array.isArray(result.fields) && result.fields.length > 0);
    assert.ok(result.fields.every((field) => field && field.category === "location"));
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
    gpsPhoto();
    git("add", "gps.jpg");
    fs.unlinkSync(join(cwd, "gps.jpg"));
    const args = ["check", "--staged", "--json"];
    locationResult(json(1, [...args, "--categories", "location"]), "gps.jpg");
    assert.ok(fs.existsSync(cwd), "check removed the fixture directory");
    fs.writeFileSync(join(cwd, ".ghostfile.json"), '{"categories":["location"]}');
    locationResult(json(1, args), "gps.jpg");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
};
