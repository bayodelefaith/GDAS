/**
 * Active ingredients and materials in the products GDAS stocks, taken from GDAS's live agro-input inventory workbook
 * (Agro-input inventory.xlsx, Nov 2026). These are the choices offered when a product's ingredients are recorded, so the
 * advisory knowledge base links to what is actually on the shelves.
 *
 * Names only. Mode-of-action groups, rates, pre-harvest intervals and withdrawal periods are NOT here: advisory content is
 * never invented (CLAUDE.md rule 8). GDAS fills them in on the knowledge-base screens.
 *
 * `aliases` are the other spellings found in the workbook (and common ones), so imports and typed names land on the
 * same ingredient.
 */

export const INGREDIENT_GROUPS = [
  'Insecticide',
  'Fungicide',
  'Bactericide',
  'Herbicide',
  'Nematicide',
  'Molluscicide',
  'Biological',
  'Plant nutrient',
  'Biostimulant',
  'Soil amendment',
  'Adjuvant',
] as const;
export type IngredientGroup = (typeof INGREDIENT_GROUPS)[number];

export interface KnownIngredient {
  name: string;
  group: IngredientGroup;
  aliases?: readonly string[];
}

export const GDAS_ACTIVE_INGREDIENTS: readonly KnownIngredient[] = [
  // Insecticides
  { name: 'Abamectin', group: 'Insecticide' },
  { name: 'Acetamiprid', group: 'Insecticide' },
  { name: 'Bifenthrin', group: 'Insecticide' },
  { name: 'Chlorantraniliprole', group: 'Insecticide' },
  { name: 'Cypermethrin', group: 'Insecticide' },
  { name: 'Dichlorvos (DDVP)', group: 'Insecticide', aliases: ['Dichlorvos', 'DDVP'] },
  { name: 'Dimethoate', group: 'Insecticide' },
  { name: 'Dinotefuran', group: 'Insecticide' },
  { name: 'Emamectin benzoate', group: 'Insecticide', aliases: ['Emamectin'] },
  { name: 'Flubendiamide', group: 'Insecticide' },
  { name: 'Imidacloprid', group: 'Insecticide' },
  {
    name: 'Lambda-cyhalothrin',
    group: 'Insecticide',
    aliases: ['Lamda-cyhalothrin', 'Lambda cyhalothrin', 'Lamda cyhalothrin'],
  },
  { name: 'Profenofos', group: 'Insecticide' },
  { name: 'Pymetrozine', group: 'Insecticide' },
  { name: 'Spirotetramat', group: 'Insecticide' },
  { name: 'Thiamethoxam', group: 'Insecticide' },
  {
    name: 'Thiocyclam hydrogen oxalate',
    group: 'Insecticide',
    aliases: ['Thiocyclam hydrogen oxylate', 'Thiocyclam'],
  },
  { name: 'Azadirachtin (neem)', group: 'Insecticide', aliases: ['Azadirachtin', 'Neem oil'] },
  // Nematicides
  { name: 'Fluopyram', group: 'Nematicide' },
  { name: 'Oxamyl', group: 'Nematicide' },
  // Molluscicide
  { name: 'Metaldehyde', group: 'Molluscicide' },
  // Fungicides
  { name: 'Azoxystrobin', group: 'Fungicide', aliases: ['Azoxyxtrobin'] },
  { name: 'Carbendazim', group: 'Fungicide' },
  { name: 'Chlorothalonil', group: 'Fungicide' },
  { name: 'Copper oxide', group: 'Fungicide' },
  { name: 'Cymoxanil', group: 'Fungicide' },
  { name: 'Difenoconazole', group: 'Fungicide' },
  { name: 'Dimethomorph', group: 'Fungicide' },
  { name: 'Hexaconazole', group: 'Fungicide' },
  { name: 'Mancozeb', group: 'Fungicide' },
  { name: 'Metalaxyl', group: 'Fungicide' },
  { name: 'Propamocarb', group: 'Fungicide' },
  { name: 'Pyraclostrobin', group: 'Fungicide' },
  // Bactericides
  { name: 'Oxytetracycline', group: 'Bactericide' },
  { name: 'Streptomycin', group: 'Bactericide' },
  // Herbicides
  { name: 'Glufosinate ammonium', group: 'Herbicide', aliases: ['Glufosinate'] },
  { name: 'Glufosinate-P', group: 'Herbicide', aliases: ['Glufosinate P'] },
  { name: 'Glyphosate', group: 'Herbicide' },
  { name: 'Nicosulfuron', group: 'Herbicide' },
  { name: 'Paraquat dichloride', group: 'Herbicide', aliases: ['Paraquat'] },
  // Biologicals
  { name: 'Trichoderma', group: 'Biological', aliases: ['Bio-fungicide (Trichoderma)'] },
  {
    name: 'Paecilomyces lilacinus',
    group: 'Biological',
    aliases: ['Paeceiolomyces lilacinum', 'Paecilomyces lilacinum', 'Purpureocillium lilacinum'],
  },
  // Plant nutrients
  { name: 'Urea', group: 'Plant nutrient', aliases: ['Urea (46% Nitrogen)'] },
  { name: 'Calcium nitrate', group: 'Plant nutrient' },
  { name: 'Potassium nitrate', group: 'Plant nutrient' },
  { name: 'Monoammonium phosphate (MAP)', group: 'Plant nutrient', aliases: ['MAP'] },
  { name: 'Monopotassium phosphate (MKP)', group: 'Plant nutrient', aliases: ['MKP'] },
  { name: 'Single superphosphate (SSP)', group: 'Plant nutrient', aliases: ['SSP'] },
  { name: 'NPK 15-15-15', group: 'Plant nutrient', aliases: ['N-P-K (15-15-15)'] },
  { name: 'NPK 30-10-10', group: 'Plant nutrient', aliases: ['N-P-K (30-10-10)'] },
  { name: 'NPK 11-46-14', group: 'Plant nutrient', aliases: ['N-P-K (11-46-14)'] },
  { name: 'NPK 6-13-46', group: 'Plant nutrient', aliases: ['N-P-K (6-13-46)'] },
  { name: 'Water-soluble NPK', group: 'Plant nutrient' },
  { name: 'Nitrogen (foliar)', group: 'Plant nutrient', aliases: ['Nitrogen (N)'] },
  { name: 'Calcium', group: 'Plant nutrient', aliases: ['Calcium (Ca)'] },
  { name: 'Magnesium', group: 'Plant nutrient', aliases: ['Magnesium (Mg)'] },
  { name: 'Boron', group: 'Plant nutrient', aliases: ['Boron (B)'] },
  { name: 'Zinc', group: 'Plant nutrient', aliases: ['Zinc (Zn)'] },
  { name: 'Copper phosphite', group: 'Plant nutrient' },
  { name: 'Trace elements (micronutrients)', group: 'Plant nutrient', aliases: ['Trace elements'] },
  { name: 'Macro and micronutrient blend', group: 'Plant nutrient' },
  // Biostimulants
  { name: 'Humic acid', group: 'Biostimulant' },
  { name: 'Fulvic acid', group: 'Biostimulant' },
  { name: 'Free L-amino acids', group: 'Biostimulant', aliases: ['Amino acids'] },
  {
    name: 'Seaweed extract (Ascophyllum nodosum)',
    group: 'Biostimulant',
    aliases: ['Seaweed extract', 'Ascophyllum nodosum'],
  },
  { name: 'Gibberellic acid', group: 'Biostimulant' },
  { name: 'Organic biostimulant', group: 'Biostimulant' },
  // Soil amendments
  {
    name: 'Agricultural lime (calcium carbonate)',
    group: 'Soil amendment',
    aliases: ['Agricultural lime', 'Lime'],
  },
  { name: 'Neem cake', group: 'Soil amendment' },
  // Adjuvants
  {
    name: 'Surfactant (wetting agent)',
    group: 'Adjuvant',
    aliases: ['Surfactant', 'Wetting agent'],
  },
];

/** Compare names without case, spaces, hyphens or dots: "Lamda-Cyhalothrin" and "lamda cyhalothrin" are the same key. */
export const ingredientKey = (name: string): string => name.toLowerCase().replace(/[\s\-_.]/g, '');

const BY_KEY = new Map<string, KnownIngredient>();
for (const i of GDAS_ACTIVE_INGREDIENTS) {
  BY_KEY.set(ingredientKey(i.name), i);
  for (const a of i.aliases ?? []) BY_KEY.set(ingredientKey(a), i);
}

/** The GDAS list entry for a name or one of its other spellings; undefined when it is not on the list. */
export const knownIngredient = (name: string): KnownIngredient | undefined =>
  BY_KEY.get(ingredientKey(name));

/** The group of an ingredient name, or 'Other' when it is not on the GDAS list. */
export const ingredientGroup = (name: string): IngredientGroup | 'Other' =>
  knownIngredient(name)?.group ?? 'Other';
