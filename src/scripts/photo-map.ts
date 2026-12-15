import { clusterPhotos } from "./photo-clusters.mjs";
import { createBaseMap, L } from "./photo-map-base";

interface Point {
  link: HTMLAnchorElement;
  latlng: L.LatLng;
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

// Photo markers: the newest photo in each group is the cover. Nearby photos
// merge by screen distance; clicking zooms in until they separate, then opens
// the group in the lightbox.
export function mountPhotoMap(container: HTMLElement, links: HTMLAnchorElement[], open: (group: HTMLAnchorElement[], marker?: HTMLElement) => void) {
  const points: Point[] = links.flatMap((link) => {
    if (!link.dataset.photoLat?.trim() || !link.dataset.photoLng?.trim()) return [];
    const lat = Number(link.dataset.photoLat);
    const lng = Number(link.dataset.photoLng);
    return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [{ link, latlng: L.latLng(lat, lng) }] : [];
  });
  const { map, dispose } = createBaseMap(container, { minZoom: 2 });
  const layer = L.layerGroup().addTo(map);
  if (points.length) map.fitBounds(L.latLngBounds(points.map((point) => point.latlng)), { padding: [56, 56], maxZoom: 13 });
  else map.setView([30, 110], 3);

  function render() {
    layer.clearLayers();
    const zoom = map.getZoom();
    const clusters = clusterPhotos(points, (point) => map.project(point.latlng, zoom));
    for (const group of clusters) {
      const cover = group[0].link;
      const count = group.length;
      const thumbnail = cover.querySelector("img");
      const bounds = L.latLngBounds(group.map((point) => point.latlng));
      const names = [...new Set(group.map((point) => point.link.dataset.photoLocation).filter(Boolean))];
      const label = `${count} photo${count > 1 ? "s" : ""}${names.length ? ` — ${names.slice(0, 3).join(", ")}${names.length > 3 ? "…" : ""}` : ""}`;
      const marker = L.marker(bounds.getCenter(), {
        title: label,
        riseOnHover: true,
        icon: L.divIcon({
          className: "photo-pin",
          iconSize: [52, 52],
          html: `<span class="photo-pin-image" style="--photo-color:${escapeHtml(cover.style.getPropertyValue("--photo-color"))}"><img src="${escapeHtml(thumbnail?.currentSrc || thumbnail?.src || "")}" alt="" decoding="async" /></span>${count > 1 ? `<span class="photo-pin-count">${count}</span>` : ""}`,
        }),
      });
      marker.on("add", () => {
        marker.getElement()?.setAttribute("aria-label", label);
      });
      marker.on("keydown", ({ originalEvent }) => {
        if (originalEvent.key !== "Enter" && originalEvent.key !== " ") return;
        originalEvent.preventDefault();
        if (!originalEvent.repeat) marker.fire("click");
      });
      marker.on("click", () => {
        const spread = !bounds.getNorthEast().equals(bounds.getSouthWest());
        // Leaflet getBoundsZoom takes total padding; flyToBounds takes per-side padding.
        const padding = L.point(96, 96);
        if (spread && map.getBoundsZoom(bounds, false, padding.multiplyBy(2)) > zoom) {
          map.flyToBounds(bounds, { padding, animate: !matchMedia("(prefers-reduced-motion: reduce)").matches, duration: 0.6 });
        } else {
          open(group.map((point) => point.link), marker.getElement());
        }
      });
      layer.addLayer(marker);
    }
  }

  map.on("zoomend", render);
  render();
  return {
    resize: () => map.invalidateSize(),
    dispose,
  };
}
