import PhotoSwipe from "photoswipe";
import css from "photoswipe/style.css?inline";

const style = document.createElement("style");
style.textContent = css;

export function createViewer(gallery: HTMLElement, items: HTMLAnchorElement[], index: number, event?: MouseEvent) {
  // Astro replaces the head on navigation, but dynamic modules only execute once.
  if (!style.isConnected) document.head.prepend(style);
  const wall = gallery.hasAttribute("data-photo-wall");
  const viewer = new PhotoSwipe({
    index,
    dataSource: { gallery, items },
    initialPointerPos: event?.detail ? { x: event.clientX, y: event.clientY } : null,
    thumbSelector: event ? "img:not([hidden])" : false,
    preload: [1, 1],
    bgOpacity: wall ? 0.96 : 1,
    showAnimationDuration: wall ? 240 : 220,
    hideAnimationDuration: 180,
    returnFocus: false, // Restore the actual trigger without scrolling.
    paddingFn: ({ x }) => ({ top: 56, bottom: x < 640 ? 128 : 104, left: 16, right: 16 }),
    errorMsg: "This photo could not load. Close and reopen it to try again.",
  });

  // Only adjust slides PhotoSwipe actually reads, never rewrite every grid link on toggle.
  if (event && gallery.closest('[data-view="contain"]')) {
    viewer.addFilter("domItemData", (item) => ({ ...item, thumbCropped: false }));
    viewer.addFilter("thumbBounds", (bounds, { element, width, height }) => {
      const rect = element?.querySelector("img:not([hidden])")?.getBoundingClientRect();
      if (!rect || !width || !height) return bounds ?? { x: 0, y: 0, w: 0 };
      const scale = Math.min(rect.width / width, rect.height / height);
      return {
        x: rect.left + (rect.width - width * scale) / 2,
        y: rect.top + (rect.height - height * scale) / 2,
        w: width * scale,
      };
    });
  }

  viewer.on("uiRegister", () => {
    viewer.ui?.registerElement({
      name: "photo-caption",
      order: 9,
      isButton: false,
      appendTo: "root",
      onInit(element) {
        element.setAttribute("aria-live", "polite");
        const lines = ["Title", "Location", "Settings", "Equipment"].map((field) => {
          const line = document.createElement("p");
          line.className = `pswp__photo-${field.toLowerCase()}`;
          element.append(line);
          return { field, line };
        });
        viewer.on("change", () => {
          const data = viewer.currSlide?.data.element?.dataset;
          for (const { field, line } of lines) {
            line.textContent = data?.[`photo${field}`] || "";
            line.hidden = !line.textContent;
            if (field === "Equipment") line.title = line.textContent;
          }
          element.hidden = lines.every(({ line }) => line.hidden);
        });
      },
    });
  });
  return viewer;
}
