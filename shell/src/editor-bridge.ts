export type SelectionSnippet = {
  path: string;
  text: string;
  startLine: number;
  endLine: number;
};

export type EditorMarker = {
  path: string;
  line: number;
  message: string;
  severity: "error" | "warning";
};

type Bridge = {
  path: () => string;
  selection: () => { text: string; startLine: number; endLine: number } | null;
  markers: () => { line: number; message: string; severity: "error" | "warning" }[];
};

let current: Bridge | null = null;

export function bindEditor(bridge: Bridge | null) {
  current = bridge;
}

export function readSelection(): SelectionSnippet | null {
  if (!current) return null;
  const picked = current.selection();
  if (!picked?.text.trim()) return null;
  return { path: current.path(), ...picked };
}

export function readMarkers(): EditorMarker[] {
  if (!current) return [];
  const path = current.path();
  return current.markers().map((item) => ({ path, ...item }));
}
