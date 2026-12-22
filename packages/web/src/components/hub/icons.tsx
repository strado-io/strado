import { useId } from 'react';
// Brand/action glyphs used by the terminal hub menus.

export function ClaudeIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width={size} height={size} className={`fill-current ${className}`} aria-hidden="true">
      <path d="m19.6 66.5 19.7-11 .3-1-.3-.5h-1l-3.3-.2-11.2-.3L14 53l-9.5-.5-2.4-.5L0 49l.2-1.5 2-1.3 2.9.2 6.3.5 9.5.6 6.9.4L38 49.1h1.6l.2-.7-.5-.4-.4-.4L29 41l-10.6-7-5.6-4.1-3-2-1.5-2-.6-4.2 2.7-3 3.7.3.9.2 3.7 2.9 8 6.1L37 36l1.5 1.2.6-.4.1-.3-.7-1.1L33 25l-6-10.4-2.7-4.3-.7-2.6c-.3-1-.4-2-.4-3l3-4.2L28 0l4.2.6L33.8 2l2.6 6 4.1 9.3L47 29.9l2 3.8 1 3.4.3 1h.7v-.5l.5-7.2 1-8.7 1-11.2.3-3.2 1.6-3.8 3-2L61 2.6l2 2.9-.3 1.8-1.1 7.7L59 27.1l-1.5 8.2h.9l1-1.1 4.1-5.4 6.9-8.6 3-3.5L77 13l2.3-1.8h4.3l3.1 4.7-1.4 4.9-4.4 5.6-3.7 4.7-5.3 7.1-3.2 5.7.3.4h.7l12-2.6 6.4-1.1 7.6-1.3 3.5 1.6.4 1.6-1.4 3.4-8.2 2-9.6 2-14.3 3.3-.2.1.2.3 6.4.6 2.8.2h6.8l12.6 1 3.3 2 1.9 2.7-.3 2-5.1 2.6-6.8-1.6-16-3.8-5.4-1.3h-.8v.4l4.6 4.5 8.3 7.5L89 80.1l.5 2.4-1.3 2-1.4-.2-9.2-7-3.6-3-8-6.8h-.5v.7l1.8 2.7 9.8 14.7.5 4.5-.7 1.4-2.6 1-2.7-.6-5.8-8-6-9-4.7-8.2-.5.4-2.9 30.2-1.3 1.5-3 1.2-2.5-2-1.4-3 1.4-6.2 1.6-8 1.3-6.4 1.2-7.9.7-2.6v-.2H49L43 72l-9 12.3-7.2 7.6-1.7.7-3-1.5.3-2.8L24 86l10-12.8 6-7.9 4-4.6-.1-.5h-.3L17.2 77.4l-4.7.6-2-2 .2-3 1-1 8-5.5Z" />
    </svg>
  );
}

export function CodexIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={size} height={size} className={`fill-current ${className}`} fillRule="evenodd" aria-hidden="true">
      <path clipRule="evenodd" d="M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z" />
    </svg>
  );
}

export function OpencodeIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 300" width={size} height={size} className={`fill-current ${className}`} aria-hidden="true">
      <path d="M180 240H60V120H180V240Z" opacity="0.45" />
      <path fillRule="evenodd" clipRule="evenodd" d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z" />
    </svg>
  );
}

export function PiIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" width={size} height={size} className={`fill-current ${className}`} aria-hidden="true">
      <path fillRule="evenodd" clipRule="evenodd" d="M165.29 165.29H517.36V400H400V517.36H282.65V634.72H165.29ZM282.65 282.65V400H400V282.65Z" />
      <path d="M517.36 400H634.72V634.72H517.36Z" />
    </svg>
  );
}

const ANTIGRAVITY_COLOURS = 'data:image/png;base64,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';

/** Antigravity's own logo: its colours (a small picture) cut to its arch. */
export function AntigravityIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  const clip = useId(); // several are on screen at once
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="10 10 92 92" width={size} height={size} className={className} aria-hidden="true">
      <clipPath id={clip}>
        <path d="M89.754 92.75c4.667 3.5 11.667 1.167 5.25-5.25-19.25-18.667-15.167-70-39.083-70-23.917 0-19.834 51.333-39.084 70-7 7 .584 8.75 5.25 5.25C40.171 80.5 39.004 58.917 55.921 58.917c16.916 0 15.75 21.583 33.833 33.833Z" />
      </clipPath>
      <image x="14" y="17" width="84" height="78" preserveAspectRatio="none" clipPath={`url(#${clip})`} href={ANTIGRAVITY_COLOURS} />
    </svg>
  );
}

export function BookIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" className={className}>
      <path d="M2.5 3.2c0-.4.3-.7.7-.7H7c.6 0 1 .4 1 1v9.3c0-.6-.4-1-1-1H3.2a.7.7 0 0 1-.7-.7V3.2Z" />
      <path d="M13.5 3.2c0-.4-.3-.7-.7-.7H9c-.6 0-1 .4-1 1v9.3c0-.6.4-1 1-1h3.8c.4 0 .7-.3.7-.7V3.2Z" />
    </svg>
  );
}

export function GitIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={size} height={size} className={`fill-current ${className}`} aria-hidden="true">
      <path d="M23.546 10.93L13.067.452c-.604-.603-1.582-.603-2.188 0L8.708 2.627l2.76 2.76c.645-.215 1.379-.07 1.889.441.516.515.658 1.258.438 1.9l2.658 2.66c.645-.223 1.387-.078 1.9.435.721.72.721 1.884 0 2.604-.719.719-1.881.719-2.6 0-.539-.541-.674-1.337-.404-1.996L12.86 8.955v6.525c.176.086.342.203.488.348.713.721.713 1.883 0 2.6-.719.721-1.889.721-2.609 0-.719-.719-.719-1.879 0-2.598.182-.18.387-.316.605-.406V8.835c-.217-.091-.424-.222-.6-.401-.545-.545-.676-1.342-.396-2.009L7.636 3.7.45 10.881c-.6.605-.6 1.584 0 2.189l10.48 10.477c.604.604 1.582.604 2.186 0l10.43-10.43c.605-.603.605-1.582 0-2.187" />
    </svg>
  );
}

export function GlobeIcon({ className = '' }: { className?: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M2 8h12M8 2c-1.8 1.8-1.8 10.2 0 12M8 2c1.8 1.8 1.8 10.2 0 12" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export function PlusIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M8 3.5v9M3.5 8h9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** Discard: a curved arrow back (undo), in Plus/Minus's 16-unit grid and stroke. */
export function DiscardIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M6 3.5 3 6.5l3 3M3 6.5h6.25a3.25 3.25 0 0 1 0 6.5H7.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function MinusIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M3.5 8h9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function ShellIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M3 4.5l3.5 3.5L3 11.5M8.5 12H13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function LogsIcon({ className = '' }: { className?: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M3 3h10M3 6h10M3 9h7M3 12h10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function ChevronDownIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

export function PlayIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={`fill-current ${className}`}>
      <path d="M5.2 3.4v9.2c0 .5.55.8.98.53l7.1-4.6a.63.63 0 0 0 0-1.06l-7.1-4.6a.63.63 0 0 0-.98.53Z" />
    </svg>
  );
}

export function StopIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={`fill-current ${className}`}>
      <rect x="4" y="4" width="8" height="8" rx="1.5" />
    </svg>
  );
}

export function CloseIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function ArrowLeftIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M10.5 3L5.5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ArrowRightIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M5.5 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ReloadIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.8v2.4h-2.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ScreenIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <rect x="1.8" y="2.8" width="12.4" height="8.4" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6 13.6h4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function CameraIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M2 5.2h2.4l1.2-1.7h4.8l1.2 1.7H14v7H2z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <circle cx="8" cy="8.4" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

export function CopyIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M10.5 3.5v-1h-8v8h1" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function ExternalIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M6.5 3.5H3v9.5h9.5V9.5M9.5 3h3.5v3.5M12.7 3.3L7.5 8.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ClockIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <circle cx="8" cy="8" r="5.8" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 4.8V8l2.3 1.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function TrashIcon({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
      <path d="M2.8 4.5h10.4M6.5 2.5h3M4 4.5l.7 9h6.6l.7-9M6.5 7v4M9.5 7v4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Lucide "folder": a repository.
export function FolderIcon({ className = '', size = 12 }: { className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    </svg>
  );
}
