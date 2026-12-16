/**
 * Each business unit's colour (palette option A "Harvest field", tokens `--unit-*` in styles/gdas-leaf.css): Cathedral
 * terracotta, Oda harvest gold, every farm leaf green, supply river teal, piggery deep plum, anything else neutral.
 * Colour is never the only clue: wherever it is used, the unit's name is shown beside it.
 */
export type UnitHue = 'cathedral' | 'oda' | 'farm' | 'supply' | 'piggery' | 'other';

export function unitHue(code?: string | null, type?: string | null): UnitHue {
  if (code === 'CATHEDRAL') return 'cathedral';
  if (code === 'ODA') return 'oda';
  if (type === 'FARM' || code?.endsWith('_FARM')) return 'farm';
  if (type === 'SUPPLY' || code === 'SUPPLY') return 'supply';
  if (type === 'PIGGERY' || code === 'PIGGERY') return 'piggery';
  return 'other';
}

/** The CSS colour for a unit: solid for bars and swatches, `text` for words, `soft` for a pale background. */
export const unitColour = (hue: UnitHue, shade: 'solid' | 'text' | 'soft' = 'solid') =>
  `var(--unit-${hue}${shade === 'solid' ? '' : `-${shade}`})`;
