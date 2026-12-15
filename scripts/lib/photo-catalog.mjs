import { readFile, readdir, writeFile, rename, mkdir, access, lstat, rmdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { roundCoordinate } from "../../src/lib/photo-coordinates.mjs";
import { PHOTO_EXIF_FIELDS } from "../../src/lib/photo-exif.mjs";

export const CATALOG_PATH = "src/data/photos.json";
export const META_PATH = "src/data/photos.meta.json";
export const IMAGE_PATH = /^\/photos\/\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_\d{4,}-[a-f0-9]{8}-(?:thumb|large)\.webp$/;
const LEGACY_IMAGE_PATH = /^\/photos\/[a-f0-9]{16}-[a-f0-9]{16}-(?:w\d+|large)\.webp$/;

export function hasCurrentPhotoFiles(photo) {
  return photo.thumbnails.length === 1 && IMAGE_PATH.test(photo.large.src);
}

export async function exists(path) {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" && fallback !== undefined) return fallback;
    throw new Error(`Cannot read ${path}: ${error.message}`, { cause: error });
  }
}

export async function writeJsonIfChanged(path, value) {
  const content = `${JSON.stringify(value, null, 2)}\n`;
  if (await exists(path) && await readFile(path, "utf8") === content) return false;
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, content, { flag: "wx" });
    await rename(temporary, path);
  } catch (error) {
    if (error.code !== "EEXIST") await rm(temporary, { force: true });
    throw error;
  }
  return true;
}

export function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return false;
  const date = new Date(value);
  if (!Number.isFinite(+date) || value.slice(11, 13) === "24") return false;
  const day = value.slice(0, 10);
  return new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
}

export function validateOverrides(overrides) {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    throw new Error("Photo metadata must be an object keyed by the relative export filename.");
  }
  for (const [source, values] of Object.entries(overrides)) {
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error(`Invalid metadata for ${source}`);
    for (const key of Object.keys(values)) {
      if (!["title", "description", "date", "published", "location"].includes(key)) throw new Error(`Unknown photo metadata field: ${source}.${key}`);
    }
    for (const key of ["title", "description"]) {
      if (values[key] !== undefined && typeof values[key] !== "string") throw new Error(`${source}.${key} must be text`);
    }
    if (values.published !== undefined && typeof values.published !== "boolean") throw new Error(`${source}.published must be true or false`);
    if (values.date !== undefined && !validDate(values.date)) throw new Error(`${source}.date must be a valid ISO date (YYYY-MM-DD or a timestamp with timezone)`);
    if (values.location !== undefined) assertLocation(values.location, `${source}.location`);
  }
}

// Manually tagged WGS-84 coordinates, rounded to about 10 m on save.
export function assertLocation(location, label, rounded = true) {
  if (!location || typeof location !== "object" || Array.isArray(location)) throw new Error(`${label} must be an object with lat and lng`);
  for (const key of Object.keys(location)) {
    if (!["lat", "lng", "name"].includes(key)) throw new Error(`Unknown location field: ${label}.${key}`);
  }
  const { lat, lng, name } = location;
  if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90) throw new Error(`${label}.lat must be a number between -90 and 90`);
  if (typeof lng !== "number" || !Number.isFinite(lng) || lng < -180 || lng > 180) throw new Error(`${label}.lng must be a number between -180 and 180`);
  if (rounded && (roundCoordinate(lat) !== lat || roundCoordinate(lng) !== lng)) throw new Error(`${label} coordinates must have at most 4 decimal places`);
  if (name !== undefined && (typeof name !== "string" || !name.trim() || name.length > 80)) throw new Error(`${label}.name must be non-empty text up to 80 characters`);
}

export function applyMetadata(photo, overrides) {
  const meta = overrides[photo.source] ?? {};
  const takenAt = meta.date ? new Date(meta.date).toISOString() : photo.capturedAt || photo.importedAt;
  const { location: _previousLocation, ...rest } = photo;
  const title = meta.title?.trim() ?? "";
  const prepared = {
    ...rest,
    takenAt,
    title,
    alt: meta.description?.trim() || title || `Photo ${photo.sequence}, ${takenAt.slice(0, 10)}`,
    published: meta.published ?? true,
  };
  if (meta.location) {
    const name = meta.location.name?.trim();
    prepared.location = { lat: meta.location.lat, lng: meta.location.lng, ...(name ? { name } : {}) };
  }
  return prepared;
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

export function assertCatalog(catalog) {
  if (catalog?.version !== 1 || !Array.isArray(catalog.photos)) throw new Error("Unsupported photo catalog; expected version 1 and a photos array.");
  const ids = new Set();
  const sources = new Set();
  const sequences = new Set();
  for (const photo of catalog.photos) {
    const label = photo?.source || photo?.id || "unknown photo";
    if (typeof photo?.id !== "string" || !/^[a-f0-9]{16}$/.test(photo.id) || ids.has(photo.id)) throw new Error(`Invalid or duplicate photo ID: ${label}`);
    if (typeof photo.source !== "string" || sources.has(photo.source) || /[\\\0]|^[a-z]:/i.test(photo.source) || photo.source.split("/").some((part) => !part || part === "." || part === "..")) throw new Error(`Invalid or duplicate photo source: ${label}`);
    if (!positiveInteger(photo.sequence) || sequences.has(photo.sequence)) throw new Error(`Invalid or duplicate photo sequence: ${label}`);
    if (typeof photo.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(photo.fingerprint)) throw new Error(`Invalid fingerprint: ${label}`);
    if (![photo.importedAt, photo.takenAt].every(validDate) || photo.capturedAt !== null && !validDate(photo.capturedAt)) throw new Error(`Invalid date: ${label}`);
    if (typeof photo.title !== "string" || typeof photo.alt !== "string" || !photo.alt.trim() || typeof photo.published !== "boolean") throw new Error(`Missing photo text or publication state: ${label}`);
    if (photo.exif !== undefined) {
      if (!photo.exif || typeof photo.exif !== "object" || Array.isArray(photo.exif)) throw new Error(`Invalid camera settings: ${label}`);
      for (const [key, value] of Object.entries(photo.exif)) {
        if (key !== "dateTimeOriginal" && !Object.hasOwn(PHOTO_EXIF_FIELDS, key)) throw new Error(`Unexpected camera settings field: ${key}`);
        const text = ["make", "model", "lensMake", "lensModel", "dateTimeOriginal"].includes(key);
        if (text ? typeof value !== "string" || value.length > 160 : typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new Error(`Invalid camera setting: ${key}`);
      }
    }
    if (photo.location !== undefined) assertLocation(photo.location, `${label} location`);
    if (!/^#[a-f0-9]{6}$/.test(photo.placeholder)) throw new Error(`Invalid placeholder color: ${label}`);
    if (![photo.width, photo.height, photo.sourceBytes].every(positiveInteger)) throw new Error(`Invalid source dimensions or size: ${label}`);
    if (!Array.isArray(photo.thumbnails) || !photo.thumbnails.length || photo.thumbnails.length > 3) throw new Error(`Missing thumbnails: ${label}`);
    const legacy = LEGACY_IMAGE_PATH.test(photo.large?.src);
    if (!legacy && photo.thumbnails.length !== 1) throw new Error(`Expected exactly one thumbnail: ${label}`);
    const variants = [...photo.thumbnails, photo.large];
    for (const variant of variants) {
      const validPath = typeof variant?.src === "string" && (legacy
        ? LEGACY_IMAGE_PATH.test(variant.src) && variant.src.startsWith(`/photos/${photo.id}-${photo.fingerprint.slice(0, 16)}-`)
        : IMAGE_PATH.test(variant.src) && variant.src.includes(`_${String(photo.sequence).padStart(4, "0")}-${photo.fingerprint.slice(0, 8)}-`));
      if (!validPath || ![variant.width, variant.height, variant.bytes].every(positiveInteger)) throw new Error(`Invalid image variant: ${label}`);
    }
    if (!legacy && (photo.thumbnails[0].width > 960 || photo.thumbnails[0].height > 2560 || !photo.thumbnails[0].src.endsWith("-thumb.webp") || !photo.large.src.endsWith("-large.webp") || photo.thumbnails[0].src.replace(/-thumb\.webp$/, "") !== photo.large.src.replace(/-large\.webp$/, ""))) throw new Error(`Invalid thumbnail/large pair: ${label}`);
    if (photo.large.width > 2560 || photo.large.height > 2560) throw new Error(`Large image exceeds 2560px: ${label}`);
    if (photo.thumbnails.some((v, i, list) => i > 0 && v.width <= list[i - 1].width)) throw new Error(`Thumbnail widths must be unique and ascending: ${label}`);
    ids.add(photo.id);
    sources.add(photo.source);
    sequences.add(photo.sequence);
  }
}

async function readCatalog(root, allowNew) {
  const [catalog, overrides] = await Promise.all([
    readJson(join(root, CATALOG_PATH), allowNew ? { version: 1, photos: [] } : undefined),
    readJson(join(root, META_PATH), {}),
  ]);
  assertCatalog(catalog);
  validateOverrides(overrides);
  return { catalog, overrides };
}

// The CLI and development editor can run in different processes. Hold a single
// lock from the first catalog read through the final move or rollback.
export async function withPhotoWrite(root, update, allowNew = false) {
  const lock = join(root, ".photos-local/write.lock");
  await mkdir(dirname(lock), { recursive: true });
  try {
    await mkdir(lock);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(`Photo update in progress. Retry later or remove ${lock} if the writer exited unexpectedly.`);
  }
  try {
    return await update(await readCatalog(root, allowNew));
  } finally {
    await rmdir(lock);
  }
}

async function checkVariant(root, photo, variant) {
  const path = join(root, "public", variant.src.slice(1));
  const file = await lstat(path).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    throw new Error(`${variant.src} is missing (${photo.source}). Run pnpm photos:prepare to rebuild it, or delete that photo's entry from ${CATALOG_PATH} if it was removed on purpose.`);
  });
  if (!file.isFile() || file.size !== variant.bytes) throw new Error(`Image does not match the catalog: ${variant.src}`);
  // Read bytes once. libvips can reuse stale metadata when a path is overwritten.
  const { default: sharp } = await import("sharp");
  const metadata = await sharp(await readFile(path)).metadata();
  if (metadata.width !== variant.width || metadata.height !== variant.height || metadata.format !== "webp" || metadata.pages > 1) throw new Error(`Image does not match the catalog: ${variant.src}`);
  if (metadata.xmp || metadata.iptc || metadata.icc) throw new Error(`Private metadata found in published image: ${variant.src}`);
  if (metadata.exif) {
    if (variant !== photo.large) throw new Error(`Thumbnail must not contain EXIF: ${variant.src}`);
    const { assertPublishedExif } = await import("./photo-exif.mjs");
    await assertPublishedExif(metadata.exif);
  }
}

export async function checkCatalog(root) {
  const { catalog, overrides } = await readCatalog(root);
  let bytes = 0;
  const checked = new Set();
  for (const photo of catalog.photos) {
    if (!isDeepStrictEqual(applyMetadata(photo, overrides), photo)) {
      throw new Error(`Metadata changed for ${photo.source}; run pnpm photos:prepare before building.`);
    }
    // A bounded pair of header reads, even for galleries with thousands of photos.
    await Promise.all([...photo.thumbnails, photo.large].map(async (variant) => {
      if (checked.has(variant.src)) throw new Error(`Duplicate published file: ${variant.src}`);
      checked.add(variant.src);
      bytes += variant.bytes;
      await checkVariant(root, photo, variant);
    }));
  }
  // A stray original or an obsolete variant would otherwise ship with the site.
  const directory = join(root, "public/photos");
  if (await exists(directory)) {
    for (const name of await readdir(directory)) {
      if (name !== ".DS_Store" && !checked.has(`/photos/${name}`)) throw new Error(`Unlisted public photo file: ${name}`);
    }
  }
  return { photos: catalog.photos.length, published: catalog.photos.filter((p) => p.published).length, files: checked.size, bytes };
}
