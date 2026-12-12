// Icon set from the design prototype (design/workspace/app.js `paths`): one path
// per glyph on a 24-unit grid, drawn as a 1.7 stroke.
const PATHS = {
  branch:
    "M6 8v8m12-7c0 7-12 2-12 7 M3 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0M3 19a3 3 0 1 0 6 0a3 3 0 1 0-6 0M15 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  graph:
    "M5 9v6m14-6v2c0 5-14-1-14 5M2 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M16 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  commit: "M2 12h5m10 0h5M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0",
  changes:
    "M13 3H5a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V10zM13 3v7h7M8 12h4m-2-2v4m-2 3h6",
  compare:
    "M6 9v10h4m8-4V5h-4M8 16l3 3-3 3M16 2l-3 3 3 3M3 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M15 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  reviews:
    "M5 9v6M19 15V9q0-4-4-4h-3m3-3-3 3 3 3M2 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0M16 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  worktrees: "M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4M6 16v-4h12v4",
  search: "M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0M15 15l6 6",
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  down: "m6 9 6 6 6-6",
  right: "m9 6 6 6-6 6",
  left: "m15 6-6 6 6 6",
  x: "M6 6l12 12M18 6 6 18",
  back: "M20 12H4m7-7-7 7 7 7",
  fetch: "M3 10a9 9 0 0 1 15-4l3 3m0-6v6h-6m6 5a9 9 0 0 1-15 4l-3-3m0 6v-6h6",
  pull: "M12 3v13M6 10l6 6 6-6M4 17v4h16v-4",
  push: "M12 17V4M6 10l6-6 6 6M4 17v4h16v-4",
  settings:
    "M12 9a3 3 0 1 1-.01 0M10 2h4l.8 2.7 2 .9 2.6-1.1 2 3.4-2 2.1v3l2 2.1-2 3.4-2.6-1.1-2 .9L14 21h-4l-.8-2.7-2-.9-2.6 1.1-2-3.4 2-2.1v-3l-2-2.1 2-3.4 2.6 1.1 2-.9Z",
  folder: "M2 6q0-2 2-2h6l2 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2Z",
  file: "M13 3H5v18h14V9zM13 3v6h6",
  tag: "M3 3h9l9 9-9 9-9-9zM7 7h1v1H7z",
  copy: "M8 8h12v13H8zM4 16V3h12",
  check: "m4 12 5 5L20 6",
  warn: "M12 3 2 20h20zM12 9v4m0 3v.4",
  history: "M3 10a9 9 0 1 1 2 8M3 4v6h6m3-3v5l3 2",
  terminal: "M3 4h18v16H3zM7 9l3 3-3 3m6 0h4",
  swap: "M3 8h17l-4-4m5 12H4l4 4",
  side: "M3 4h18v16H3zM9 4v16",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zm7 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  open: "M14 4h6v6M10 14 20 4M9 5H4v15h15v-5",
  pinmark: "M6 3h12v18l-6-5-6 5Z",
  ellipsis: "M5 12h.01m6.99 0h.01m6.99 0h.01",
  reset: "M3 8h5V3M3 8a10 10 0 1 1 0 9",
  recenter: "M5 12a7 7 0 1 0 14 0a7 7 0 1 0-14 0M12 12h.01M12 2v3M12 19v3M2 12h3M19 12h3",
  filter: "M3 5h18M6 12h12M10 19h4",
  bin: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-7 4v7m4-7v7",
  power: "M12 2v10M18.4 6.6a9 9 0 1 1-12.77.04",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 16,
  className = "",
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={`icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "ellipsis" ? 4 : 1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
