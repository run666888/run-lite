export function PanelIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <path d="M9 5v14" />
    </svg>
  );
}

export function ChevronIcon({ direction = "left" }: { direction?: "left" | "right" }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d={direction === "left" ? "M14.2 6.8 8.8 12l5.4 5.2" : "M9.8 6.8 15.2 12l-5.4 5.2"}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M12 18V6M6.5 11.5 12 6l5.5 5.5" />
    </svg>
  );
}

export function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="9.3" y="3.4" width="5.4" height="10.4" rx="2.7" />
      <path d="M7 11.3a5.1 5.1 0 0 0 10 0" />
      <path d="M12 16.4v2.9" />
      <path d="M8.9 19.3h6.2" />
    </svg>
  );
}

export function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M3.1 12c1.7-3.2 5-5.5 8.9-5.5s7.2 2.3 8.9 5.5c-1.7 3.2-5 5.5-8.9 5.5S4.8 15.2 3.1 12Z" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}

export function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="7.2" y="7.2" width="9.6" height="9.6" rx="2.4" />
    </svg>
  );
}

export function FolderIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M3.5 7.5h6l1.6 1.8H20.5v8.2a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3.5 17.5Z" />
    </svg>
  );
}

export function FileIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M7 3.5h7l4 4V20.5H7Z" />
      <path d="M14 3.5v4h4" />
    </svg>
  );
}

export function GaugeIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M4 16.5a8 8 0 1 1 16 0" />
      <path d="M12 16.5 15.5 11" />
    </svg>
  );
}
