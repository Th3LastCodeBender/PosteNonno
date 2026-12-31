const PATHS = {
  write: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
  inbox: 'M4 13l3-8h10l3 8v6H4v-6zM4 13h5l1.5 2.5h3L15 13h5',
  sent: 'M4 12l16-8-6 16-3-6-7-2zM11 14l9-10',
  archive: 'M4 5h16v4H4zM5.5 9v10h13V9M10 13h4',
  trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5',
  spam: 'M12 4l9 16H3l9-16zM12 10v5M12 17.2v.3',
  back: 'M19 12H5M11 6l-6 6 6 6',
  reply: 'M10 6l-6 6 6 6M4 12h10c4 0 6 2 6 6',
  forward: 'M14 6l6 6-6 6M20 12H10c-4 0-6 2-6 6',
  clip: 'M8 12l6-6a3 3 0 014 4l-8 8a5 5 0 01-7-7l7-7',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  search: 'M10.5 17a6.5 6.5 0 100-13 6.5 6.5 0 000 13zM15.5 15.5L21 21',
  folder: 'M3 6h6l2 2h10v11H3z',
  scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M3 12h18',
  read: 'M3 10l9-6 9 6v10H3zM3 10l9 6 9-6',
  unread: 'M3 6h18v13H3zM3 7l9 7 9-7',
  help: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9.3 9.5a2.7 2.7 0 115 1.4c-.7 1-2.3 1.4-2.3 3M12 16.8v.2',
  check: 'M4 13l5 5L20 6',
  plus: 'M12 5v14M5 12h14',
  settings: 'M12 9a3 3 0 100 6 3 3 0 000-6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-2.8 1.17V21a2 2 0 01-4 0v-.09a1.65 1.65 0 00-2.9-1.08l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00-1.17-2.8H3a2 2 0 010-4h.09a1.65 1.65 0 001.08-2.9l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 002.8-1.17V3a2 2 0 014 0v.09a1.65 1.65 0 002.8 1.17l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 001.17 2.8H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1.1z',
  close: 'M6 6l12 12M18 6L6 18'
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}
