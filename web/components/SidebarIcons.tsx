import type { ReactNode } from "react";

function Svg({ className = "h-3.5 w-3.5", children }: { className?: string; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {children}
    </svg>
  );
}

export function PlusIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M12 5v14M5 12h14" strokeWidth="2" />
    </Svg>
  );
}

export function SearchIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <Svg className={className}>
      <circle cx="11" cy="11" r="7.5" />
      <path d="m20 20-3.8-3.8" />
    </Svg>
  );
}

export function DoubleLeftIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="m11 17-5-5 5-5M18 17l-5-5 5-5" />
    </Svg>
  );
}

export function DoubleRightIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="m6 17 5-5-5-5M13 17l5-5-5-5" />
    </Svg>
  );
}

export function InboxIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M3 12l2-7h14l2 7v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6z" />
      <path d="M3 12h5l2 3h4l2-3h5" />
    </Svg>
  );
}

export function BellIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </Svg>
  );
}

export function ActivityIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M3 12h4l3-7 4 14 3-7h4" />
    </Svg>
  );
}

export function BarChartIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M18 20V10M12 20V4M6 20v-6" />
    </Svg>
  );
}

export function BookIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </Svg>
  );
}

export function GridIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </Svg>
  );
}

export function FolderIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </Svg>
  );
}

export function FolderPlusIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M12 11v6M9 14h6" />
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </Svg>
  );
}

export function SettingsIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </Svg>
  );
}

export function MoonIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </Svg>
  );
}

export function SunIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </Svg>
  );
}

export function ContrastIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function CheckIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M20 6 9 17l-5-5" />
    </Svg>
  );
}

export function ChevronDownIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  );
}

export function ChevronRightIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="m9 6 6 6-6 6" />
    </Svg>
  );
}

export function LockIcon({ className = "h-2.5 w-2.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </Svg>
  );
}

export function ArrowUpRightIcon({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M7 17 17 7M7 7h10v10" />
    </Svg>
  );
}

export function ExpandIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </Svg>
  );
}

export function CollapseIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7" />
    </Svg>
  );
}
