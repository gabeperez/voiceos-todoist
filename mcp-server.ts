// VoiceOS MCP — Todoist
//
// Voice control of Todoist via the REST API v2. Token is read from
// TODOIST_API_TOKEN (start.sh loads it from ~/.config/todoist/token).
//
// Tools: add_task, list_tasks, complete_task, update_task, list_projects.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const API = "https://api.todoist.com/api/v1";
const TOKEN = process.env.TODOIST_API_TOKEN || "";

// UI priority (p1 = highest/urgent .. p4 = none) <-> API priority (4 = highest .. 1 = default).
const uiToApiPriority = (p: number) => ({ 1: 4, 2: 3, 3: 2, 4: 1 } as Record<number, number>)[p] ?? 1;
const apiToUiPriority = (p: number) => ({ 4: 1, 3: 2, 2: 3, 1: 4 } as Record<number, number>)[p] ?? 4;

function textResult(obj: unknown) {
  const text = typeof obj === "string" ? obj : JSON.stringify(obj, null, 2);
  return { content: [{ type: "text" as const, text }] };
}
function errorResult(message: string) {
  return { content: [{ type: "text" as const, text: "Error: " + message }], isError: true };
}

async function api(path: string, init: RequestInit = {}): Promise<any> {
  if (!TOKEN) throw new Error("TODOIST_API_TOKEN not set. Put your token in ~/.config/todoist/token.");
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
    throw new Error(`Todoist API ${res.status} ${res.statusText}${body ? ": " + body.slice(0, 300) : ""}`);
  }
  if (res.status === 204) return null;
  const ct = res.headers.get("content-type") || "";
  return ct.includes("application/json") ? res.json() : res.text();
}

// API v1 list endpoints paginate as { results, next_cursor }. Follow the cursor
// and aggregate (capped so a huge account can't run away).
async function apiList(path: string, params?: URLSearchParams, cap = 300): Promise<any[]> {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const p = new URLSearchParams(params);
    p.set("limit", "200");
    if (cursor) p.set("cursor", cursor);
    const page = await api(path + "?" + p.toString());
    const results = Array.isArray(page) ? page : page?.results ?? [];
    out.push(...results);
    cursor = Array.isArray(page) ? undefined : page?.next_cursor ?? undefined;
  } while (cursor && out.length < cap);
  return out;
}

// Cache projects briefly so name->id resolution doesn't refetch every call.
let _projCache: { at: number; projects: any[] } | null = null;
async function getProjects(force = false): Promise<any[]> {
  if (!force && _projCache && Date.now() - _projCache.at < 30000) return _projCache.projects;
  const projects = await apiList("/projects");
  _projCache = { at: Date.now(), projects };
  return projects;
}
async function resolveProjectId(name?: string): Promise<string | undefined> {
  if (!name) return undefined;
  const projects = await getProjects();
  const lower = name.toLowerCase();
  const exact = projects.find((p) => p.name.toLowerCase() === lower);
  if (exact) return exact.id;
  const partial = projects.find((p) => p.name.toLowerCase().includes(lower));
  if (partial) return partial.id;
  throw new Error(`No Todoist project matching "${name}". Use list_projects to see options.`);
}

const slim = (t: any) => ({
  id: t.id,
  content: t.content,
  description: t.description || undefined,
  project_id: t.project_id,
  due: t.due?.string || t.due?.date || undefined,
  priority: apiToUiPriority(t.priority),
  url: `https://app.todoist.com/app/task/${t.id}`,
});

const server = new McpServer({ name: "todoist", version: "0.1.0" });

server.tool(
  "add_task",
  "Add a task to Todoist. Supports natural-language due dates ('tomorrow at 5pm', 'every monday') and a priority of p1 (highest) to p4 (none). Use when the user wants to create a to-do, reminder, or task in Todoist.",
  {
    content: z.string().describe("The task text, e.g. 'Buy milk'."),
    due: z.string().optional().describe("Natural-language due date, e.g. 'tomorrow 9am', 'every friday'."),
    priority: z.number().int().min(1).max(4).optional().describe("p1 (highest) to p4 (none). Default p4."),
    project: z.string().optional().describe("Project name to file under. Omitted = Inbox."),
    description: z.string().optional().describe("Longer note/details for the task."),
  },
  async ({ content, due, priority, project, description }) => {
    try {
      const body: any = { content };
      if (due) body.due_string = due;
      if (priority) body.priority = uiToApiPriority(priority);
      if (description) body.description = description;
      const projectId = await resolveProjectId(project);
      if (projectId) body.project_id = projectId;
      const task = await api("/tasks", { method: "POST", body: JSON.stringify(body) });
      return textResult({ ok: true, created: slim(task) });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
);

server.tool(
  "list_tasks",
  "List active (incomplete) Todoist tasks. Optionally filter by project name or by a Todoist filter query (e.g. 'today', 'overdue', '@work'). Use when the user asks what's on their list, what's due, or to review tasks.",
  {
    project: z.string().optional().describe("Project name to filter by."),
    filter: z.string().optional().describe("Todoist filter query, e.g. 'today', 'overdue', 'next 7 days'."),
  },
  async ({ project, filter }) => {
    try {
      let tasks: any[];
      if (filter) {
        // v1 moved filter queries to a dedicated endpoint.
        tasks = await apiList("/tasks/filter", new URLSearchParams({ query: filter }));
      } else {
        const params = new URLSearchParams();
        const projectId = await resolveProjectId(project);
        if (projectId) params.set("project_id", projectId);
        tasks = await apiList("/tasks", params);
      }
      return textResult({ ok: true, count: tasks.length, tasks: tasks.map(slim) });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
);

server.tool(
  "complete_task",
  "Mark a Todoist task complete. Pass either the task id, or a piece of the task text to match (e.g. 'milk' to complete 'Buy milk'). Use when the user says they finished or did something.",
  {
    task_id: z.string().optional().describe("Exact task id."),
    match: z.string().optional().describe("Substring of the task content to find the task to complete."),
  },
  async ({ task_id, match }) => {
    try {
      let id = task_id;
      let matchedContent: string | undefined;
      if (!id) {
        if (!match) throw new Error("Provide task_id or match.");
        const tasks: any[] = await apiList("/tasks");
        const lower = match.toLowerCase();
        const hits = tasks.filter((t) => t.content.toLowerCase().includes(lower));
        if (hits.length === 0) throw new Error(`No active task matching "${match}".`);
        if (hits.length > 1)
          return textResult({
            ok: false,
            ambiguous: true,
            message: `Multiple tasks match "${match}" — pass task_id.`,
            candidates: hits.map(slim),
          });
        id = hits[0].id;
        matchedContent = hits[0].content;
      }
      await api(`/tasks/${id}/close`, { method: "POST" });
      return textResult({ ok: true, completed: id, content: matchedContent });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
);

server.tool(
  "update_task",
  "Update an existing Todoist task — change its text, due date, priority, or description. Identify it by task_id or by a content substring match.",
  {
    task_id: z.string().optional().describe("Exact task id."),
    match: z.string().optional().describe("Substring of the task content to find the task."),
    content: z.string().optional().describe("New task text."),
    due: z.string().optional().describe("New natural-language due date. Pass 'no date' to clear."),
    priority: z.number().int().min(1).max(4).optional().describe("p1 (highest) to p4 (none)."),
    description: z.string().optional().describe("New note/details."),
  },
  async ({ task_id, match, content, due, priority, description }) => {
    try {
      let id = task_id;
      if (!id) {
        if (!match) throw new Error("Provide task_id or match.");
        const tasks: any[] = await apiList("/tasks");
        const lower = match.toLowerCase();
        const hits = tasks.filter((t) => t.content.toLowerCase().includes(lower));
        if (hits.length === 0) throw new Error(`No active task matching "${match}".`);
        if (hits.length > 1)
          return textResult({ ok: false, ambiguous: true, candidates: hits.map(slim) });
        id = hits[0].id;
      }
      const body: any = {};
      if (content) body.content = content;
      if (due !== undefined) body.due_string = due;
      if (priority) body.priority = uiToApiPriority(priority);
      if (description !== undefined) body.description = description;
      if (Object.keys(body).length === 0) throw new Error("Nothing to update.");
      const task = await api(`/tasks/${id}`, { method: "POST", body: JSON.stringify(body) });
      return textResult({ ok: true, updated: slim(task) });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
);

server.tool(
  "list_projects",
  "List Todoist projects (their names and ids). Use to see available projects before filing or filtering tasks.",
  {},
  async () => {
    try {
      const projects = await getProjects(true);
      return textResult({ ok: true, projects: projects.map((p: any) => ({ id: p.id, name: p.name })) });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
);

await server.connect(new StdioServerTransport());
