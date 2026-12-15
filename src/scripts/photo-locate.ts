import { parseCoordinates, roundCoordinate as round } from "../lib/photo-coordinates.mjs";
import { createBaseMap, L } from "./photo-map-base";

type Point = { lat: number; lng: number };
type Location = Point & { name?: string };
type Place = Point & { name: string; address: string };

interface LocatePhoto {
  source: string;
  title: string;
  alt: string;
  takenAt: string;
  published: boolean;
  placeholder: string;
  thumbnail: string;
  large: string;
  location: Location | null;
}

interface Catalog {
  photos: LocatePhoto[];
  backup?: string;
  imagesMissing?: string[];
  exportMissing?: string[];
}

const ENDPOINT = "/__photos/location";
const key = (point: Point) => `${point.lat},${point.lng}`;
const count = (n: number) => `${n} photo${n === 1 ? "" : "s"}`;

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (response.status === 405) throw new Error("Restart pnpm dev to load the current photo editor.");
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || response.statusText);
  return body;
}

function initialize() {
  const root = document.querySelector<HTMLElement>("[data-locate]");
  if (!root || root.dataset.initialized) return;
  root.dataset.initialized = "true";
  const lifetime = new AbortController();
  document.addEventListener("astro:before-swap", () => lifetime.abort(), { once: true });
  const { signal } = lifetime;
  const status = root.querySelector<HTMLElement>("[data-locate-status]")!;
  void request<Catalog>(ENDPOINT, { signal })
    .then(catalog => {
      if (signal.aborted || !root.isConnected) return;
      if (!Array.isArray(catalog.photos)) throw new Error("Invalid photo catalog.");
      mount(root, catalog.photos, signal, status);
    })
    .catch((error) => {
      if (!signal.aborted) status.textContent = `Could not load photos: ${error.message}`;
    });
}

function mount(root: HTMLElement, photos: LocatePhoto[], signal: AbortSignal, status: HTMLElement) {
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const editor = $<HTMLFieldSetElement>("[data-locate-editor]");
  const list = $("[data-locate-list]");
  const rowTemplate = $<HTMLTemplateElement>("[data-locate-row]");
  const progress = $("[data-locate-progress]");
  const selectionText = $("[data-locate-selection]");
  const unlocatedOnly = $<HTMLInputElement>("[data-locate-unlocated]");
  const coordinates = $<HTMLInputElement>('[name="coordinates"]');
  const name = $<HTMLInputElement>('[name="name"]');
  const save = $<HTMLButtonElement>("[data-locate-save]");
  const reuse = $<HTMLButtonElement>("[data-locate-reuse]");
  const clear = $<HTMLButtonElement>("[data-locate-clear]");
  const remove = $<HTMLButtonElement>("[data-locate-delete]");
  const { map, dispose } = createBaseMap($("[data-locate-map]"), { center: [30, 110], zoom: 3 });
  signal.addEventListener("abort", dispose, { once: true });
  const markers = new Map<string, L.Marker>();
  const pendingMarker = L.marker([0, 0], {
    draggable: true, keyboard: false,
    icon: L.divIcon({ className: "locate-pending", html: "<span></span>", iconSize: [22, 22] }),
  });
  type Row = ReturnType<typeof makeRow>;
  let rows: Row[] = [];
  let selected: Row[] = [];
  let pending: Point | null = null;
  let lastSaved: Location | null = null;

  function updateControls() {
    selectionText.textContent = selected.length
      ? `${count(selected.length)} selected${pending ? "" : " — click the map or paste coordinates."}`
      : "Select photos on the left, then click the map or paste coordinates.";
    save.disabled = !selected.length || !pending;
    remove.disabled = !selected.length;
    clear.disabled = !selected.some(({ photo }) => photo.location);
    reuse.disabled = !lastSaved;
  }

  function setPending(point: Point | null, pan = false, typing = false) {
    pending = point && { lat: round(point.lat), lng: round(point.lng) };
    if (pending) {
      pendingMarker.setLatLng(pending).addTo(map);
      if (!typing) coordinates.value = `${pending.lat}, ${pending.lng}`;
      if (pan) map.setView(pending, Math.max(map.getZoom(), 12));
    } else {
      pendingMarker.remove();
    }
    updateControls();
  }

  function chooseLocation(location: Location) {
    setPending(location, true);
    name.value = location.name ?? "";
  }

  function makeRow(photo: LocatePhoto) {
    const item = rowTemplate.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
    const checkbox = item.querySelector("input")!;
    const thumb = item.querySelector("button")!;
    const row = { item, checkbox, photo };
    item.dataset.source = photo.source;
    thumb.addEventListener("click", () => openViewer(row));
    list.append(item);
    return row;
  }

  function select(group: Row[]) {
    for (const row of rows) row.checkbox.checked = false;
    for (const row of group) row.checkbox.checked = true;
    selectionChanged();
  }

  function filterRows() {
    for (const { item, checkbox, photo } of rows) item.hidden = unlocatedOnly.checked && !!photo.location && !checkbox.checked;
  }

  function selectionChanged() {
    filterRows();
    selected = [];
    const locations = new Set<string | null>();
    for (const row of rows) {
      const { location } = row.photo;
      if (!row.checkbox.checked) continue;
      selected.push(row);
      locations.add(location && key(location));
    }
    for (const [id, marker] of markers) marker.getElement()?.toggleAttribute("data-selected", locations.has(id));
    const shared = locations.size === 1 && selected[0].photo.location;
    if (shared) chooseLocation(shared);
    else updateControls();
  }

  // Reconcile the server's catalog without reloading thumbnails or resetting list scroll.
  function render(catalog: LocatePhoto[]) {
    const previous = new Map(rows.map((row) => [row.photo.source, row]));
    const groups = new Map<string, Row[]>();
    let located = 0;
    rows = catalog.map((photo) => {
      const row = previous.get(photo.source) ?? makeRow(photo);
      previous.delete(photo.source);
      row.photo = photo;
      const { item } = row;
      const { location, source } = photo;
      const title = item.querySelector<HTMLElement>("[data-title]")!;
      title.textContent = photo.title || source;
      title.title = source;
      item.querySelector("button")!.setAttribute("aria-label", `View large: ${title.textContent}`);
      const image = item.querySelector("img")!;
      if (image.getAttribute("src") !== photo.thumbnail) image.src = photo.thumbnail;
      image.style.background = photo.placeholder;
      item.dataset.located = String(!!location);
      const place = location ? location.name || key(location) : "no location";
      item.querySelector(".locate-item-meta")!.textContent =
        `${photo.takenAt.slice(0, 10)} · ${place}${photo.published ? "" : " · unpublished"}`;
      if (location) {
        located++;
        const id = key(location);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id)!.push(row);
      }
      return row;
    });
    for (const row of previous.values()) row.item.remove();
    progress.textContent = `${located} / ${rows.length} located`;
    for (const marker of markers.values()) marker.remove();
    markers.clear();
    for (const [id, group] of groups) {
      const location = group[0].photo.location!;
      const marker = L.marker(location, {
        title: `${location.name || id} (${group.length})`,
        icon: L.divIcon({ className: "locate-dot", html: "<span></span>", iconSize: [14, 14] }),
      }).addTo(map);
      marker.on("click", () => {
        if (editor.disabled) return;
        select(group);
      });
      markers.set(id, marker);
    }
    select([]);
  }

  async function write(action: "save" | "clear" | "delete") {
    if (editor.disabled || (action === "save" && !pending)) return;
    const affected = action === "clear" ? selected.filter(({ photo }) => photo.location) : selected;
    if (!affected.length) return;
    const sources = affected.map(({ photo }) => photo.source);
    const deleting = action === "delete";
    const label = count(sources.length);
    if (deleting) {
      const names = affected.map(({ photo }) => photo.title ? `${photo.title} (${photo.source})` : photo.source);
      if (!confirm(`Delete ${label}?\n\n${names.join("\n")}\n\n` +
        "The catalog entry and metadata are removed; the original export and the generated images are moved to .photos-local/deleted/.")) return;
    }
    const location = action === "save" ? { ...pending!, name: name.value.trim() || undefined } : null;
    cancelSearch();
    editor.disabled = true;
    status.textContent = deleting ? `Deleting ${label}…` : "Saving…";
    try {
      const body = await request<Catalog>(ENDPOINT, {
        method: deleting ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(deleting ? { sources } : { updates: sources.map((source) => ({ source, location })) }),
      });
      if (signal.aborted) return;
      render(body.photos);
      if (location) {
        lastSaved = location;
        reuse.disabled = false;
      }
      if (!deleting) {
        status.textContent = `Saved ${label} to src/data/photos.meta.json.`;
        return;
      }
      const notes: string[] = [];
      const missing = body.imagesMissing?.length ?? 0;
      if (body.backup) notes.push(`files moved to ${body.backup}`);
      if (missing) notes.push(`${missing} image file${missing > 1 ? "s were" : " was"} already missing`);
      if (body.exportMissing?.length) notes.push("the original export was already gone");
      status.textContent = `Deleted ${label} from the catalog${notes.length ? `; ${notes.join("; ")}` : ""}.`;
    } catch (error) {
      status.textContent = `Not ${deleting ? "deleted" : "saved"}: ${(error as Error).message}`;
    } finally {
      editor.disabled = false;
    }
  }

  function readCoordinates(commit: boolean) {
    const point = parseCoordinates(coordinates.value, map.getZoom() >= 5 ? map.getCenter() : null);
    setPending(point, commit, !commit);
    if (!commit) return;
    if (point?.swapped) status.textContent = `Looked like “lng, lat”; swapped to ${point.lat}, ${point.lng}.`;
    if (!point && coordinates.value.trim()) status.textContent = "Coordinates must be “lat, lng”, for example 30.2431, 120.15.";
  }
  coordinates.addEventListener("input", (event) => readCoordinates((event as InputEvent).inputType === "insertFromPaste"));
  coordinates.addEventListener("change", () => readCoordinates(true));
  pendingMarker.on("dragend", () => setPending(pendingMarker.getLatLng().wrap()));
  map.on("click", (event) => {
    if (!editor.disabled) setPending(event.latlng.wrap());
  });
  list.addEventListener("change", selectionChanged);
  unlocatedOnly.addEventListener("change", filterRows);
  $("[data-locate-select-none]").addEventListener("click", () => select([]));
  reuse.addEventListener("click", () => lastSaved && chooseLocation(lastSaved));
  clear.addEventListener("click", () => void write("clear"));
  remove.addEventListener("click", () => void write("delete"));
  $("[data-locate-form]").addEventListener("submit", (event) => {
    event.preventDefault();
    void write("save");
  });

  const query = $<HTMLInputElement>('[name="query"]');
  const searchButton = $<HTMLButtonElement>("[data-locate-search] button");
  const results = $("[data-locate-results]");
  const template = $<HTMLTemplateElement>("[data-locate-place]");
  let search: AbortController | undefined;
  function cancelSearch() {
    search?.abort();
    if (search) status.textContent = "";
    search = undefined;
    searchButton.disabled = false;
    results.hidden = true;
  }
  signal.addEventListener("abort", cancelSearch);
  query.addEventListener("input", cancelSearch);
  query.addEventListener("keydown", (event) => {
    if (event.key === "Escape") cancelSearch();
  });
  $("[data-locate-search]").addEventListener("submit", async (event) => {
    event.preventDefault();
    cancelSearch();
    const q = query.value.trim();
    if (!q || editor.disabled) return;
    search = new AbortController();
    const { signal } = search;
    searchButton.disabled = true;
    status.textContent = "Searching…";
    try {
      const { results: places } = await request<{ results: Place[] }>(`/__photos/geocode?${new URLSearchParams({ q })}`, { signal });
      if (signal.aborted) return;
      results.replaceChildren(...places.map((place) => {
        const item = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
        item.querySelector("[data-place]")!.textContent = place.name;
        const address = item.querySelector<HTMLElement>("[data-address]")!;
        address.textContent = address.title = place.address;
        item.querySelector("button")!.addEventListener("click", () => {
          chooseLocation(place);
          status.textContent = `Moved to ${place.name}. Check the point, then save.`;
          results.hidden = true;
        });
        return item;
      }));
      if (!places.length) {
        const empty = $<HTMLTemplateElement>("[data-locate-empty]").content.firstElementChild!.cloneNode();
        empty.textContent = `No places found for “${q}”. Try “place, city”, other wording, or click the map.`;
        results.append(empty);
      }
      results.hidden = false;
      status.textContent = "";
    } catch (error) {
      if (!signal.aborted) status.textContent = `Search failed: ${(error as Error).message}`;
    } finally {
      if (!signal.aborted) {
        searchButton.disabled = false;
        search = undefined;
      }
    }
  });

  const viewer = $<HTMLDialogElement>("dialog");
  const scroller = $(".locate-viewer-scroller");
  const image = $<HTMLImageElement>("dialog img");
  let viewing: Row;
  function openViewer(row: Row) {
    viewing = row;
    const { photo } = row;
    image.src = photo.large || photo.thumbnail;
    image.alt = photo.alt || photo.title;
    viewer.removeAttribute("data-zoom");
    scroller.scrollTo(0, 0);
    $("dialog p").textContent = `${photo.title || photo.source} · ${photo.takenAt.slice(0, 10)}${photo.location ? ` · ${photo.location.name || key(photo.location)}` : ""}`;
    if (!viewer.open) viewer.showModal();
  }
  function step(delta: number) {
    const visible = rows.filter(({ item }) => !item.hidden);
    if (visible.length) openViewer(visible[(visible.indexOf(viewing) + delta + visible.length) % visible.length]);
  }
  image.addEventListener("click", () => viewer.toggleAttribute("data-zoom"));
  scroller.addEventListener("click", (event) => {
    if (event.target === scroller) viewer.close();
  });
  $("[data-prev]").addEventListener("click", () => step(-1));
  $("[data-next]").addEventListener("click", () => step(1));
  $("[data-close]").addEventListener("click", () => viewer.close());
  viewer.addEventListener("close", () => image.removeAttribute("src"));
  viewer.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    step(event.key === "ArrowLeft" ? -1 : 1);
  });

  render(photos);
  if (markers.size) {
    const bounds = L.latLngBounds([...markers.values()].map((marker) => marker.getLatLng()));
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 12 });
  }
  editor.disabled = false;
  status.textContent = "";
}

document.addEventListener("astro:page-load", initialize);
initialize();
