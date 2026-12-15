#!/usr/bin/env node
/**
 * Installs (or updates) a zero-resident-memory macOS launchd agent that runs
 * scripts/sync-ai-usage.mjs whenever T3 Code updates usage-summary-cache-v1.json
 * (debounced to at most once every 5 minutes) plus a 6-hour fallback interval.
 *
 * Usage:
 *   node scripts/install-ai-usage-launchd.mjs            # Install & load
 *   node scripts/install-ai-usage-launchd.mjs --remove   # Unload & remove
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
const LABEL = "com.luckyabner.cyberhome-ai-usage";
const LAUNCH_AGENTS_DIR = join(homedir(), "Library", "LaunchAgents");
const PLIST_PATH = join(LAUNCH_AGENTS_DIR, `${LABEL}.plist`);
const CACHE_PATH = join(homedir(), ".t3", "userdata", "usage-summary-cache-v1.json");
const LOG_PATH = join(homedir(), "Library", "Logs", `${LABEL}.log`);
const NODE_BIN = process.execPath;
const SYNC_SCRIPT = join(REPO_ROOT, "scripts", "sync-ai-usage.mjs");

function unloadIfLoaded() {
	try {
		execFileSync("launchctl", ["bootout", `gui/${process.getuid()}`, PLIST_PATH], {
			stdio: "ignore",
		});
	} catch {
		// Not currently loaded.
	}
}

if (process.argv.includes("--remove")) {
	unloadIfLoaded();
	if (existsSync(PLIST_PATH)) unlinkSync(PLIST_PATH);
	console.log(`Removed launchd agent ${LABEL}`);
	process.exit(0);
}

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${LABEL}</string>
	<key>ProgramArguments</key>
	<array>
		<string>${NODE_BIN}</string>
		<string>${SYNC_SCRIPT}</string>
	</array>
	<key>WorkingDirectory</key>
	<string>${REPO_ROOT}</string>
	<key>WatchPaths</key>
	<array>
		<string>${CACHE_PATH}</string>
	</array>
	<key>StartInterval</key>
	<integer>21600</integer>
	<key>ThrottleInterval</key>
	<integer>300</integer>
	<key>LowPriorityIO</key>
	<true/>
	<key>ProcessType</key>
	<string>Background</string>
	<key>StandardOutPath</key>
	<string>${LOG_PATH}</string>
	<key>StandardErrorPath</key>
	<string>${LOG_PATH}</string>
</dict>
</plist>
`;

mkdirSync(LAUNCH_AGENTS_DIR, { recursive: true });
unloadIfLoaded();
writeFileSync(PLIST_PATH, plist, { mode: 0o644 });
execFileSync("launchctl", ["bootstrap", `gui/${process.getuid()}`, PLIST_PATH], {
	stdio: "inherit",
});
console.log(`Installed & loaded launchd agent: ${PLIST_PATH}`);
