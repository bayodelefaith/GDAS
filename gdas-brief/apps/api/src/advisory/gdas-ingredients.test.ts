import { describe, expect, it } from 'vitest';
import { knownIngredient } from '@gdas/shared';
import { GDAS_PRODUCT_INGREDIENTS } from '../../prisma/seed/gdas-product-ingredients';

describe('GDAS product ingredients (seed data from the live inventory workbook)', () => {
  it('uses only ingredients on the GDAS list, by their main name', () => {
    for (const p of GDAS_PRODUCT_INGREDIENTS)
      for (const i of p.ingredients)
        expect(knownIngredient(i.name)?.name, `${p.product}: ${i.name}`).toBe(i.name);
  });

  it('lists each product once, and each ingredient once per product', () => {
    const names = GDAS_PRODUCT_INGREDIENTS.map((p) => p.product.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    for (const p of GDAS_PRODUCT_INGREDIENTS) {
      const ing = p.ingredients.map((i) => i.name);
      expect(new Set(ing).size, p.product).toBe(ing.length);
    }
  });
});
