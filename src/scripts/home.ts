// Both the initial snapshot and each refresh come from the same Astro template.
function calendar(root: HTMLElement) {
	const output = root.querySelector<HTMLElement>(".commit-readout")!;
	const grid = root.querySelector<HTMLElement>(".gh-weeks");
	if (!grid) return;
	const initial = output.textContent;
	const show = ({ target }: Event) => {
		if (target instanceof HTMLButtonElement) output.textContent = target.ariaLabel;
	};
	grid.addEventListener("pointerover", show);
	grid.addEventListener("focusin", event => {
		if (!(event.target instanceof HTMLButtonElement)) return;
		grid.querySelector('button[tabindex="0"]')?.setAttribute("tabindex", "-1");
		event.target.tabIndex = 0;
		show(event);
	});
	const reset = () => { output.textContent = initial; };
	grid.addEventListener("pointerleave", reset);
	grid.addEventListener("focusout", reset);
	grid.onkeydown = event => {
		if (!(event.target instanceof HTMLButtonElement)) return;
		const buttons = Array.from(grid.querySelectorAll("button"));
		const i = buttons.indexOf(event.target);
		const next = new Map([["ArrowUp", i - 1], ["ArrowDown", i + 1], ["ArrowLeft", i - 7],
			["ArrowRight", i + 7], ["Home", 0], ["End", buttons.length - 1]]).get(event.key);
		if (next === undefined) return;
		event.preventDefault();
		if (!buttons[next]) return;
		buttons[next].focus();
	};
}

function chart(root: HTMLElement) {
	const frame = root.querySelector<HTMLElement>("[data-points]");
	if (!frame) return;
	const points: [string, string, string][] = JSON.parse(frame.dataset.points!);
	const output = root.querySelector<HTMLElement>(".ai-readout")!;
	const line = frame.querySelector("line.ai-hover-line")!;
	const dot = frame.querySelector("circle.ai-hover-dot")!;
	const initial = output.textContent;
	const end = points.length - 1;
	let current = end;
	const show = (index: number) => {
		if (index === current && frame.classList.contains("is-active")) return;
		current = Math.min(end, Math.max(0, index));
		const [x, y, text] = points[current];
		line.setAttribute("x1", x);
		line.setAttribute("x2", x);
		dot.setAttribute("cx", x);
		dot.setAttribute("cy", y);
		frame.classList.add("is-active");
		frame.setAttribute("aria-valuenow", String(current));
		frame.setAttribute("aria-valuetext", text);
		output.textContent = text;
	};
	frame.onpointermove = frame.onpointerdown = event => {
		const { width, left } = frame.getBoundingClientRect();
		if (width) show(Math.round((event.clientX - left) / width * end));
	};
	frame.onfocus = () => show(current);
	frame.onkeydown = event => {
		const next = new Map([["Home", 0], ["End", end], ["ArrowLeft", current - 1],
			["ArrowDown", current - 1], ["ArrowRight", current + 1], ["ArrowUp", current + 1]]).get(event.key);
		if (next === undefined) return;
		event.preventDefault();
		show(next);
	};
	frame.onpointerleave = frame.onblur = () => {
		output.textContent = initial;
		frame.classList.remove("is-active");
	};
}

function steam(root: HTMLElement) {
	const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-steam-tab]"));
	function select(name: string) {
		root.dataset.selection = name;
		for (const tab of tabs) {
			const active = tab.dataset.steamTab === name;
			tab.setAttribute("aria-selected", String(active));
			tab.tabIndex = active ? 0 : -1;
			root.querySelector<HTMLElement>(`#${tab.getAttribute("aria-controls")}`)!.hidden = !active;
		}
	}
	for (const tab of tabs) {
		tab.onclick = () => select(tab.dataset.steamTab!);
		tab.onkeydown = event => {
			if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
			event.preventDefault();
			const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[1] : tabs.find(t => t !== tab)!;
			next.focus();
			next.click();
		};
	}
	if (root.dataset.selection) select(root.dataset.selection);
}

function music(root: HTMLElement, signal: AbortSignal) {
	const players = root.querySelectorAll<HTMLElement>(".vinyl-player");
	const queue = root.querySelectorAll<HTMLElement>(".music-queue li");
	const pill = root.querySelector<HTMLElement>(".live-pill")!;
	const status = root.querySelector<HTMLElement>("[data-music-status]")!;
	const bar = root.querySelector<HTMLElement>(".vinyl-progress-fill");
	if (!bar) return;
	const audio = new Audio();
	audio.volume = 0.7;
	let index = 0;
	const button = () => players[index].querySelector<HTMLButtonElement>("[data-preview]");
	const sync = () => {
		const playing = !audio.paused && !audio.ended && !audio.error;
		if (audio.ended || audio.error) bar.style.width = "0%";
		button()?.setAttribute("aria-pressed", String(playing));
		players[index].querySelector(".vinyl-disc")?.classList.toggle("is-spinning", playing);
		pill.classList.toggle("is-live", playing);
		status.textContent = playing ? "Preview" : "Apple Music";
	};
	audio.onplaying = audio.onpause = audio.onended = audio.onerror = sync;
	audio.ontimeupdate = () => {
		bar.style.width = audio.duration && !audio.ended ? `${100 * audio.currentTime / audio.duration}%` : "0%";
	};
	signal.addEventListener("abort", () => audio.pause(), { once: true });
	root.onclick = event => {
		const control = event.target instanceof Element && event.target.closest<HTMLElement>("[data-preview], [data-track]");
		if (!control) return;
		root.dataset.interacted = "true";
		if (control.dataset.track !== undefined) {
			audio.pause();
			sync();
			index = Number(control.dataset.track);
			players.forEach((player, i) => { player.hidden = i !== index; });
			queue.forEach((row, i) => { row.hidden = i === index; });
			root.style.setProperty("--track-glow", players[index].dataset.color ?? "");
			bar.style.width = "0%";
			audio.removeAttribute("src");
			audio.load();
			if (event.detail === 0) (button() ?? players[index].querySelector("a[href]"))?.focus();
		} else if (!audio.paused && !audio.error && !audio.ended) {
			audio.pause();
			return;
		}
		const url = button()?.dataset.preview;
		if (!url) return;
		if (audio.error || audio.src !== url) audio.src = url;
		void audio.play().catch(sync);
	};
}

function bind(root: HTMLElement, signal: AbortSignal) {
	switch (root.dataset.panel) {
		case "github": return calendar(root);
		case "ai-usage": return chart(root);
		case "music": return music(root, signal);
		case "steam": return steam(root);
	}
}

export async function refreshPanel(root: HTMLElement, signal: AbortSignal) {
	const { panel, version } = root.dataset;
	try {
		const response = await fetch(`/api/panels/${panel}?v=${version}`, { signal, redirect: "error" });
		if (response.status !== 200 || !response.headers.get("Content-Type")?.startsWith("text/html")) return;
		const markup = await response.text();
		if (signal.aborted || !root.isConnected || root.dataset.interacted) return;
		const template = document.createElement("template");
		template.innerHTML = markup;
		const next = template.content.firstElementChild;
		if (!(next instanceof HTMLElement) || next.dataset.panel !== panel || !next.dataset.version) return;
		const focused = root.contains(document.activeElement) ? document.activeElement : null;
		if (focused && !focused.id) return;
		if (root.dataset.selection) next.dataset.selection = root.dataset.selection;
		bind(next, signal);
		root.replaceWith(next);
		if (focused instanceof HTMLElement && focused.id) next.querySelector<HTMLElement>(`#${focused.id}`)?.focus();
	} catch {
		// Keep the interactive snapshot on navigation, timeout or offline visits.
	}
}

function initHome() {
	const home = document.querySelector<HTMLElement>(".gallery-home");
	if (!home || home.dataset.bound) return;
	home.dataset.bound = "true";
	const controller = new AbortController();
	document.addEventListener("astro:before-swap", () => controller.abort(), { once: true });
	home.querySelectorAll<HTMLElement>("[data-panel]").forEach(root => {
		bind(root, controller.signal);
		void refreshPanel(root, controller.signal);
	});
}

document.addEventListener("astro:page-load", initHome);
initHome();
