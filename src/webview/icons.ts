const ICONS: Record<string, string> = {
  select:
    '<path d="M5 3.5 11.2 10l-3.1.5L10 16l-2.3 1-1.8-5.4L3 14.4Z" fill="currentColor" stroke="none"/>',
  pencil:
    '<path d="m4 16.2.9-3.8L13.4 4a1.4 1.4 0 0 1 2 0l1.2 1.2a1.4 1.4 0 0 1 0 2l-8.4 8.4-4.2 1.2Z"/><path d="m12.6 4.8 3.1 3.1"/>',
  line: '<path d="M4.5 15.5 15.5 4.5"/>',
  arrow: '<path d="M4.5 15.5 15.5 4.5"/><path d="M9.8 4.5h5.7v5.7"/>',
  rectangle: '<rect x="3.5" y="5" width="13" height="10" rx="1.6"/>',
  ellipse: '<ellipse cx="10" cy="10" rx="6.7" ry="5.2"/>',
  text: '<path d="M4 5h12M10 5v10M7.4 15h5.2"/>',
  note:
    '<path d="M4 4.5h12v8.2L12.7 16H4Z"/><path d="M16 12.7h-3.3V16"/><path d="M6.6 8h6.8M6.6 10.6h4.4"/>',
  image:
    '<rect x="3.4" y="4.3" width="13.2" height="11.4" rx="1.6"/><circle cx="7.1" cy="8" r="1.2"/><path d="m4.5 14 3.6-3.5 2.3 2.1 2.4-2.2 3 3.1"/>',
  eraser:
    '<path d="m4.2 12.4 6-6.2a1.5 1.5 0 0 1 2.1 0l2.5 2.5a1.5 1.5 0 0 1 0 2.1l-4.3 4.5H7.2Z"/><path d="M7.5 11.2 11 14.7M9.7 16.4h6.5"/>',
  undo: '<path d="M7.2 6.4 4.4 9.1l2.8 2.8"/><path d="M4.7 9.1h6.5a4.1 4.1 0 1 1 0 8.2H9.3"/>',
  redo: '<path d="m12.8 6.4 2.8 2.7-2.8 2.8"/><path d="M15.3 9.1H8.8a4.1 4.1 0 1 0 0 8.2h1.9"/>',
  trash:
    '<path d="M4.5 6.3h11M8 3.8h4M6.2 6.3l.7 10h6.2l.7-10M8.8 9v4.4M11.2 9v4.4"/>',
  eye: '<path d="M2.8 10s2.6-4.4 7.2-4.4 7.2 4.4 7.2 4.4-2.6 4.4-7.2 4.4S2.8 10 2.8 10Z"/><circle cx="10" cy="10" r="2.1"/>',
  eyeOff:
    '<path d="M3.4 3.7 16.5 16.3M7.1 6.2A7.7 7.7 0 0 1 10 5.6c4.6 0 7.2 4.4 7.2 4.4a12 12 0 0 1-2.1 2.5M12.8 14.3a7.8 7.8 0 0 1-2.8.5c-4.6 0-7.2-4.8-7.2-4.8a12.4 12.4 0 0 1 2.3-2.8"/><path d="M8.5 8.7a2.1 2.1 0 0 0 2.9 2.9"/>',
  palette:
    '<path d="M10 3.2a6.8 6.8 0 0 0 0 13.6c.9 0 1.5-.6 1.5-1.4 0-.4-.2-.7-.4-1-.2-.3-.4-.6-.4-1 0-.8.6-1.4 1.4-1.4h1.4a3.1 3.1 0 0 0 3.1-3.1c0-3.1-3-5.7-6.6-5.7Z"/><circle cx="6.7" cy="8.2" r=".8" fill="currentColor"/><circle cx="9.6" cy="6.2" r=".8" fill="currentColor"/><circle cx="13" cy="7.2" r=".8" fill="currentColor"/>',
  help:
    '<circle cx="10" cy="10" r="7"/><path d="M7.9 7.7a2.2 2.2 0 1 1 3.5 1.8c-.8.5-1.4 1-1.4 2"/><circle cx="10" cy="14.1" r=".7" fill="currentColor" stroke="none"/>',
  imagePlus:
    '<rect x="3.2" y="4.4" width="10.2" height="10.2" rx="1.5"/><path d="m3.2 12.1 3.3-3.1 2 1.8 2.2-2.1 2.7 2.8"/><path d="M16.5 8.5v5.3M13.9 11.2h5.2"/>',
  warning:
    '<path d="M10 3.3 17 15.4H3Z"/><path d="M10 7.4v4.2"/><circle cx="10" cy="13.7" r=".7" fill="currentColor" stroke="none"/>',
  close: '<path d="m5.2 5.2 9.6 9.6M14.8 5.2l-9.6 9.6"/>',
  locate:
    '<circle cx="10" cy="10" r="5.2"/><path d="M10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2"/>',
};

export function icon(name: keyof typeof ICONS | string, size = 18): string {
  const body = ICONS[name] ?? ICONS.select;
  return `<svg viewBox="0 0 20 20" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export const BRAND_MARK = `<svg viewBox="0 0 32 32" width="17" height="17" fill="none" aria-hidden="true">
  <rect x="3.5" y="3.5" width="25" height="25" rx="7.5" stroke="currentColor" stroke-width="2.2" opacity=".62"/>
  <path d="M9 22.5c4.2-1 4.1-9.5 8.2-10.4 3.2-.7 4.1 2.4 2.4 4.4-2.4 2.9-7.5 1.6-9.6-1.6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
</svg>`;
