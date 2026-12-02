import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { writeDurable } from "./durable-write.mjs";

// 一轮里第一次改某个文件之前，把原文留在 data/edits。用户可以整轮保留，或回溯到改动前。
const MAX_BLOB = 2 * 1024 * 1024;
const cache = new Map();

function cacheKey(root, sessionId) {
  return `${root}\0${sessionId}`;
}

function safeId(sessionId) {
  const clean = String(sessionId ?? "").replace(/[^A-Za-z0-9_-]/g, "");
  if (!clean) throw new Error("会话号不对。");
  return clean;
}

function dirOf(root, sessionId) {
  return path.join(root, "edits", safeId(sessionId));
}

function norm(rel) {
  return String(rel ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function blank(turnId, workspace) {
  return { turnId: turnId || "", workspace: workspace || "", files: {} };
}

function read(root, sessionId) {
  const id = cacheKey(root, sessionId);
  if (cache.has(id)) return cache.get(id);
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dirOf(root, sessionId), "manifest.json"), "utf8"));
    if (!data || typeof data.files !== "object") return null;
    cache.set(id, data);
    return data;
  } catch {
    return null;
  }
}

function save(root, sessionId, data) {
  const dir = dirOf(root, sessionId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(data));
  cache.set(cacheKey(root, sessionId), data);
}

function clear(root, sessionId) {
  fs.rmSync(dirOf(root, sessionId), { recursive: true, force: true });
  cache.delete(cacheKey(root, sessionId));
}

export function openTurn(root, sessionId, turnId, workspace) {
  clear(root, sessionId);
  cache.set(cacheKey(root, sessionId), blank(turnId, workspace));
}

// 同一轮里同一个文件只留第一次改之前的内容。
export function captureBefore(root, sessionId, workspace, rel, full) {
  const stored = norm(rel);
  if (!stored || stored.split("/").includes("..")) return;
  let data = read(root, sessionId);
  if (!data) data = blank("", workspace);
  if (data.files[stored]) return;
  data.workspace = workspace || data.workspace;
  let entry;
  if (!fs.existsSync(full)) {
    entry = { kind: "created" };
  } else {
    const stat = fs.statSync(full);
    if (!stat.isFile()) return;
    if (stat.size > MAX_BLOB) entry = { kind: "changed", tooBig: true, beforeBytes: stat.size };
    else {
      const blob = createHash("sha1").update(stored).digest("hex");
      const bytes = fs.readFileSync(full);
      fs.mkdirSync(path.join(dirOf(root, sessionId), "blobs"), { recursive: true });
      fs.writeFileSync(path.join(dirOf(root, sessionId), "blobs", blob), bytes);
      entry = { kind: "changed", blob, beforeBytes: bytes.length };
    }
  }
  data.files[stored] = entry;
  save(root, sessionId, data);
}

function fileAt(data, rel) {
  return path.join(data.workspace, norm(rel));
}

function unchanged(root, sessionId, data, rel, entry) {
  const full = fileAt(data, rel);
  let exists = false;
  try {
    exists = fs.existsSync(full) && fs.statSync(full).isFile();
  } catch {
    exists = false;
  }
  if (entry.kind === "created") return !exists;
  if (!exists || entry.tooBig || !entry.blob) return false;
  try {
    const now = fs.readFileSync(full);
    const before = fs.readFileSync(path.join(dirOf(root, sessionId), "blobs", entry.blob));
    return now.equals(before);
  } catch {
    return false;
  }
}

export function listEdits(root, sessionId) {
  const data = read(root, sessionId);
  if (!data) return { turnId: "", files: [] };
  const files = [];
  for (const [rel, entry] of Object.entries(data.files)) {
    if (unchanged(root, sessionId, data, rel, entry)) continue;
    const full = fileAt(data, rel);
    let afterBytes = 0;
    try {
      if (fs.existsSync(full) && fs.statSync(full).isFile()) afterBytes = fs.statSync(full).size;
    } catch {
      afterBytes = 0;
    }
    files.push({
      path: rel,
      kind: entry.kind === "created" ? "created" : "changed",
      beforeBytes: entry.beforeBytes ?? 0,
      afterBytes,
      restorable: !entry.tooBig,
    });
  }
  files.sort((a, b) => a.path.localeCompare(b.path, "zh"));
  return { turnId: data.turnId || "", files };
}

export function keepEdits(root, sessionId) {
  clear(root, sessionId);
  return { reverted: [], skipped: [] };
}

export function discardEdits(root, sessionId, only = []) {
  const data = read(root, sessionId);
  if (!data) return { reverted: [], skipped: [] };
  const wanted = new Set((Array.isArray(only) ? only : []).map(norm).filter(Boolean));
  const reverted = [];
  const skipped = [];
  for (const [rel, entry] of Object.entries(data.files)) {
    if (wanted.size && !wanted.has(rel)) continue;
    const full = fileAt(data, rel);
    try {
      if (entry.kind === "created") {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) fs.rmSync(full);
        reverted.push(rel);
      } else if (entry.tooBig || !entry.blob) {
        skipped.push(rel);
      } else {
        const bytes = fs.readFileSync(path.join(dirOf(root, sessionId), "blobs", entry.blob));
        writeDurable(full, bytes);
        reverted.push(rel);
      }
      delete data.files[rel];
    } catch {
      skipped.push(rel);
    }
  }
  if (!Object.keys(data.files).length) clear(root, sessionId);
  else save(root, sessionId, data);
  return { reverted, skipped };
}
