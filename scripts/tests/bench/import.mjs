// Run from the project root with pnpm bench:photos. Baseline commit dfb01f1 must be available.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const project = process.cwd();
const sharp = createRequire(join(project, "package.json"))("sharp");
const temp = await mkdtemp(join(tmpdir(), "photo-bench-"));
const root = join(temp, "fixture");
const input = join(root, ".photos-local/inbox");
const catalog = join(root, "src/data/photos.json");
const log = { info() {}, warn() {}, error(e) { throw new Error(e); } };
const count = 6, width = 6000, height = 4000;
const baseline = "dfb01f1";
const load = (dir) => import(pathToFileURL(join(dir, "scripts/prepare-photos.mjs")));
try {
  for (const file of ["scripts/prepare-photos.mjs", "scripts/lib/photo-catalog.mjs", "scripts/lib/photo-exif.mjs", "src/lib/photo-exif.mjs"]) {
    await mkdir(dirname(join(temp, file)), { recursive: true });
    await writeFile(join(temp, file), execFileSync("git", ["show", baseline + ":" + file]));
  }
  await symlink(join(project, "node_modules"), join(temp, "node_modules"), "dir");
  const { preparePhotos: previous } = await load(temp);
  const { preparePhotos: current } = await load(project);
  await mkdir(input, { recursive: true });
  const pixels = createHash("shake256", { outputLength: width * height * 3 }).update("synthetic-photo-v1").digest();
  const jpeg = await sharp(pixels, { raw: { width, height, channels: 3 } })
    .withExif({ IFD0: { Model: "Camera" }, IFD2: { DateTimeOriginal: "2026:10:10 16:15:22" } })
    .jpeg({ quality: 96 }).toBuffer();
  for (let i = 0; i < count; i++) await writeFile(join(input, "photo-" + i + ".jpg"), jpeg);
  console.log({ node: process.version, baseline, count, width, height, totalBytes: jpeg.length * count });
  assert.equal((await previous({ root, log })).added, count);
  const before = await readFile(catalog, "utf8");
  const results = { previous: [], current: [] };
  for (let i = 0; i < 22; i++) {
    const entries = Object.entries({ previous, current });
    if (i % 2) entries.reverse();
    for (const [name, run] of entries) {
      const t = performance.now();
      const res = await run({ root, log });
      const elapsed = performance.now() - t;
      assert.equal(res.unchanged, count);
      assert.equal(res.failed, 0);
      assert.equal(await readFile(catalog, "utf8"), before);
      if (i >= 2) results[name].push(elapsed);
    }
  }
  const median = (values) => {
    values.sort((a, b) => a - b);
    return (values[9] + values[10]) / 2;
  };
  const previousMs = median(results.previous), currentMs = median(results.current);
  console.log({ samples: 20, previousMs, currentMs, ratio: previousMs / currentMs });
} finally {
  await rm(temp, { recursive: true, force: true });
}
