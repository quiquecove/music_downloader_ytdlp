/** Iconos del reproductor (SVG de 24×24, del color del texto). */
const PATHS = {
  play: "M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z",
  pause: "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z",
  next: "M5 6.2v11.6a.8.8 0 0 0 1.2.7L15 13v4.8h2.5V6.2H15V11L6.2 5.5a.8.8 0 0 0-1.2.7Z",
  prev: "M19 6.2v11.6a.8.8 0 0 1-1.2.7L9 13v4.8H6.5V6.2H9V11l8.8-5.5a.8.8 0 0 1 1.2.7Z",
  shuffle:
    "M16 4l4 4-4 4V9h-2.2l-6 8H4v-2h2.8l6-8H16V4Zm0 10l4 4-4 4v-3h-3.2l-1.6-2.1 1.2-1.6 1.4 1.7H16v-3ZM4 7h3.8l1.8 2.4-1.2 1.6L6.8 9H4V7Z",
  repeat: "M7 7h10v3l4-4-4-4v3H5v6h2V7Zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4Z",
  volume: "M4 9v6h4l5 4V5L8 9H4Zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4ZM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6Z",
  mute: "M4 9v6h4l5 4V5L8 9H4Zm12.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4-2.7-2.7Z",
  queue: "M3 6h13v2H3V6Zm0 5h13v2H3v-2Zm0 5h9v2H3v-2Zm14-1V9l5 4-5 3v-1Z",
  close: "M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6L19 6.4 17.6 5 12 10.6 6.4 5Z",
  grip: "M9 5h2v2H9V5Zm4 0h2v2h-2V5ZM9 11h2v2H9v-2Zm4 0h2v2h-2v-2ZM9 17h2v2H9v-2Zm4 0h2v2h-2v-2Z",
  playNext: "M3 6h13v2H3V6Zm0 5h9v2H3v-2Zm0 5h9v2H3v-2Zm12-4h2v3h3v2h-3v3h-2v-3h-3v-2h3v-3Z",
  add: "M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z",
  back: "M15.4 5 8.4 12l7 7 1.4-1.4L11.2 12l5.6-5.6L15.4 5Z",
  refresh: "M17.6 6.4A8 8 0 1 0 20 12h-2a6 6 0 1 1-1.8-4.2L13 11h7V4l-2.4 2.4Z",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d={PATHS[name]} />
    </svg>
  );
}
