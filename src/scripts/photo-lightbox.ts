import type PhotoSwipe from "photoswipe";

interface Gallery {
  grid: HTMLElement;
  links: HTMLAnchorElement[];
  signal: AbortSignal;
  openGroup: (items: HTMLAnchorElement[], marker?: HTMLElement) => void;
}

export function onGallery(selector: string, setup?: (gallery: Gallery) => void) {
  let page: AbortController | undefined;
  const dispose = () => {
    page?.abort();
    page = undefined;
  };

  function mount() {
    const grid = document.querySelector<HTMLElement>(selector);
    if (!grid || page) return;
    page = new AbortController();
    const { signal } = page;
    const links = [...grid.querySelectorAll<HTMLAnchorElement>("a[data-pswp-width]")];
    let viewer: PhotoSwipe | undefined;
    let latest = 0;

    const open = async (items: HTMLAnchorElement[], index: number, trigger?: HTMLElement, event?: MouseEvent) => {
      if (viewer || !items[index]) return;
      const request = ++latest;
      const fromMap = !event;
      const stale = () => signal.aborted || request !== latest || grid.hidden !== fromMap || trigger?.isConnected === false;
      try {
        const { createViewer } = await import("./photo-viewer");
        if (stale()) return;
        viewer = createViewer(grid, items, index, event);
        viewer.on("destroy", () => {
          viewer = undefined;
          if (!signal.aborted && trigger?.isConnected) trigger.focus({ preventScroll: true });
        });
        viewer.init();
      } catch {
        if (!stale()) location.assign(items[index].href);
      }
    };

    grid.addEventListener("click", (event) => {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[data-pswp-width]") : null;
      if (!link || !grid.contains(link)) return;
      event.preventDefault();
      void open(links, links.indexOf(link), link, event);
    }, { signal });
    signal.addEventListener("abort", () => {
      // PhotoSwipe ignores close() while opening. Finish cleanup after that animation.
      if (viewer?.opener.isOpening) viewer.on("openingAnimationEnd", () => viewer?.destroy());
      else if (!viewer?.isDestroying) viewer?.destroy();
    });
    setup?.({ grid, links, signal, openGroup: (items, marker) => void open(items, 0, marker) });
  }

  document.addEventListener("astro:page-load", mount);
  document.addEventListener("astro:before-swap", dispose);
  mount();
  if (import.meta.hot) import.meta.hot.dispose(() => {
    document.removeEventListener("astro:page-load", mount);
    document.removeEventListener("astro:before-swap", dispose);
    dispose();
  });
}
