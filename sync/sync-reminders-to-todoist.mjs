#!/usr/bin/env node
// One-way sync: Apple Reminders -> Todoist.
//
// New incomplete reminders become Todoist tasks (due date, notes, and the
// source list mapped to a Todoist project). Dedupe + completion state live in
// ~/.config/todoist/sync-state.json. When a previously-synced reminder is
// completed (or removed) in Reminders, its Todoist task is closed.
//
// One-way only: Todoist changes never flow back to Reminders.
//
// Config via env (all optional):
//   TODOIST_API_TOKEN   required (start.sh-style: read from ~/.config/todoist/token if unset)
//   SYNC_LISTS          comma-separated Reminders list names to include (default: all)
//   TODOIST_PROJECT     force every task into this single project (default: map list->project)
//   SYNC_COMPLETIONS    "false" to disable closing Todoist tasks when reminders complete
//   SYNC_DUE            "false" to skip copying due dates

import { execFile } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);
const API = "https://api.todoist.com/api/v1";

const CONFIG_DIR = join(homedir(), ".config", "todoist");
const STATE_PATH = join(CONFIG_DIR, "sync-state.json");
const TOKEN_PATH = process.env.TODOIST_TOKEN_FILE || join(CONFIG_DIR, "token");

let TOKEN = process.env.TODOIST_API_TOKEN || "";
if (!TOKEN && existsSync(TOKEN_PATH)) TOKEN = readFileSync(TOKEN_PATH, "utf8").trim();
if (!TOKEN) {
  console.error(`Error: no Todoist token. Put it in ${TOKEN_PATH} (chmod 600).`);
  process.exit(1);
}

const SYNC_LISTS = (process.env.SYNC_LISTS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const FORCE_PROJECT = (process.env.TODOIST_PROJECT || "").trim();
const SYNC_COMPLETIONS = process.env.SYNC_COMPLETIONS !== "false";
const SYNC_DUE = process.env.SYNC_DUE !== "false";
const DRY_RUN = process.env.DRY_RUN === "true"; // read + report only, no Todoist writes

// ---- Todoist REST helpers ---------------------------------------------------
async function api(path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: {
      Authorization: "Bearer " + TOKEN,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Todoist ${res.status}: ${body.slice(0, 200)}`);
  }
  if (res.status === 204) return null;
  return (res.headers.get("content-type") || "").includes("json") ? res.json() : res.text();
}

// v1 list endpoints paginate as { results, next_cursor }; follow the cursor.
async function apiList(path, cap = 500) {
  const out = [];
  let cursor;
  do {
    const p = new URLSearchParams({ limit: "200" });
    if (cursor) p.set("cursor", cursor);
    const page = await api(`${path}?${p.toString()}`);
    const results = Array.isArray(page) ? page : page?.results ?? [];
    out.push(...results);
    cursor = Array.isArray(page) ? undefined : page?.next_cursor;
  } while (cursor && out.length < cap);
  return out;
}

let projectCache = null;
async function projectIdForList(listName) {
  const target = FORCE_PROJECT || listName;
  if (!target) return undefined;
  if (!projectCache) projectCache = await apiList("/projects");
  const found = projectCache.find((p) => p.name.toLowerCase() === target.toLowerCase());
  if (found) return found.id;
  const created = await api("/projects", { method: "POST", body: JSON.stringify({ name: target }) });
  projectCache.push(created);
  return created.id;
}

// ---- Apple Reminders via JXA ------------------------------------------------
async function fetchIncompleteReminders() {
  const jxa = `
    function run() {
      const R = Application('Reminders');
      const wanted = ${JSON.stringify(SYNC_LISTS)};
      const out = [];
      const lists = R.lists();
      for (let i = 0; i < lists.length; i++) {
        const list = lists[i];
        const listName = list.name();
        if (wanted.length && wanted.indexOf(listName) === -1) continue;
        let rems;
        try { rems = list.reminders.whose({completed: false})(); } catch (e) { rems = []; }
        for (let j = 0; j < rems.length; j++) {
          const r = rems[j];
          let due = null;
          try { const d = r.dueDate(); if (d) due = d.toISOString(); } catch (e) {}
          let body = null;
          try { body = r.body() || null; } catch (e) {}
          out.push({ id: r.id(), name: r.name(), body: body, due: due, list: listName });
        }
      }
      return JSON.stringify(out);
    }`;
  const { stdout } = await execFileP("osascript", ["-l", "JavaScript", "-e", jxa], {
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim() || "[]");
}

// ---- state ------------------------------------------------------------------
async function loadState() {
  try {
    return JSON.parse(await readFile(STATE_PATH, "utf8"));
  } catch {
    return { reminders: {}, lastSync: null };
  }
}
async function saveState(state) {
  await mkdir(dirname(STATE_PATH), { recursive: true });
  await writeFile(STATE_PATH, JSON.stringify(state, null, 2));
}

// ---- main -------------------------------------------------------------------
async function main() {
  const state = await loadState();
  state.reminders = state.reminders || {};

  let reminders;
  try {
    reminders = await fetchIncompleteReminders();
  } catch (e) {
    const msg = String(e.message || e);
    if (msg.includes("-1743") || /not allowed|permitted|authoriz/i.test(msg)) {
      console.error(
        "Error: this process lacks Automation access to Reminders.\n" +
          "Run `npm run sync` once from Terminal and approve the prompt, or grant access in\n" +
          "System Settings > Privacy & Security > Automation (and > Reminders).",
      );
      process.exit(2);
    }
    throw e;
  }

  const currentIds = new Set(reminders.map((r) => r.id));
  let created = 0;
  let closed = 0;

  // 1) Create Todoist tasks for new reminders.
  if (DRY_RUN) {
    const toCreate = reminders.filter((r) => !state.reminders[r.id]);
    const byList = {};
    for (const r of reminders) byList[r.list] = (byList[r.list] || 0) + 1;
    console.log(`[DRY RUN] ${reminders.length} incomplete reminder(s) across lists:`, byList);
    console.log(`[DRY RUN] ${toCreate.length} would be created in Todoist. Sample:`);
    for (const r of toCreate.slice(0, 8)) {
      console.log(`  • [${r.list}] ${r.name}${r.due ? "  (due " + r.due + ")" : ""}`);
    }
    if (toCreate.length > 8) console.log(`  … and ${toCreate.length - 8} more`);
    return;
  }
  for (const r of reminders) {
    if (state.reminders[r.id]) continue; // already synced
    const body = { content: r.name };
    if (r.body) body.description = r.body;
    if (SYNC_DUE && r.due) {
      // r.due is an ISO datetime. Use due_datetime; Todoist also accepts date-only.
      body.due_datetime = r.due;
    }
    const projectId = await projectIdForList(r.list);
    if (projectId) body.project_id = projectId;
    try {
      const task = await api("/tasks", { method: "POST", body: JSON.stringify(body) });
      state.reminders[r.id] = { todoistId: task.id, content: r.name, list: r.list, closed: false };
      created++;
    } catch (e) {
      console.error(`Failed to create task for "${r.name}": ${e.message}`);
    }
  }

  // 2) Close Todoist tasks whose reminder is no longer incomplete (completed/removed).
  if (SYNC_COMPLETIONS) {
    for (const [reminderId, entry] of Object.entries(state.reminders)) {
      if (entry.closed) continue;
      if (currentIds.has(reminderId)) continue; // still active
      try {
        await api(`/tasks/${entry.todoistId}/close`, { method: "POST" });
        entry.closed = true;
        closed++;
      } catch (e) {
        // 404 = task already gone in Todoist; mark closed so we stop retrying.
        if (String(e.message).includes("404")) entry.closed = true;
        else console.error(`Failed to close task for "${entry.content}": ${e.message}`);
      }
    }
  }

  state.lastSync = new Date().toISOString();
  await saveState(state);
  console.log(
    `Synced: ${reminders.length} active reminder(s), +${created} created, ${closed} closed. State: ${STATE_PATH}`,
  );
}

main().catch((e) => {
  console.error("Sync error:", e.message || e);
  process.exit(1);
});
