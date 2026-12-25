import type { Field, OCRLine } from '../types';

const aliases: Record<string, RegExp> = {
  energy: /energy|calor(?:y|ies)/i,
  total_carbohydrates: /total\s+carbohydrate|carbohydrate/i,
  total_sugars: /total\s+sugars?|(?<!added )sugars?/i,
  added_sugars: /added\s+sugars?/i,
  total_fat: /total\s+fat|(?<!saturated )(?<!trans )fat/i,
  saturated_fat: /saturated\s+fat|sat(?:urated)?\.?\s*fat/i,
  trans_fat: /trans\s+fat/i,
  protein: /protein/i,
  dietary_fibre: /dietary\s+fibre|dietary\s+fiber|fibre|fiber/i,
  sodium: /sodium/i,
  salt: /salt/i,
  cholesterol: /cholesterol/i,
};
const valuePattern = /(\d+(?:[.,]\d+)?)\s*(kcal|kj|mg|g|ml|%)?/i;
const headerPattern = /per\s*(100\s*g|100\s*ml|serving|package)|%\s*rda|rda\s*%/i;
type Located = { line: OCRLine; x: number; y: number };
const basisOf = (text: string) => {
  const raw = text.match(headerPattern)?.[0]?.toLowerCase().replaceAll(' ', '') ?? '';
  if (raw.includes('100g')) return 'per_100_g';
  if (raw.includes('100ml')) return 'per_100_ml';
  if (raw.includes('serving')) return 'per_serving';
  if (raw.includes('package')) return 'per_package';
  return raw ? 'rda_percent' : 'not_detected';
};

export function parseNutrition(lines: OCRLine[]) {
  const located: Located[] = lines.flatMap(line => {
    const points = line.box;
    if (!points.length) return [];
    const x = points.reduce((sum, point) => sum + Number(point[0]), 0) / points.length;
    const y = points.reduce((sum, point) => sum + Number(point[1]), 0) / points.length;
    return Number.isFinite(x) && Number.isFinite(y) ? [{ line, x, y }] : [];
  });
  const headers: Array<Located & { basis: string }> = [];
  const cells: Array<Located & { match: RegExpMatchArray }> = [];
  const labels: Array<Located & { nutrient: string; numeric: RegExpMatchArray | null }> = [];
  for (const point of located) {
    const text = point.line.text;
    const basis = basisOf(text);
    if (basis !== 'not_detected') headers.push({ ...point, basis });
    if (/\b\d+(?:[.,]\d+)?\s*%/.test(text) && !Object.values(aliases).some(alias => alias.test(text))) continue;
    const numeric = text.match(valuePattern);
    if (numeric && (numeric[2] || /\d/.test(text))) cells.push({ ...point, match: numeric });
    for (const [nutrient, alias] of Object.entries(aliases)) {
      if (alias.test(text)) { labels.push({ ...point, nutrient, numeric }); break; }
    }
  }

  const fields: Field[] = [];
  const consumed = new Set<OCRLine>();
  for (const label of labels) {
    let candidates: Array<{ line: OCRLine; x: number; y: number; match: RegExpMatchArray }>;
    if (label.numeric) {
      candidates = [{ line: label.line, x: label.x, y: label.y, match: label.numeric }];
      consumed.add(label.line);
    } else {
      candidates = cells.filter(cell => !consumed.has(cell.line) && Math.abs(cell.y - label.y) <= 34 && cell.x > label.x + 45)
        .sort((a, b) => Math.abs(a.y - label.y) - Math.abs(b.y - label.y) || a.x - b.x);
      if (candidates.length) {
        const bestY = candidates[0].y;
        candidates = candidates.filter(cell => Math.abs(cell.y - bestY) <= 16);
        candidates.forEach(cell => consumed.add(cell.line));
      }
    }
    const columnHeaders = headers.filter(header => header.x > label.x + 45 && Math.abs(header.y - label.y) > 12);
    for (const cell of candidates) {
      const amount = Number(cell.match[1].replace(',', '.'));
      let unit = (cell.match[2] ?? '').toLowerCase();
      if (label.nutrient === 'energy' && !unit) unit = 'kcal';
      let basis = 'not_detected';
      if (columnHeaders.length) {
        const nearest = [...columnHeaders].sort((a, b) => Math.abs(a.x - cell.x) - Math.abs(b.x - cell.x))[0];
        if (nearest.y < cell.y && cell.y - nearest.y < 1200) basis = nearest.basis;
      } else if (label.numeric) basis = basisOf(label.line.text);
      fields.push({ nutrient: label.nutrient, value: amount, unit, basis,
        source_text: `${label.line.text} | ${cell.line.text}`,
        confidence: Math.min(label.line.confidence, cell.line.confidence), status: 'ocr_extracted' });
    }
  }
  if (!located.length) {
    for (const line of lines) for (const [nutrient, alias] of Object.entries(aliases)) {
      const match = alias.exec(line.text);
      if (!match) continue;
      const numeric = line.text.slice(match.index + match[0].length).match(valuePattern);
      if (numeric) fields.push({ nutrient, value: Number(numeric[1].replace(',', '.')), unit: (numeric[2] ?? '').toLowerCase(),
        basis: basisOf(line.text), source_text: line.text, confidence: line.confidence, status: 'ocr_extracted' });
      break;
    }
  }
  const rawText = lines.map(line => line.text).join(' ');
  const serving = rawText.match(/serving\s*size\s*[:-]?\s*(\d+(?:[.,]\d+)?)\s*(g|ml)/i);
  const count = rawText.match(/servings?\s+per\s+package\s*[:-]?\s*(\d+(?:[.,]\d+)?)/i);
  const warnings = [];
  if (!fields.length) warnings.push('No nutrient values were detected. Inspect the OCR text and enter values manually; missing values are not zero.');
  if (fields.some(field => field.basis === 'not_detected')) warnings.push('Measurement basis was not detected for one or more values. Verify the label column manually.');
  warnings.push('Review every detected value against the package. OCR parsing does not resolve every table layout or serving basis.');
  return { fields, warnings, metadata: {
    serving_size_value: serving ? Number(serving[1].replace(',', '.')) : null,
    serving_size_unit: serving?.[2].toLowerCase() ?? null,
    servings_per_package: count ? Number(count[1].replace(',', '.')) : null,
  } };
}

const allergens: Record<string, RegExp> = {
  peanut: /peanuts?|groundnuts?/i, milk: /milk|dairy|whey|casein|lactose/i, soy: /soy(?:beans?)?/i,
  'wheat/gluten': /wheat|gluten|barley|rye|malt/i, egg: /eggs?/i,
  'tree nuts': /almond|cashew|walnut|pistachio|hazelnut|pecan|macadamia|pine nuts?/i,
  sesame: /sesame|til/i, mustard: /mustard/i, fish: /fish/i,
  crustaceans: /shrimp|prawn|crab|lobster|crustacean/i, sulphites: /sulphites?|sulfites?/i,
};
const matchAllergens = (text: string) => Object.entries(allergens).filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
export function identifyAllergens(lines: OCRLine[]) {
  const texts = lines.map(line => line.text); const contains: string[] = []; const mayContain: string[] = [];
  for (const text of texts) {
    if (/\bmay\s+contain|\btraces?\s+of|shared\s+(?:equipment|facility)|same\s+facility/i.test(text)) mayContain.push(...matchAllergens(text));
    else if (/\bcontains\s*:/i.test(text)) contains.push(...matchAllergens(text.split(':').slice(1).join(':')));
  }
  const source = texts.join('\n');
  const ingredientText = source.match(/ingredients?\s*:\s*(.*?)(?:allergen|contains\s*:|nutrition\s+information|$)/is)?.[1] ?? '';
  const ingredients = matchAllergens(ingredientText).filter(name => !contains.includes(name) && !mayContain.includes(name));
  return { contains: [...new Set(contains)].sort(), may_contain: [...new Set(mayContain)].sort(), potential_from_ingredients: [...new Set(ingredients)].sort(),
    status: contains.length || mayContain.length || ingredients.length ? 'information_detected' : 'information_not_detected',
    source_text: source, warning: 'Absence of detected allergen text does not establish that the product is allergen-free. Verify the package.' };
}

const units: Record<string, { group: string; factor: number }> = {
  g: { group: 'mass', factor: 1 }, mg: { group: 'mass', factor: 0.001 }, µg: { group: 'mass', factor: 0.000001 }, mcg: { group: 'mass', factor: 0.000001 },
  kcal: { group: 'energy', factor: 1 }, kj: { group: 'energy', factor: 1 / 4.184 },
};
export function normalizeNutrient(field: Field, targetBasis: string, servingSizeValue?: number | null, servingSizeUnit?: string | null, targetUnit?: string) {
  const sourceUnit = field.unit.toLowerCase().trim(); const destinationUnit = (targetUnit ?? field.unit).toLowerCase().trim();
  const source = units[sourceUnit], destination = units[destinationUnit];
  if (sourceUnit !== destinationUnit && (!source || !destination || source.group !== destination.group))
    throw new Error(`Cannot convert ${field.unit} to ${destinationUnit}.`);
  const declaredValue = field.value * (source && destination ? source.factor / destination.factor : 1);
  const result = { nutrient: field.nutrient, declared_value: declaredValue, unit: destinationUnit,
    declared_basis: field.basis, target_basis: targetBasis, status: field.basis === targetBasis ? 'declared' : 'calculated' };
  if (field.basis === targetBasis) return { ...result, value: declaredValue, calculated: false };
  if (servingSizeValue !== undefined && servingSizeValue !== null && servingSizeValue <= 0)
    return { ...result, calculated: false, reason: 'Serving size must be greater than zero.' };
  let factor: number;
  if (targetBasis === 'per_serving') {
    if (servingSizeValue == null || !servingSizeUnit) return { ...result, calculated: false, reason: 'Serving size is required.' };
    if (field.basis === 'per_100_g' && servingSizeUnit.toLowerCase() === 'g') factor = servingSizeValue / 100;
    else if (field.basis === 'per_100_ml' && servingSizeUnit.toLowerCase() === 'ml') factor = servingSizeValue / 100;
    else return { ...result, calculated: false, reason: 'Serving size must use the same mass or volume dimension as the declared basis.' };
  } else if (field.basis === 'per_serving') {
    if (servingSizeValue == null || !servingSizeUnit) return { ...result, calculated: false, reason: 'Serving size is required.' };
    if (targetBasis === 'per_100_g' && servingSizeUnit.toLowerCase() === 'g') factor = 100 / servingSizeValue;
    else if (targetBasis === 'per_100_ml' && servingSizeUnit.toLowerCase() === 'ml') factor = 100 / servingSizeValue;
    else return { ...result, calculated: false, reason: 'Serving size must use the same mass or volume dimension as the target basis.' };
  } else return { ...result, calculated: false, reason: 'Only per-serving and matching per-100 mass/volume bases can be converted.' };
  return { ...result, value: declaredValue * factor, calculated: true };
}
