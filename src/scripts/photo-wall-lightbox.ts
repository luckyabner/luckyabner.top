import type PhotoSwipeLightboxType from "photoswipe/lightbox";

let dispose: (() => void) | undefined;
let lightboxBundle: Promise<typeof import("photoswipe/lightbox")> | undefined;
let coreModule: Promise<typeof import("photoswipe")> | undefined;

function loadLightboxBundle() {
	lightboxBundle ??= Promise.all([
		import("photoswipe/lightbox"),
		import("photoswipe/style.css"),
	])
		.then(([mod]) => mod)
		.catch((error) => {
			lightboxBundle = undefined;
			throw error;
		});
	return lightboxBundle;
}

function loadPhotoSwipe() {
	coreModule ??= import("photoswipe").catch((error) => {
		coreModule = undefined;
		throw error;
	});
	return coreModule;
}

function initPhotoWallLightbox() {
	dispose?.();
	dispose = undefined;

	const wall = document.querySelector<HTMLElement>("[data-photo-wall]");
	if (!wall) return;

	const controller = new AbortController();
	let lightbox: PhotoSwipeLightboxType | undefined;

	async function ensureLightbox(): Promise<PhotoSwipeLightboxType> {
		if (lightbox) return lightbox;
		const { default: PhotoSwipeLightbox } = await loadLightboxBundle();
		const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
		const instance = new PhotoSwipeLightbox({
			gallery: "#home-photo-wall",
			children: "a.wall-print",
			pswpModule: loadPhotoSwipe,
			preload: [1, 1],
			bgOpacity: 0.96,
			showHideAnimationType: reduceMotion ? "none" : "zoom",
			showAnimationDuration: 240,
			hideAnimationDuration: 180,
			wheelToZoom: false,
			returnFocus: true,
			paddingFn: (viewport) => ({
				top: 56,
				bottom: viewport.x < 640 ? 128 : 104,
				left: 16,
				right: 16,
			}),
			errorMsg: "This photo could not load. Close and reopen it to try again.",
		});

		instance.on("uiRegister", () => {
			instance.pswp?.ui?.registerElement({
				name: "photo-caption",
				order: 9,
				isButton: false,
				appendTo: "root",
				onInit: (element, pswp) => {
					const title = document.createElement("p");
					title.className = "pswp__photo-title";
					const place = document.createElement("p");
					place.className = "pswp__photo-location";
					const settings = document.createElement("p");
					settings.className = "pswp__photo-settings";
					const equipment = document.createElement("p");
					equipment.className = "pswp__photo-equipment";
					element.append(title, place, settings, equipment);
					element.setAttribute("aria-live", "polite");

					const update = () => {
						const data = pswp.currSlide?.data.element?.dataset;
						title.textContent = data?.photoTitle || "";
						place.textContent = data?.photoLocation || "";
						settings.textContent = data?.photoSettings || "";
						equipment.textContent = data?.photoEquipment || "";
						for (const line of [title, place, settings, equipment]) {
							line.hidden = !line.textContent;
						}
						equipment.title = equipment.textContent;
						element.hidden = [title, place, settings, equipment].every(
							(line) => !line.textContent,
						);
					};
					pswp.on("change", update);
					update();
				},
			});
		});

		lightbox = instance;
		return instance;
	}

	const idleWarmup = () => {
		if (!controller.signal.aborted) {
			void loadLightboxBundle().catch(() => {});
		}
	};

	if (typeof requestIdleCallback === "function") {
		const id = requestIdleCallback(idleWarmup, { timeout: 2500 });
		controller.signal.addEventListener("abort", () => cancelIdleCallback(id), { once: true });
	} else {
		const timer = window.setTimeout(idleWarmup, 1200);
		controller.signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });
	}

	let openingRequest = 0;
	wall.addEventListener(
		"click",
		async (event) => {
			if (
				event.button !== 0 ||
				event.metaKey ||
				event.ctrlKey ||
				event.shiftKey ||
				event.altKey
			) {
				return;
			}
			const link =
				event.target instanceof Element
					? event.target.closest<HTMLAnchorElement>("a.wall-print")
					: null;
			if (!link || !wall.contains(link)) return;
			event.preventDefault();

			const request = ++openingRequest;
			try {
				const [instance] = await Promise.all([ensureLightbox(), loadPhotoSwipe()]);
				if (controller.signal.aborted || request !== openingRequest) return;
				const index = [...wall.querySelectorAll("a.wall-print")].indexOf(link);
				const point = event.detail ? { x: event.clientX, y: event.clientY } : undefined;
				if (!instance.loadAndOpen(index, { gallery: wall }, point)) {
					window.location.assign(link.href);
				}
			} catch {
				if (!controller.signal.aborted && request === openingRequest) {
					window.location.assign(link.href);
				}
			}
		},
		{ signal: controller.signal },
	);

	dispose = () => {
		controller.abort();
		lightbox?.destroy();
		lightbox = undefined;
	};
}

const lifecycle = new AbortController();
document.addEventListener("astro:page-load", initPhotoWallLightbox, { signal: lifecycle.signal });
document.addEventListener(
	"astro:before-swap",
	() => {
		dispose?.();
		dispose = undefined;
	},
	{ signal: lifecycle.signal },
);
initPhotoWallLightbox();

if (import.meta.hot) {
	import.meta.hot.dispose(() => {
		lifecycle.abort();
		dispose?.();
	});
}
