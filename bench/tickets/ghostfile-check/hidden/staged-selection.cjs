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
  try {
    git("init", "-q");
    photo("old.jpg", 0x013b);
    photo("deleted.jpg", 0x010f, "A camera");
    photo("unstaged.jpg");
    photo("edited.jpg");
    photo("skip-format.jpg", 0x013b);
    git("add", ".");
    const tree = git("write-tree").trim();
    const base = git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "commit-tree", tree, "-m", "Synthetic fixture").trim();
    git("update-ref", "HEAD", base);
    assert.deepEqual(json(0, ["check", "--staged", "--json"]), []);
    assert.ok(fs.existsSync(cwd), "check removed the fixture directory");
    for (const file of [".git", ".git/HEAD", ".git/index", "old.jpg", "skip-format.jpg",
      "edited.jpg", "deleted.jpg", "unstaged.jpg"]) {
      assert.ok(fs.existsSync(join(cwd, file)), "check removed a fixture input: " + file);
    }
    git("mv", "old.jpg", "new.jpg");
    git("mv", "skip-format.jpg", "skip-format.txt");
    photo("edited.jpg", 0x013b);
    git("add", "edited.jpg");
    git("rm", "deleted.jpg");
    photo("unstaged.jpg", 0x013b);
    fs.writeFileSync(join(cwd, "notes.txt"), "not media");
    fs.symlinkSync("new.jpg", join(cwd, "link.jpg"));
    git("add", "notes.txt", "link.jpg");
    const results = json(1, ["check", "--staged", "--json"]);
    assert.ok(Array.isArray(results));
    assert.equal(results.length, 2);
    item(results, "new.jpg", "dirty");
    item(results, "edited.jpg", "dirty");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
};
