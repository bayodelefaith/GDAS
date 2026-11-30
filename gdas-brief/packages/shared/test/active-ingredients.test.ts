import { describe, expect, it } from 'vitest';
import {
  GDAS_ACTIVE_INGREDIENTS,
  INGREDIENT_GROUPS,
  ingredientGroup,
  ingredientKey,
  knownIngredient,
} from '../src/active-ingredients';

describe('GDAS active ingredients', () => {
  it('has no two entries (names or other spellings) that mean the same thing', () => {
    const seen = new Map<string, string>();
    for (const i of GDAS_ACTIVE_INGREDIENTS) {
      for (const n of [i.name, ...(i.aliases ?? [])]) {
        const key = ingredientKey(n);
        expect(seen.get(key) ?? i.name, `"${n}" is used by two entries`).toBe(i.name);
        seen.set(key, i.name);
      }
    }
  });

  it('puts every ingredient in a known group', () => {
    for (const i of GDAS_ACTIVE_INGREDIENTS) expect(INGREDIENT_GROUPS).toContain(i.group);
  });

  it('finds an ingredient by the spellings used in the workbook', () => {
    expect(knownIngredient('Lamda-cyhalothrin')?.name).toBe('Lambda-cyhalothrin');
    expect(knownIngredient('azoxyxtrobin')?.name).toBe('Azoxystrobin');
    expect(knownIngredient('Thiocyclam hydrogen oxylate')?.name).toBe(
      'Thiocyclam hydrogen oxalate',
    );
    expect(knownIngredient('Neem oil')?.name).toBe('Azadirachtin (neem)');
    expect(ingredientGroup('Glyphosate')).toBe('Herbicide');
    expect(ingredientGroup('Something new')).toBe('Other');
  });
});
