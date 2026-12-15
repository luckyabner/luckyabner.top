// Both builds run in temporary directories with the same dependencies and offline data.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { JSDOM } from "jsdom";

const cwd = await mkdtemp(join(tmpdir(), "cyberhome-html-"));
const baseline = "dfb01f1";
const files = ["src", "scripts/lib", "astro.config.mjs", "tsconfig.json", "wrangler.jsonc"];

async function measure(version) {
  if (version === baseline) {
    const input = execFileSync("git", ["archive", version, ...files], { maxBuffer: 16 * 1024 * 1024 });
    execFileSync("tar", ["-xf", "-"], { input, cwd });
  } else {
    for (const dir of ["src", "scripts", ".astro", "dist"]) await rm(join(cwd, dir), { recursive: true, force: true });
    for (const file of files) await cp(file, join(cwd, file), { recursive: true });
  }
  execFileSync(process.execPath, ["--import", new URL("./offline.mjs", import.meta.url).href,
    "node_modules/astro/astro.js", "build"], {
    cwd, env: { PATH: process.env.PATH, HOME: cwd, ASTRO_TELEMETRY_DISABLED: "1" },
  });
  const html = await readFile(join(cwd, "dist/index.html"));
  const page = JSDOM.fragment(html.toString());
  assert.equal(page.querySelectorAll(".gh-week button").length, 365);
  assert.equal(page.querySelectorAll(".douban-title").length, 6);
  return { version, htmlBytes: html.length, gzipBytes: gzipSync(html).length };
}

try {
  await symlink(resolve("public"), join(cwd, "public"), "dir");
  for (const file of ["package.json", "pnpm-lock.yaml"]) await cp(file, join(cwd, file));
  execFileSync("pnpm", ["install", "--offline", "--frozen-lockfile", "--ignore-scripts"], { cwd });
  console.table([await measure(baseline), await measure("current")]);
} finally {
  await rm(cwd, { recursive: true, force: true });
}
