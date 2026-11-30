/**
 * Which active ingredients each GDAS product contains, from GDAS's live agro-input inventory workbook (Nov 2026).
 * The base seed links these to catalogue products with the same name (when the product has no ingredients recorded yet),
 * so the advisory knowledge base can work from what is on the shelves.
 *
 * Product names and label ingredients only: no vendors, phone numbers, batches or prices.
 * Ingredient names must be on GDAS_ACTIVE_INGREDIENTS (packages/shared/src/active-ingredients.ts); a test checks this.
 *
 * Left out on purpose, because the workbook disagrees with itself or says "verify on label" (docs/PROGRESS.md,
 * "Needs GDAS input"): Dragon super 1L (paraquat in one row, glufosinate in another), Finis 1L (glyphosate/paraquat vs
 * glufosinate), Total force 20g (azoxystrobin, listed as an insecticide), Miaohaha 20ml (active not stated).
 */
export const GDAS_PRODUCT_INGREDIENTS: ReadonlyArray<{
  product: string;
  ingredients: ReadonlyArray<{ name: string; concentration?: string }>;
}> = [
  // Insecticides
  { product: 'Abolish 100ml', ingredients: [{ name: 'Abamectin', concentration: '0.3%' }] },
  { product: 'Aceta force 20g', ingredients: [{ name: 'Acetamiprid', concentration: '20% SP' }] },
  { product: 'Best Alumni 1L', ingredients: [{ name: 'Cypermethrin', concentration: '10% EC' }] },
  { product: 'Best Plastic 1L', ingredients: [{ name: 'Cypermethrin', concentration: '10% EC' }] },
  {
    product: 'Caterpillar force 100g',
    ingredients: [{ name: 'Emamectin benzoate', concentration: '5% WG' }],
  },
  { product: 'Cyper force 1L', ingredients: [{ name: 'Cypermethrin', concentration: '10% EC' }] },
  {
    product: 'Eagrow general 5g',
    ingredients: [
      { name: 'Pymetrozine', concentration: '50% WG' },
      { name: 'Dinotefuran', concentration: '20% WG' },
    ],
  },
  {
    product: 'Eagrownil 3g',
    ingredients: [
      { name: 'Chlorantraniliprole', concentration: '48% WG' },
      { name: 'Emamectin benzoate', concentration: '12% WG' },
    ],
  },
  { product: 'EagrowKL plus 1L', ingredients: [{ name: 'Bifenthrin', concentration: '4.5%' }] },
  {
    product: 'Hallakat 250ml',
    ingredients: [
      { name: 'Emamectin benzoate', concentration: '48 g/L' },
      { name: 'Acetamiprid', concentration: '64 g/L' },
    ],
  },
  {
    product: 'Imi force 250ml',
    ingredients: [{ name: 'Imidacloprid', concentration: '200 g/L SL' }],
  },
  { product: 'Kombat 1L', ingredients: [{ name: 'Lambda-cyhalothrin', concentration: '25 g/L' }] },
  {
    product: 'Magic force 1L',
    ingredients: [
      { name: 'Lambda-cyhalothrin', concentration: '15 g/L EC' },
      { name: 'Dimethoate', concentration: '300 g/L EC' },
    ],
  },
  { product: 'Mocid', ingredients: [{ name: 'Metaldehyde', concentration: '50 g/kg' }] },
  { product: 'Neem oil', ingredients: [{ name: 'Azadirachtin (neem)' }] },
  {
    product: 'Porselen 100g',
    ingredients: [{ name: 'Emamectin benzoate', concentration: '5% WG' }],
  },
  { product: 'Punch 250ml', ingredients: [{ name: 'Abamectin', concentration: '1.8% EC' }] },
  { product: 'Rocket 100ml', ingredients: [{ name: 'Bifenthrin', concentration: '25 g/L EC' }] },
  { product: 'Rocket 1L', ingredients: [{ name: 'Bifenthrin', concentration: '25 g/L EC' }] },
  {
    product: 'Sharp shooter 1L',
    ingredients: [
      { name: 'Profenofos', concentration: '40% EC' },
      { name: 'Cypermethrin', concentration: '4% EC' },
    ],
  },
  {
    product: 'Sharp shooter 250ml',
    ingredients: [
      { name: 'Profenofos', concentration: '40% EC' },
      { name: 'Cypermethrin', concentration: '4% EC' },
    ],
  },
  { product: 'Sniper 200ml', ingredients: [{ name: 'Dichlorvos (DDVP)' }] },
  {
    product: 'Super attacker 100ml',
    ingredients: [
      { name: 'Thiamethoxam', concentration: '12.6%' },
      { name: 'Lambda-cyhalothrin', concentration: '9.4%' },
    ],
  },
  {
    product: 'Tautec WG 100g',
    ingredients: [{ name: 'Emamectin benzoate', concentration: '5.7%' }],
  },
  {
    product: 'Tihan 100ml',
    ingredients: [
      { name: 'Flubendiamide', concentration: '100 g/L' },
      { name: 'Spirotetramat', concentration: '75 g/L' },
    ],
  },
  {
    product: 'Tuta force 20g',
    ingredients: [{ name: 'Thiocyclam hydrogen oxalate', concentration: '50% SP' }],
  },
  { product: 'Velum prime 250ml', ingredients: [{ name: 'Fluopyram' }] },
  { product: 'ZAP 1L', ingredients: [{ name: 'Lambda-cyhalothrin', concentration: '25 g/L' }] },
  { product: 'Wormforce', ingredients: [{ name: 'Oxamyl', concentration: '3% GR' }] },
  // Fungicides and biologicals
  { product: 'Agriguard', ingredients: [{ name: 'Trichoderma' }] },
  {
    product: 'Bactro force 50g',
    ingredients: [
      { name: 'Streptomycin', concentration: '18% WP' },
      { name: 'Oxytetracycline', concentration: '2% WP' },
    ],
  },
  {
    product: 'Banko plus',
    ingredients: [
      { name: 'Chlorothalonil', concentration: '550 g/L' },
      { name: 'Carbendazim', concentration: '100 g/L' },
    ],
  },
  {
    product: 'Blue snow 250ml',
    ingredients: [
      { name: 'Azoxystrobin', concentration: '200 g/L' },
      { name: 'Difenoconazole', concentration: '125 g/L' },
    ],
  },
  {
    product: 'CDN thunda 50g',
    ingredients: [
      { name: 'Pyraclostrobin', concentration: '6.7%' },
      { name: 'Dimethomorph', concentration: '12%' },
    ],
  },
  {
    product: 'Five star 100ml',
    ingredients: [
      { name: 'Azoxystrobin', concentration: '200 g/L' },
      { name: 'Difenoconazole', concentration: '125 g/L' },
    ],
  },
  {
    product: 'Fivestar 250ml',
    ingredients: [{ name: 'Azoxystrobin' }, { name: 'Difenoconazole' }],
  },
  {
    product: 'Flash one 500g',
    ingredients: [
      { name: 'Chlorothalonil', concentration: '30%' },
      { name: 'Cymoxanil', concentration: '6%' },
    ],
  },
  { product: 'Goro 500ml', ingredients: [{ name: 'Propamocarb', concentration: '722 g/L' }] },
  {
    product: 'Green force 250g Narrow',
    ingredients: [
      { name: 'Mancozeb', concentration: '64% WP' },
      { name: 'Metalaxyl', concentration: '8% WP' },
    ],
  },
  {
    product: 'Green force 250g wide',
    ingredients: [
      { name: 'Mancozeb', concentration: '64% WP' },
      { name: 'Metalaxyl', concentration: '8% WP' },
    ],
  },
  { product: 'Green land 250grm', ingredients: [{ name: 'Paecilomyces lilacinus' }] },
  { product: 'Hexacal 250ml', ingredients: [{ name: 'Hexaconazole' }] },
  {
    product: 'Ikore 50g',
    ingredients: [
      { name: 'Pyraclostrobin', concentration: '6.7%' },
      { name: 'Dimethomorph', concentration: '12%' },
    ],
  },
  { product: 'Ofran', ingredients: [{ name: 'Dimethomorph', concentration: '50% WP' }] },
  { product: 'Pyrash 250ml', ingredients: [{ name: 'Fluopyram', concentration: '400 g/L SC' }] },
  {
    product: 'Red force 50g Red',
    ingredients: [{ name: 'Copper oxide' }, { name: 'Metalaxyl' }],
  },
  { product: 'Red force 50g', ingredients: [{ name: 'Copper oxide' }, { name: 'Metalaxyl' }] },
  { product: 'SAAF 100g', ingredients: [{ name: 'Carbendazim' }, { name: 'Mancozeb' }] },
  {
    product: 'Saviour 50g',
    ingredients: [
      { name: 'Dimethomorph', concentration: '12%' },
      { name: 'Pyraclostrobin', concentration: '6.9%' },
    ],
  },
  { product: 'Smoke 500g', ingredients: [{ name: 'Chlorothalonil', concentration: '75% WP' }] },
  {
    product: 'Super flash 500g',
    ingredients: [
      { name: 'Chlorothalonil', concentration: '30%' },
      { name: 'Cymoxanil', concentration: '6%' },
    ],
  },
  { product: 'Z-force 1kg', ingredients: [{ name: 'Mancozeb', concentration: '80%' }] },
  { product: 'Z-force 50g', ingredients: [{ name: 'Mancozeb', concentration: '80%' }] },
  // Herbicides
  { product: 'Force up 1L', ingredients: [{ name: 'Glyphosate', concentration: '360 g/L' }] },
  { product: 'Forceup 100g', ingredients: [{ name: 'Glyphosate', concentration: '360 g/L' }] },
  {
    product: 'Para Super 1L',
    ingredients: [{ name: 'Glufosinate ammonium', concentration: '200 g/L' }],
  },
  {
    product: 'Paraforce 1L',
    ingredients: [{ name: 'Glufosinate ammonium', concentration: '200 g/L' }],
  },
  { product: 'Sarosate 1L', ingredients: [{ name: 'Glyphosate', concentration: '360 g/L' }] },
  {
    product: 'Slasha gold 1L',
    ingredients: [{ name: 'Glufosinate ammonium', concentration: '200 g/L' }],
  },
  { product: 'Slasher 1L', ingredients: [{ name: 'Glufosinate-P', concentration: '10%' }] },
  { product: 'Striker 1L', ingredients: [{ name: 'Nicosulfuron', concentration: '40 g/L' }] },
  {
    product: 'Xpresspro 1L',
    ingredients: [{ name: 'Glufosinate ammonium', concentration: '200 g/L' }],
  },
  // Fertilizers and growth boosters
  { product: 'Yaraliva Nitrabor (calcium nitrate)', ingredients: [{ name: 'Calcium nitrate' }] },
  { product: 'Agriful 1Litre', ingredients: [{ name: 'Humic acid' }, { name: 'Fulvic acid' }] },
  { product: 'Agrovert 30-10-10 1kg', ingredients: [{ name: 'NPK 30-10-10' }] },
  { product: 'Agrovert 11-46-14 1kg', ingredients: [{ name: 'NPK 11-46-14' }] },
  { product: 'Agrovert 6-13-46 1kg', ingredients: [{ name: 'NPK 6-13-46' }] },
  { product: 'Boron 20 1L', ingredients: [{ name: 'Boron' }] },
  {
    product: 'Calmag (boron)',
    ingredients: [{ name: 'Calcium' }, { name: 'Magnesium' }, { name: 'Boron' }],
  },
  { product: 'Controlphyt CU 1 Litre', ingredients: [{ name: 'Copper phosphite' }] },
  {
    product: 'Eagrow feti 1L',
    ingredients: [{ name: 'Water-soluble NPK' }, { name: 'Trace elements (micronutrients)' }],
  },
  { product: 'Foliar plus complete 1L', ingredients: [{ name: 'Macro and micronutrient blend' }] },
  { product: 'Foliar plus Urea 1Litre', ingredients: [{ name: 'Urea' }] },
  { product: 'Green world 100ml', ingredients: [{ name: 'Organic biostimulant' }] },
  { product: 'Green world 1L', ingredients: [{ name: 'Organic biostimulant' }] },
  { product: 'Gro force 10g', ingredients: [{ name: 'Macro and micronutrient blend' }] },
  { product: 'Indorama Urea 50kg', ingredients: [{ name: 'Urea', concentration: '46% N' }] },
  { product: 'Maxi calmag 25kg', ingredients: [{ name: 'Calcium' }, { name: 'Magnesium' }] },
  { product: 'Maxi crop 250ml', ingredients: [{ name: 'Seaweed extract (Ascophyllum nodosum)' }] },
  { product: 'Maxi MAP 25kg', ingredients: [{ name: 'Monoammonium phosphate (MAP)' }] },
  { product: 'MKP 25kg', ingredients: [{ name: 'Monopotassium phosphate (MKP)' }] },
  { product: 'More star 15ml', ingredients: [{ name: 'Macro and micronutrient blend' }] },
  { product: 'Multi K', ingredients: [{ name: 'Potassium nitrate', concentration: '13-0-46' }] },
  { product: 'N-Maxiforce 250ml', ingredients: [{ name: 'Nitrogen (foliar)' }] },
  { product: 'NPK 15:15:15 50kg', ingredients: [{ name: 'NPK 15-15-15' }] },
  { product: 'Haifa bonus/Poly-feed 25kg', ingredients: [{ name: 'Water-soluble NPK' }] },
  { product: 'Root star 15ml', ingredients: [{ name: 'Organic biostimulant' }] },
  { product: 'SSP fertilizer 50kg', ingredients: [{ name: 'Single superphosphate (SSP)' }] },
  {
    product: 'Super fifty 1 litre',
    ingredients: [{ name: 'Seaweed extract (Ascophyllum nodosum)' }],
  },
  { product: 'Super Gro 1L', ingredients: [{ name: 'Surfactant (wetting agent)' }] },
  { product: 'Super gro 5L', ingredients: [{ name: 'Surfactant (wetting agent)' }] },
  {
    product: 'Sweed GA 1L',
    ingredients: [{ name: 'Seaweed extract (Ascophyllum nodosum)' }, { name: 'Gibberellic acid' }],
  },
  { product: 'T-maxi force 250ml', ingredients: [{ name: 'Trace elements (micronutrients)' }] },
  {
    product: 'Tecamin Max 1litre',
    ingredients: [{ name: 'Free L-amino acids' }, { name: 'Water-soluble NPK' }],
  },
  { product: 'Tecnokel Aminocab 1litre', ingredients: [{ name: 'Calcium' }, { name: 'Boron' }] },
  { product: 'Zink 35 1L', ingredients: [{ name: 'Zinc' }] },
  { product: 'Zn-Maxi force 250ml', ingredients: [{ name: 'Zinc' }] },
  // Soil remedials
  { product: 'Lime 50kg', ingredients: [{ name: 'Agricultural lime (calcium carbonate)' }] },
  { product: 'Neem cake', ingredients: [{ name: 'Neem cake' }, { name: 'Azadirachtin (neem)' }] },
];
