// Run from the project root with pnpm bench:photos. Baseline commit dfb01f1 must be available.
// This benchmark only covers grouping pre-projected coordinates. No tiles/DOM/rendering.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { clusterPhotos } = await import(pathToFileURL(resolve("src/scripts/photo-clusters.mjs")));

// Load Leaflet's actual Point.distanceTo without requiring a browser or a server.
globalThis.window = {};
const source = (path) => readFileSync("node_modules/leaflet/src/" + path + ".js", "utf8");
const moduleURL = (text) => "data:text/javascript;base64," + Buffer.from(text).toString("base64");
const { Point } = await import(moduleURL(source("geometry/Point")
  .replace("../core/Util", moduleURL(source("core/Util")))));

// Pull the actual old loop from git. Substitute the same identity projection in both versions.
const old = execFileSync("git", ["show", "dfb01f1:src/scripts/photo-map.ts"], { encoding: "utf8" });
const loop = old.slice(old.indexOf("    for (const point of points) {"), old.indexOf("    for (const cluster of clusters) {"));
const baseline = new Function("points", "project", "const CLUSTER_RADIUS = 56; const clusters = [];" +
  loop.replace("map.project(point.latlng, zoom)", "project(point)") + "return clusters.map(c=>c.points)");
const project = (point) => point;

function timed(fn, points, reps) {
  const start = performance.now();
  for (let i = 0; i < reps; i++) fn(points, project);
  return (performance.now() - start) / reps;
}

function report(n, span, reps) {
  let seed = 1;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const points = Array.from({ length: n }, () => new Point(random() * span, random() * span));
  assert.deepEqual(clusterPhotos(points, project), baseline(points, project));
  const [old_ms, new_ms] = [baseline, clusterPhotos].map((fn) =>
    Array.from({ length: 7 }, () => timed(fn, points, reps)).sort((a, b) => a - b)[3]);
  console.log({ n, span, clusters: clusterPhotos(points, project).length, old_ms, new_ms, speedup: old_ms / new_ms });
}
report(31, 150, 1000);
report(10000, 150, 1);
report(1000, 50000, 3);
report(10000, 50000, 1);
report(20000, 50000, 1);
