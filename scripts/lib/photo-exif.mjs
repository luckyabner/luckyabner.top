import exifr from "exifr";
import sharp from "sharp";
import { PHOTO_EXIF_FIELDS, selectPhotoExif } from "../../src/lib/photo-exif.mjs";

// Sharp exposes the TIFF block in JPEG, PNG and WebP, sometimes with an EXIF header.
function tiffBytes(exif) {
  return exif.subarray(0, 6).equals(Buffer.from("Exif\0\0")) ? exif.subarray(6) : exif;
}

function parseExif(exif, options) {
  if (exif) return exifr.parse(tiffBytes(exif), { reviveValues: false, ...options });
}

export async function readExifTags(buffer, options) {
  return parseExif((await sharp(buffer).metadata()).exif, options);
}

export async function readPhotoExif(exif, log, source) {
  const pick = [...Object.values(PHOTO_EXIF_FIELDS), "DateTimeOriginal", "CreateDate", "OffsetTimeOriginal", "OffsetTimeDigitized"];
  let raw;
  try { raw = await parseExif(exif, { pick }); }
  catch (error) { log.warn(`${source}: EXIF could not be read (${error.message}).`); }

  for (const [value, zone] of [[raw?.DateTimeOriginal, raw?.OffsetTimeOriginal], [raw?.CreateDate, raw?.OffsetTimeDigitized]]) {
    const match = typeof value === "string" && value.match(/^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
    if (!match) continue;
    const [, year, month, day, hour, minute, second] = match;
    const wallTime = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
    const utc = new Date(wallTime + "Z");
    if (!Number.isFinite(+utc) || !utc.toISOString().startsWith(wallTime)) continue;
    const date = new Date(wallTime + (/^[+-]\d{2}:\d{2}$/.test(zone) ? zone : ""));
    if (!Number.isFinite(+date)) continue;
    const stamp = `${year}-${month}-${day}_${hour}-${minute}-${second}`;
    return { capturedAt: date.toISOString(), stamp, exif: selectPhotoExif(raw, stamp) };
  }
  return { capturedAt: null, stamp: null, exif: selectPhotoExif(raw) };
}

export function writablePhotoExif(exif = {}) {
  const IFD0 = {};
  const IFD2 = {};
  for (const [key, tag] of [["make", "Make"], ["model", "Model"]]) if (exif[key]) IFD0[tag] = exif[key];
  for (const [key, tag] of [["lensMake", "LensMake"], ["lensModel", "LensModel"], ["dateTimeOriginal", "DateTimeOriginal"]]) if (exif[key]) IFD2[tag] = exif[key];
  for (const [key, tag] of [["aperture", "FNumber"], ["exposureTime", "ExposureTime"], ["focalLength", "FocalLength"]]) {
    if (exif[key]) IFD2[tag] = `${Math.round(exif[key] * 1000000)}/1000000`;
  }
  if (exif.iso) IFD2.ISOSpeedRatings = String(Math.round(exif.iso));
  if (exif.focalLength35mm) IFD2.FocalLengthIn35mmFilm = String(Math.round(exif.focalLength35mm));
  return Object.keys(IFD0).length || Object.keys(IFD2).length ? { IFD0, IFD2 } : null;
}

// libvips emits these structural fields when constructing a fresh EXIF block.
const PUBLISHED_TAGS = new Set([
  ...Object.values(PHOTO_EXIF_FIELDS), "DateTimeOriginal", "ExifVersion",
  "ComponentsConfiguration", "FlashpixVersion", "ColorSpace", "ExifImageWidth",
  "ExifImageHeight", "PixelXDimension", "PixelYDimension", "XResolution",
  "YResolution", "ResolutionUnit", "YCbCrPositioning", "Orientation", "ExifIFD",
]);

export async function assertPublishedExif(exif) {
  // The default parser silently skips private comments, maker notes and thumbnails.
  const blocks = await parseExif(exif, {
    makerNote: true, userComment: true, ifd1: true, interop: true,
    mergeOutput: false, silentErrors: false, sanitize: false,
  });
  if (!blocks) throw new Error("Cannot validate published EXIF");
  for (const [block, tags] of Object.entries(blocks)) {
    // Older exports contain a small JPEG preview. Check the nested image too.
    if (block === "ifd1") {
      const { ThumbnailOffset: start, ThumbnailLength: length } = tags;
      const tiff = tiffBytes(exif);
      if (Object.keys(tags).length !== 2 || !Number.isInteger(start) || start <= 0 || !(length > 0) || start + length !== tiff.length) {
        throw new Error("Unexpected EXIF field in published image: ifd1");
      }
      const preview = await sharp(tiff.subarray(start)).metadata();
      if (preview.format !== "jpeg" || preview.exif || preview.icc || preview.xmp || preview.iptc || preview.comments?.length) {
        throw new Error("Private metadata in embedded EXIF thumbnail");
      }
      continue;
    }
    const unexpected = ["ifd0", "exif"].includes(block) ? Object.keys(tags).find((key) => !PUBLISHED_TAGS.has(key)) : block;
    if (unexpected) throw new Error(`Unexpected EXIF field in published image: ${unexpected}`);
    if (tags.Orientation !== undefined && ![1, "Horizontal (normal)"].includes(tags.Orientation)) throw new Error("Published image contains stale EXIF rotation");
  }
}
