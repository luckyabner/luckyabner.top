import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import sharp from "sharp";

test("standalone conversion never overwrites a prior WebP or unlinks a failed input", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "webp-test-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const run = (...flags) => spawnSync(process.execPath, [resolve("scripts/convert2webp.js"), ...flags], { cwd });
  assert.equal(run().status, 0);
  const dir = join(cwd, "src/images");
  await mkdir(dir, { recursive: true });
  const jpeg = await sharp({ create: { width: 4, height: 4, channels: 3, background: "blue" } }).jpeg().toBuffer();
  await writeFile(join(dir, "same.JPG"), jpeg);
  assert.equal(run().status, 0);
  const first = await readFile(join(dir, "same.webp"));
  assert.equal((await sharp(first).metadata()).format, "webp");
  await writeFile(join(dir, "new.jpg"), jpeg);
  await writeFile(join(dir, "broken.png"), "not a png");
  assert.equal(run("--delete-original").status, 1);
  assert.deepEqual((await readdir(dir)).sort(), ["broken.png", "new.webp", "same.JPG", "same.webp"]);
  assert.deepEqual(await readFile(join(dir, "same.webp")), first);
  assert.deepEqual(await readFile(join(dir, "same.JPG")), jpeg);
});
