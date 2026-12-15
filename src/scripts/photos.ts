import { onGallery } from "./photo-lightbox";

const PREFERENCE_KEY = "photos-full-frame";

onGallery("#photo-grid", ({ grid, links, signal, openGroup }) => {
  const gallery = grid.closest<HTMLElement>("[data-photos]")!;
  const toggle = gallery.querySelector<HTMLButtonElement>("[data-photo-toggle]")!;

  function applyView(fullFrame: boolean) {
    gallery.dataset.view = fullFrame ? "contain" : "cover";
    toggle.setAttribute("aria-pressed", String(fullFrame));
    toggle.title = fullFrame ? "Crop photos to fill the grid" : "Show each photo's full composition";
  }

  toggle.hidden = false;
  try {
    applyView(localStorage.getItem(PREFERENCE_KEY) === "true");
  } catch {
    // Keep the server-rendered default if browsing storage is unavailable.
  }
  toggle.addEventListener("click", () => {
    const fullFrame = gallery.dataset.view !== "contain";
    applyView(fullFrame);
    try {
      localStorage.setItem(PREFERENCE_KEY, String(fullFrame));
    } catch {
      // Keep the selected view for this visit.
    }
  }, { signal });

  function markFailedImage(image: HTMLImageElement) {
    const link = image.closest<HTMLElement>(".photo-link");
    if (!link) return;
    link.dataset.failed = "true";
    image.hidden = true;
    const message = link.querySelector<HTMLElement>(".photo-error");
    if (message) message.hidden = false;
  }

  grid.addEventListener("error", (event) => {
    if (event.target instanceof HTMLImageElement) markFailedImage(event.target);
  }, { capture: true, signal });
  grid.querySelectorAll("img").forEach((image) => {
    if (image.complete && image.naturalWidth === 0) markFailedImage(image);
  });

  const mapToggle = gallery.querySelector<HTMLButtonElement>("[data-photo-map-toggle]");
  const container = gallery.querySelector<HTMLElement>("[data-photo-map]");
  if (!mapToggle || !container) return;
  let photoMap: ReturnType<typeof import("./photo-map").mountPhotoMap> | undefined;

  const showMap = async (show: boolean) => {
    mapToggle.setAttribute("aria-pressed", String(show));
    mapToggle.title = show ? "Show the photo grid" : "Show where the photos were taken";
    container.hidden = !show;
    grid.hidden = toggle.hidden = show;
    if (!show) return;
    if (photoMap) return photoMap.resize();

    const status = container.querySelector<HTMLElement>("[data-photo-map-status]");
    if (status) status.textContent = "Loading map…";
    try {
      const { mountPhotoMap } = await import("./photo-map");
      if (signal.aborted || container.hidden || photoMap) return;
      photoMap = mountPhotoMap(container, links, openGroup);
      status?.remove();
    } catch {
      if (status && !signal.aborted) status.textContent = "The map could not load. Try again later.";
    }
  };

  mapToggle.hidden = false;
  mapToggle.addEventListener("click", () => {
    const show = container.hidden;
    history.replaceState(history.state, "", show ? "#map" : location.pathname + location.search);
    void showMap(show);
  }, { signal });
  window.addEventListener("hashchange", () => void showMap(location.hash === "#map"), { signal });
  signal.addEventListener("abort", () => photoMap?.dispose());
  if (location.hash === "#map") void showMap(true);
});
