export const PARAMETER_COLORS = [
  '#4ea1ff',
  '#ffb454',
  '#5dd39e',
  '#ff6b81',
  '#b58cff',
  '#f4d35e',
  '#4dd0e1',
  '#ff8a65',
  '#9ccc65',
  '#f06292',
  '#90a4ae',
  '#ffd54f',
];

export function parameterColor(index: number): string {
  return PARAMETER_COLORS[((index % PARAMETER_COLORS.length) + PARAMETER_COLORS.length) % PARAMETER_COLORS.length];
}

export function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((char) => char + char)
          .join('')
      : cleaned;
  const value = Number.parseInt(full, 16);
  if (!Number.isFinite(value)) return `rgba(78, 161, 255, ${alpha})`;
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
