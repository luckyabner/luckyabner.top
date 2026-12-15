import catalog from "../data/photos.json";
import { formatPhotoEquipment, formatPhotoSettings } from "./photo-exif.mjs";

interface PhotoVariant {
  src: string;
  width: number;
  height: number;
}

// Only fields used by the two public galleries. Keep the catalog server-side.
export interface Photo {
  id: string;
  takenAt: string;
  title: string;
  alt: string;
  published: boolean;
  placeholder: string;
  thumbnails: PhotoVariant[];
  large: PhotoVariant;
  location?: { lat: number; lng: number; name?: string };
  exif?: Partial<
    Record<"make" | "model" | "lensMake" | "lensModel" | "dateTimeOriginal", string> &
    Record<"exposureTime" | "aperture" | "iso" | "focalLength" | "focalLength35mm", number>
  >;
}

export const publishedPhotos = (catalog.photos as Photo[])
  .filter((photo) => photo.published)
  .sort((a, b) => Date.parse(b.takenAt) - Date.parse(a.takenAt) || a.id.localeCompare(b.id));

export function photoSrcset(variants: PhotoVariant[]) {
  // Prefer the last (higher-quality large) variant when widths coincide.
  return [...new Map(variants.map((variant) => [variant.width, variant])).values()]
    .sort((a, b) => a.width - b.width)
    .map(({ src, width }) => `${src} ${width}w`).join(", ");
}

export function photoLinkAttributes({ large, thumbnails, title, location, exif }: Photo) {
  return {
    href: large.src,
    "data-astro-reload": true,
    "data-astro-prefetch": "false",
    "data-pswp-width": large.width,
    "data-pswp-height": large.height,
    "data-pswp-srcset": photoSrcset([...thumbnails, large]),
    "data-cropped": "true",
    "data-photo-title": title,
    "data-photo-location": location?.name,
    "data-photo-settings": formatPhotoSettings(exif),
    "data-photo-equipment": formatPhotoEquipment(exif),
  };
}
