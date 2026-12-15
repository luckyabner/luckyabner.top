import assert from "node:assert/strict";
import test from "node:test";
import { clusterPhotos } from "../../src/scripts/photo-clusters.mjs";

const project = ([x, y]) => ({ x, y });

test("map clusters use a strict 56px radius and not the cell boundary", () => {
  assert.deepEqual(clusterPhotos([], project), []);
  const points = [[0, 0], [-1, -1], [55.99, 0], [56, 0], [50, 55], [1, 54]];
  assert.deepEqual(clusterPhotos(points, project), [
    [points[0], points[1], points[2], points[5]],
    [points[3], points[4]],
  ]);
});

test("the newest cover wins ties across neighboring cells, preserving gallery order", () => {
  // Fill the small-gallery path first. The nearest cell contains an older cover.
  const prefix = Array.from({ length: 20 }, (_, i) => [i * 100, -500]);
  const points = [[45, 50], [-45, 50], [-5, 50], [-45, 50], [0, 50]];
  assert.deepEqual(clusterPhotos([...prefix, ...points], project), [
    ...prefix.map((point) => [point]),
    [points[0], points[2], points[4]],
    [points[1], points[3]],
  ]);
});

test("dense and sparse maps match a full scan, with one projection per point", () => {
  for (const span of [30, 1500, 50000]) {
    let seed = 1;
    const coordinate = () => (seed = seed * 16807 % 2147483647) / 2147483647 * span;
    const points = Array.from({ length: 1000 }, () => [coordinate(), coordinate()]);
    const expected = [];
    for (const [x, y] of points) {
      const group = expected.find(([[a, b]]) => Math.hypot(x - a, y - b) < 56);
      if (group) group.push([x, y]);
      else expected.push([[x, y]]);
    }
    let count = 0;
    const actual = clusterPhotos(points, (point) => {
      count++;
      return project(point);
    });
    assert.equal(count, points.length);
    assert.deepEqual(actual, expected);
  }
});
