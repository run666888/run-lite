import { stripDriveMarks } from "./text";
import type { ToolCard } from "./types";

export type LiveState = {
  assistantId: string;
  text: string;
  thinking: string;
  tools: ToolCard[];
  running: boolean;
};

const lives = new Map<string, LiveState>();
const textSubs = new Map<string, Set<(text: string) => void>>();
const thinkSubs = new Map<string, Set<(text: string) => void>>();
const structSubs = new Set<() => void>();
const frames = new Set<string>();
const thinkFrames = new Set<string>();
let snapshot = 0;

function bump() {
  snapshot += 1;
  for (const listener of structSubs) listener();
}

export function getSnapshot() {
  return snapshot;
}

export function subscribeStruct(listener: () => void) {
  structSubs.add(listener);
  return () => {
    structSubs.delete(listener);
  };
}

export function getLive(sessionId: string) {
  return lives.get(sessionId);
}

export function begin(sessionId: string, assistantId: string) {
  lives.set(sessionId, { assistantId, text: "", thinking: "", tools: [], running: true });
  bump();
}

export function appendText(sessionId: string, chunk: string) {
  const live = lives.get(sessionId);
  if (!live) return;
  live.text = stripDriveMarks(live.text + chunk);
  if (frames.has(sessionId)) return;
  frames.add(sessionId);
  requestAnimationFrame(() => {
    frames.delete(sessionId);
    const listeners = textSubs.get(sessionId);
    if (!listeners) return;
    for (const listener of listeners) listener(live.text);
  });
}

export function appendThink(sessionId: string, chunk: string) {
  const live = lives.get(sessionId);
  if (!live) return;
  live.thinking += chunk;
  if (thinkFrames.has(sessionId)) return;
  thinkFrames.add(sessionId);
  requestAnimationFrame(() => {
    thinkFrames.delete(sessionId);
    const listeners = thinkSubs.get(sessionId);
    if (!listeners) return;
    for (const listener of listeners) listener(live.thinking);
  });
}

export function subscribeThink(sessionId: string, listener: (text: string) => void) {
  let listeners = thinkSubs.get(sessionId);
  if (!listeners) {
    listeners = new Set();
    thinkSubs.set(sessionId, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function subscribeText(sessionId: string, listener: (text: string) => void) {
  let listeners = textSubs.get(sessionId);
  if (!listeners) {
    listeners = new Set();
    textSubs.set(sessionId, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function upsertTool(sessionId: string, tool: ToolCard) {
  const live = lives.get(sessionId);
  if (!live) return;
  const exists = live.tools.some((item) => item.id === tool.id);
  live.tools = exists ? live.tools.map((item) => (item.id === tool.id ? tool : item)) : [...live.tools, tool];
  bump();
}

export function clearLive(sessionId: string) {
  lives.delete(sessionId);
  textSubs.delete(sessionId);
  thinkSubs.delete(sessionId);
  bump();
}
