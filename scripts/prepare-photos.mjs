import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, mkdtemp, copyFile } from "node:fs/promises";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import sharpPackage from "sharp/package.json" with { type: "json" };
import { CATALOG_PATH, META_PATH, applyMetadata, assertCatalog, hasCurrentPhotoFiles, readJson, withPhotoWrite, writeJsonIfChanged } from "./lib/photo-catalog.mjs";

const RECIPE = JSON.stringify({ version: 3, sharp: sharpPackage.version, thumbnailWidth: 960, maxEdge: 2560, thumbnailQuality: 80, largeQuality: 88, colourspace: "srgb", largeExif: "selected-camera-settings" });
const SUPPORTED = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const hash = (value) => createHash("sha256").update(value).digest("hex");

async function collectImages(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collectImages(path));
    else if (entry.isFile() && SUPPORTED.has(extname(entry.name).toLowerCase())) files.push(path);
    // Symlinks are deliberately not followed outside the export directory.
  }
  return files.sort();
}

function filenameStamp(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

function photoFileBase(photo, stamp) {
  return `${stamp}_${String(photo.sequence).padStart(4, "0")}-${photo.fingerprint.slice(0, 8)}`;
}

async function makeVariants(sharp, buffer, base, temporary, selectedExif, sourceMetadata) {
  if (sourceMetadata.pages > 1) throw new Error("Animated or multi-page images are not supported; export a single JPEG.");
  const { width, height } = sourceMetadata.autoOrient;
  if (!width || !height) throw new Error("Image dimensions could not be read.");

  async function render(role, maxWidth, quality) {
    const name = `${base}-${role}.webp`;
    const image = sharp(buffer).rotate().toColourspace("srgb")
      .resize({ width: maxWidth, height: 2560, fit: "inside", withoutEnlargement: true });
    if (role === "large" && selectedExif) image.withExif(selectedExif);
    const info = await image.webp({ quality }).toFile(join(temporary, name));
    return { src: `/photos/${name}`, width: info.width, height: info.height, bytes: info.size };
  }
  const thumbnail = await render("thumb", 960, 80);
  const large = await render("large", 2560, 88);
  const sample = await sharp(buffer).rotate().toColourspace("srgb").resize(32, 32, { fit: "inside" }).png().toBuffer();
  const { dominant } = await sharp(sample).stats();
  const placeholder = `#${[dominant.r, dominant.g, dominant.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  return { width, height, placeholder, thumbnails: [thumbnail], large };
}

export async function preparePhotos({ root = fileURLToPath(new URL("../", import.meta.url)), now = () => new Date(), log = console } = {}) {
  return withPhotoWrite(root, ({ catalog, overrides }) => prepare(root, now, log, catalog, overrides), true);
}

async function prepare(root, now, log, catalog, overrides) {
  const input = join(root, ".photos-local/inbox");
  const cache = join(root, ".photos-local/cache");
  const output = join(root, "public/photos");
  const cachePath = join(cache, "sources.json");
  // A missing or corrupt local index just costs one full rehash. Bind each
  // entry to the recipe and the *published* digest, never to a path alone.
  const [index, files, outputs] = await Promise.all([
    readJson(cachePath, null).catch(() => null),
    mkdir(input, { recursive: true }).then(() => collectImages(input)),
    mkdir(output, { recursive: true }).then(() => readdir(output)),
  ]);
  const signatures = {};
  const sizes = new Map();
  const photos = new Map(catalog.photos.map((photo) => [photo.source, photo]));
  for (const name of outputs) {
    if (!name.endsWith(".webp")) continue;
    const file = lstatSync(join(output, name));
    if (file.isFile()) sizes.set(`/photos/${name}`, file.size);
  }
  async function publish(temporary, photo) {
    for (const variant of [...photo.thumbnails, photo.large]) {
      const name = basename(variant.src);
      await rename(join(temporary, name), join(output, name));
      sizes.set(variant.src, variant.bytes);
    }
    photos.set(photo.source, photo);
  }
  let nextSequence = catalog.photos.reduce((max, photo) => Math.max(max, photo.sequence), 0) + 1;
  const result = { added: 0, updated: 0, migrated: 0, archived: 0, unchanged: 0, failed: 0, inputBytes: 0, outputBytes: 0, totalBytes: 0 };
  const inputSources = new Set();

  if (!index) await mkdir(cache, { recursive: true });
  for (const path of files) {
    const source = relative(input, path).split(sep).join("/");
    inputSources.add(source);
    const previous = photos.get(source);
    let temporary;
    try {
      const file = lstatSync(path, { bigint: true });
      if (!file.isFile()) throw new Error("Not a regular photo file");
      const { dev, ino, size, mtimeNs, ctimeNs } = file;
      const signature = [dev, ino, size, mtimeNs, ctimeNs].join(":");
      const current = previous && hasCurrentPhotoFiles(previous)
        && [...previous.thumbnails, previous.large].every((v) => sizes.get(v.src) === v.bytes);
      let buffer, fingerprint = previous?.fingerprint;
      if (!current || index?.recipe !== RECIPE || index.files?.[source] !== `${signature}:${fingerprint}`) {
        buffer = await readFile(path);
        fingerprint = createHash("sha256").update(buffer).update(RECIPE).digest("hex");
      }
      signatures[source] = `${signature}:${fingerprint}`;
      if (current && fingerprint === previous.fingerprint) {
        result.unchanged++;
        continue;
      }

      const id = previous?.id || hash(source).slice(0, 16);
      // Keep native image codecs off the unchanged-import path, including CLI startup.
      const { default: sharp } = await import("sharp");
      const { readPhotoExif, writablePhotoExif } = await import("./lib/photo-exif.mjs");
      const metadata = await sharp(buffer).metadata();
      const { capturedAt, stamp, exif } = await readPhotoExif(metadata.exif, log, source);
      const importedAt = previous?.importedAt || now().toISOString();
      const sequence = previous?.sequence || nextSequence;
      temporary = await mkdtemp(join(cache, "prepare-"));
      const base = photoFileBase({ sequence, fingerprint }, stamp || filenameStamp(new Date(importedAt)));
      const variants = await makeVariants(sharp, buffer, base, temporary, writablePhotoExif(exif), metadata);
      const photo = applyMetadata({
        id, source, fingerprint, sequence,
        importedAt, capturedAt, exif, sourceBytes: buffer.length, ...variants,
      }, overrides);
      assertCatalog({ version: 1, photos: [photo] });

      // All variants are complete before replacing any published reference.
      await publish(temporary, photo);
      if (previous) result.updated++;
      else { result.added++; nextSequence++; }
      result.inputBytes += buffer.length;
      result.outputBytes += variants.thumbnails.reduce((sum, v) => sum + v.bytes, variants.large.bytes);
      log.info(`${previous ? "Updated" : "Added"}: ${source}`);
    } catch (error) {
      delete signatures[source];
      result.failed++;
      log.error(`${source}: ${error.message} (previous published version preserved)`);
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true });
    }
  }

  // Archived originals need no re-encoding: retain the existing 960px variant
  // and large image, copying both to readable names before retiring old files.
  for (const previous of catalog.photos) {
    if (inputSources.has(previous.source) || hasCurrentPhotoFiles(previous)) continue;
    let temporary;
    try {
      temporary = await mkdtemp(join(cache, "migrate-"));
      const thumbnail = previous.thumbnails.filter((v) => v.width <= 960).at(-1) || previous.thumbnails[0];
      const base = photoFileBase(previous, filenameStamp(new Date(previous.capturedAt || previous.importedAt)));
      const migrated = { ...previous, thumbnails: [{ ...thumbnail, src: `/photos/${base}-thumb.webp` }], large: { ...previous.large, src: `/photos/${base}-large.webp` } };
      assertCatalog({ version: 1, photos: [migrated] });
      for (const [from, to] of [[thumbnail, migrated.thumbnails[0]], [previous.large, migrated.large]]) {
        await copyFile(join(root, "public", from.src.slice(1)), join(temporary, basename(to.src)));
      }
      await publish(temporary, migrated);
      result.migrated++;
    } catch (error) {
      result.failed++;
      log.error(`${previous.source}: migration failed (${error.message}); previous published version preserved.`);
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true });
    }
  }

  // Missing local exports are archived originals, not deletion instructions.
  const prepared = [...photos.values()].map((photo) => applyMetadata(photo, overrides))
    .sort((a, b) => b.takenAt.localeCompare(a.takenAt) || a.id.localeCompare(b.id));
  const nextCatalog = { version: 1, photos: prepared };
  if (!prepared.length || !isDeepStrictEqual(catalog, nextCatalog)) {
    assertCatalog(nextCatalog);
    await writeJsonIfChanged(join(root, CATALOG_PATH), nextCatalog);
  }
  const nextIndex = { recipe: RECIPE, files: signatures };
  if (!isDeepStrictEqual(index, nextIndex)) await writeJsonIfChanged(cachePath, nextIndex);

  // Only retire known generated files after the complete catalog is committed.
  // Move them to a recoverable local backup, never remove source exports.
  const referenced = new Set(prepared.flatMap((photo) => [...photo.thumbnails, photo.large].map((v) => v.src)));
  const existingSuperseded = catalog.photos.flatMap((photo) => [...photo.thumbnails, photo.large].map((v) => v.src))
    .filter((src) => !referenced.has(src) && sizes.has(src));
  if (existingSuperseded.length) {
    const archiveRoot = join(root, ".photos-local/previous-exports");
    await mkdir(archiveRoot, { recursive: true });
    const archive = await mkdtemp(join(archiveRoot, `${new Date().toISOString().replace(/[:.]/g, "-")}-`));
    for (const src of existingSuperseded) {
      await rename(join(root, "public", src.slice(1)), join(archive, basename(src)));
      sizes.delete(src);
      result.archived++;
    }
    log.info(`Moved ${result.archived} superseded generated images to ${archive}`);
  }
  for (const photo of prepared) {
    if (!photo.capturedAt && !overrides[photo.source]?.date) log.warn(`${photo.source}: no capture date; using first import date. Override it in ${META_PATH}.`);
    if (!overrides[photo.source]?.description && !overrides[photo.source]?.title) log.warn(`${photo.source}: add a description in ${META_PATH} for meaningful alternative text.`);
  }
  for (const source of Object.keys(overrides)) {
    if (!photos.has(source)) log.warn(`Metadata has no matching imported photo: ${source}`);
  }
  for (const size of sizes.values()) result.totalBytes += size;
  const mib = (value) => `${(value / 1024 / 1024).toFixed(2)} MiB`;
  log.info(`Photos: ${result.added} added, ${result.updated} updated, ${result.migrated} migrated, ${result.unchanged} unchanged, ${result.failed} failed.`);
  log.info(`Processed exports: ${mib(result.inputBytes)} → ${mib(result.outputBytes)} across all generated sizes. Publishing directory: ${mib(result.totalBytes)}.`);
  log.info(`Local exports are untouched. Each photo has one thumbnail and one large image; superseded outputs are backed up locally.`);
  return result;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const result = await preparePhotos();
    if (result.failed) process.exitCode = 1;
  } catch (error) {
    console.error(`Photo preparation failed: ${error.message}`);
    process.exitCode = 1;
  }
}
