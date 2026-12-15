const RADIUS = 56;
const CELL_SIZE = RADIUS * 4;
const cell = (v) => Math.floor(v / CELL_SIZE);
// Even at Leaflet zoom 19, a world spans fewer than 2^20 cells on each axis.
const key = (col, row) => col * 2 ** 20 + row;

function firstMatch(covers, x, y, best) {
  if (!covers) return best;
  for (const cover of covers) {
    if (cover.index >= best) break;
    if ((x - cover.x) ** 2 + (y - cover.y) ** 2 < RADIUS ** 2) return cover.index;
  }
  return best;
}

/**
 * @template T
 * @param {T[]} points Newest photos first.
 * @param {(point: T) => {x: number, y: number}} project
 * @returns {T[][]}
 */
export function clusterPhotos(points, project) {
  const groups = [];
  const covers = [];
  const cells = new Map();
  for (const point of points) {
    const { x, y } = project(point);
    // Small or tightly grouped galleries need no spatial index.
    let first = firstMatch(covers, x, y, groups.length);
    if (first === groups.length && cells.size) {
      // The first cover wins, even when several cells overlap the search radius.
      for (let col = cell(x - RADIUS); col <= cell(x + RADIUS); col++) {
        for (let row = cell(y - RADIUS); row <= cell(y + RADIUS); row++) {
          first = firstMatch(cells.get(key(col, row)), x, y, first);
        }
      }
    }
    if (first === groups.length) {
      const cover = { x, y, index: first };
      groups.push([]);
      if (covers.length < 16) covers.push(cover);
      else {
        const id = key(cell(x), cell(y));
        if (!cells.has(id)) cells.set(id, []);
        cells.get(id).push(cover);
      }
    }
    groups[first].push(point);
  }
  return groups;
}
