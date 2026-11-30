// Small stroke icons. Each one carries meaning the label alone would not
// (pass, fail, inconclusive, warning), so state is never colour-only.

const base = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export const IconPass = () => (
  <svg {...base}>
    <path d="M3 8.5l3 3 7-7" />
  </svg>
);
export const IconFail = () => (
  <svg {...base}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);
export const IconUnknown = () => (
  <svg {...base}>
    <path d="M4 8h8" strokeDasharray="2 2" />
  </svg>
);
export const IconWarn = () => (
  <svg {...base}>
    <path d="M8 2l6.5 11.5h-13L8 2z" />
    <path d="M8 6.5v3M8 11.5v.01" />
  </svg>
);
export const IconLock = () => (
  <svg {...base}>
    <rect x="3" y="7" width="10" height="7" rx="1" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </svg>
);
export const IconClose = () => (
  <svg {...base}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);
