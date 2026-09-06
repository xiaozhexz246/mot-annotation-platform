const palette = [
  '#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c',
  '#0891b2', '#db2777', '#65a30d', '#7c3aed', '#0f766e',
];

export function trackColor(id: string): string {
  const hash = [...id].reduce((total, character) => total + character.charCodeAt(0), 0);
  return palette[Math.abs(hash) % palette.length];
}
