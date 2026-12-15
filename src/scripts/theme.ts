// Keep the current preference in memory when storage is unavailable.
let dark = document.documentElement.classList.contains("dark");
function applyTheme() {
	const root = document.documentElement;
	root.classList.add("js");
	root.classList.toggle("dark", dark);
	const label = dark ? "Switch to light theme" : "Switch to dark theme";
	const toggle = document.getElementById("themeToggle");
	toggle?.setAttribute("aria-pressed", String(dark));
	toggle?.setAttribute("aria-label", label);
	toggle?.setAttribute("title", label);
	document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0b0b0d" : "#faf8f5");
}

document.addEventListener("click", event => {
	const toggle = event.target instanceof Element && event.target.closest("#themeToggle");
	if (!toggle) return;
	const change = () => {
		dark = !dark;
		applyTheme();
		try {
			localStorage.setItem("theme", dark ? "dark" : "light");
		} catch { /* Use the in-memory preference for this visit. */ }
	};
	if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
	const root = document.documentElement;
	const { left, top, width, height } = toggle.getBoundingClientRect();
	root.style.setProperty("--theme-x", `${left + width / 2}px`);
	root.style.setProperty("--theme-y", `${top + height / 2}px`);
	root.dataset.themeTransition = "active";
	void document.startViewTransition(change).finished.finally(() => { delete root.dataset.themeTransition; });
});
document.addEventListener("astro:after-swap", applyTheme);
applyTheme();
