/** Iconos del reproductor (SVG de 24×24, del color del texto). */
const PATHS = {
  phone: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm0 3v12h8V5H8Zm3 13.2v1.6h2v-1.6h-2Z",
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
  expand: "M4 4h6v2H7.4l3.3 3.3-1.4 1.4L6 7.4V10H4V4Zm10 0h6v6h-2V7.4l-3.3 3.3-1.4-1.4L16.6 6H14V4ZM9.3 13.3l1.4 1.4L7.4 18H10v2H4v-6h2v2.6l3.3-3.3Zm5.4 0 3.3 3.3V14h2v6h-6v-2h2.6l-3.3-3.3 1.4-1.4Z",
  collapse: "M9 3h2v8H3V9h4.6L3.3 4.7l1.4-1.4L9 7.6V3Zm10.7.3 1.4 1.4L16.4 9H21v2h-8V3h2v4.6l4.7-4.3ZM3 13h8v8H9v-4.6l-4.3 4.3-1.4-1.4L7.6 15H3v-2Zm10 0h8v2h-4.6l4.3 4.3-1.4 1.4-4.3-4.3V21h-2v-8Z",
  heart:
    "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35Z",
  heartOutline:
    "M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3Zm-4.4 15.55-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05Z",
  playlist: "M3 6h12v2H3V6Zm0 5h12v2H3v-2Zm0 5h7v2H3v-2ZM17 6h5v2h-3v8.5a2.5 2.5 0 1 1-2-2.45V6Z",
  pip: "M3 5h18v14H3V5Zm2 2v10h14V7H5Zm6 4h7v5h-7v-5Z",
  settings: "M4 6h9v2H4V6Zm13 0h3v2h-3V6Zm-3-2h2v6h-2V4ZM4 16h3v2H4v-2Zm7 0h9v2h-9v-2Zm-3-2h2v6H8v-6Z",
  lyrics: "M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm1 2v9h14V6H5Zm2 2h10v1.8H7V8Zm0 3.2h7V13H7v-1.8Z",
  sleep: "M20.4 14.6A8.6 8.6 0 0 1 9.4 3.6a.6.6 0 0 0-.8-.7 9.6 9.6 0 1 0 12.5 12.5.6.6 0 0 0-.7-.8Z",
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
