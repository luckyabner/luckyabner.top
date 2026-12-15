import { dirname, join, relative } from "node:path";
import { lstat, mkdir, mkdtemp, realpath, rename, rm } from "node:fs/promises";
import { roundCoordinate } from "../../src/lib/photo-coordinates.mjs";
import { CATALOG_PATH, META_PATH, applyMetadata, assertCatalog, assertLocation, exists, withPhotoWrite, writeJsonIfChanged } from "./photo-catalog.mjs";

export const INBOX_DIR = ".photos-local/inbox";
export const DELETED_DIR = ".photos-local/deleted";

async function save(root, catalog, previous, overrides) {
  const next = { ...catalog, photos: catalog.photos.map((photo) => applyMetadata(photo, overrides)) };
  assertCatalog(next);
  const metaPath = join(root, META_PATH);
  const hadMetadata = await exists(metaPath);
  const changed = await writeJsonIfChanged(metaPath, overrides);
  try {
    await writeJsonIfChanged(join(root, CATALOG_PATH), next);
    return next;
  } catch (error) {
    if (changed && hadMetadata) await writeJsonIfChanged(metaPath, previous);
    if (changed && !hadMetadata) await rm(metaPath);
    throw error;
  }
}

export async function setPhotoLocations(root, updates) {
  if (!Array.isArray(updates) || !updates.length) throw new Error("Expected a non-empty list of location updates.");
  return withPhotoWrite(root, ({ catalog, overrides }) => {
    const sources = new Set(catalog.photos.map((photo) => photo.source));
    const next = { ...overrides };
    for (const update of updates) {
      const source = update?.source;
      if (!sources.has(source)) throw new Error(`Unknown photo: ${source}`);
      const { location: _previous, ...meta } = next[source] ?? {};
      if (update.location !== null) {
        const { lat, lng, name } = update.location ?? {};
        const label = typeof name === "string" ? name.trim() || undefined : name;
        assertLocation({ ...update.location, name: label }, `${source}.location`, false);
        meta.location = { lat: roundCoordinate(lat), lng: roundCoordinate(lng), ...(label && { name: label }) };
      }
      if (Object.keys(meta).length) next[source] = meta;
      else delete next[source];
    }
    return save(root, catalog, overrides, next);
  });
}

export async function deletePhotos(root, sources) {
  if (!Array.isArray(sources) || !sources.length) throw new Error("Expected a non-empty list of photos to delete.");
  return withPhotoWrite(root, async ({ catalog, overrides }) => {
    const photos = new Map(catalog.photos.map((photo) => [photo.source, photo]));
    const targets = [...new Set(sources)];
    for (const source of targets) if (!photos.has(source)) throw new Error(`Unknown photo: ${source}`);

    const dir = join(root, DELETED_DIR);
    await mkdir(dir, { recursive: true });
    const backup = await mkdtemp(join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-`));
    const base = await realpath(root);
    const moves = [];
    const exportMissing = [];
    const imagesMissing = [];
    const next = { ...overrides };

    async function stash(folder, name, missing) {
      const from = join(base, folder, name);
      if (!(await exists(from))) return missing.push(name);
      if (!(await lstat(from)).isFile() || await realpath(from) !== from) throw new Error(`Not a regular photo file: ${name}`);
      const to = join(backup, folder === INBOX_DIR ? "inbox" : folder, name);
      await mkdir(dirname(to), { recursive: true });
      await rename(from, to);
      moves.push({ from, to });
    }

    try {
      for (const source of targets) {
        const photo = photos.get(source);
        await stash(INBOX_DIR, source, exportMissing);
        for (const variant of [...photo.thumbnails, photo.large]) await stash("public", variant.src, imagesMissing);
        delete next[source];
        photos.delete(source);
      }
      const updated = await save(root, { ...catalog, photos: [...photos.values()] }, overrides, next);
      return {
        catalog: updated, removed: targets, exportMissing, imagesMissing,
        moved: moves.map(({ to }) => relative(root, to)),
        backup: moves.length ? relative(root, backup) : null,
      };
    } catch (error) {
      // Restore every file already moved if any later move or manifest write fails.
      for (const { from, to } of moves.reverse()) await rename(to, from);
      throw error;
    }
  });
}
