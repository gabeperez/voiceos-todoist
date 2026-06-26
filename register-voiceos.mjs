#!/usr/bin/env node
// Register (or remove) this integration in VoiceOS's config.json.
//
//   node register-voiceos.mjs <abs-path-to-start.sh>   # add/update "Todoist"
//   node register-voiceos.mjs --remove                 # remove "Todoist"
//
// Backs up config.json before writing. Node-only (no python dependency).

import { readFile, writeFile, copyFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const NAME = "Todoist";
const CONFIG = join(homedir(), "Library", "Application Support", "VoiceOS", "config.json");

const remove = process.argv.includes("--remove");
const startPath = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : null;

if (!existsSync(CONFIG)) {
  console.error(`VoiceOS config not found at:\n  ${CONFIG}\n` +
    `Is VoiceOS installed? If it lives elsewhere, add the integration manually:\n` +
    `  Settings > Integrations > Custom Integrations > Add (transport: stdio, command: <path>/start.sh)`);
  process.exit(1);
}

if (!remove && !startPath) {
  console.error("Usage: node register-voiceos.mjs <abs-path-to-start.sh> | --remove");
  process.exit(1);
}

const config = JSON.parse(await readFile(CONFIG, "utf8"));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
await copyFile(CONFIG, `${CONFIG}.bak-${stamp}`);

let servers = Array.isArray(config.customMcpServers) ? config.customMcpServers : [];
const existed = servers.some((s) => s.name === NAME);
servers = servers.filter((s) => s.name !== NAME); // idempotent

if (remove) {
  config.customMcpServers = servers;
  await writeFile(CONFIG, JSON.stringify(config, null, 2));
  console.log(existed ? `Removed "${NAME}" from VoiceOS.` : `"${NAME}" was not registered.`);
} else {
  const entry = { id: randomUUID(), name: NAME, transport: "stdio", command: startPath, args: [], enabled: true };
  servers.push(entry);
  config.customMcpServers = servers;
  await writeFile(CONFIG, JSON.stringify(config, null, 2));
  console.log(`${existed ? "Updated" : "Registered"} "${NAME}" in VoiceOS (id ${entry.id}).`);
  console.log("Restart VoiceOS (or toggle the integration) to load it.");
}
console.log(`Backup: ${CONFIG}.bak-${stamp}`);
