import type { Field, OCRLine } from '../types';

const aliases: Record<string, RegExp> = {
  energy: /energy|e[hm]ergy|calor(?:y|ies)/i,
  total_carbohydrates: /total\s+carbohydrates?|carbohydrates?/i,
  total_sugars: /total\s+sugars?|(?<!added )sugars?/i,
  added_sugars: /added\s+sugars?/i,
  total_fat: /total\s*fat|(?<!saturated )(?<!trans )fat/i,
  saturated_fat: /saturated\s+fat|sat(?:urated)?\.?\s*fat/i,
  trans_fat: /trans\s+fat/i,
  protein: /protein/i,
  dietary_fibre: /dietary\s+fibre|dietary\s+fiber|fibre|fiber/i,
  sodium: /sodium/i,
  salt: /salt/i,
  cholesterol: /cholesterol/i,
};
const valuePattern = /(?<![\d.,])((?:\d+(?:[.,]\d+)?|[.,]\d+))\s*(kcal|kj|mg|g|ml|%)?/i;
const headerPattern = /per\s*(100\s*g|100\s*ml|serv(?:e|ing)|package)|%\s*rda|rda\s*%|rda\s+per\s+serv(?:e|ing)/i;
const aliasPattern = (alias: RegExp) => new RegExp(`(?<![\\w])(?:${alias.source})(?![\\w])`, 'i');
type Located = { line: OCRLine; x: number; y: number; index: number };
const basisOf = (text: string) => {
  const raw = text.match(headerPattern)?.[0]?.toLowerCase().replaceAll(' ', '') ?? '';
  if (raw.includes('100g')) return 'per_100_g';
  if (raw.includes('100ml')) return 'per_100_ml';
  if (raw.includes('rda')) return 'rda_percent';
  if (raw.includes('serv')) return 'per_serving';
  if (raw.includes('package')) return 'per_package';
  return raw ? 'rda_percent' : 'not_detected';
};

export function parseNutrition(lines: OCRLine[]) {
  const located: Located[] = lines.flatMap((line, index) => {
    const points = line.box;
    if (!points.length) return [];
    const x = points.reduce((sum, point) => sum + Number(point[0]), 0) / points.length;
    const y = points.reduce((sum, point) => sum + Number(point[1]), 0) / points.length;
  return Number.isFinite(x) && Number.isFinite(y) ? [{ line, x, y, index }] : [];
  });
  const headers: Array<Located & { basis: string }> = [];
  const cells: Array<Located & { match: RegExpMatchArray }> = [];
  const labels: Array<Located & { nutrient: string; numeric: RegExpMatchArray | null }> = [];
  for (const point of located) {
    const text = point.line.text;
    const basis = basisOf(text);
    if (basis !== 'not_detected') headers.push({ ...point, basis });
    if (/\b\d+(?:[.,]\d+)?\s*%/.test(text) && !Object.values(aliases).some(alias => aliasPattern(alias).test(text))) continue;
    const numeric = text.match(valuePattern);
    if (numeric && (numeric[2] || /\d/.test(text))) cells.push({ ...point, match: numeric });
    for (const [nutrient, alias] of Object.entries(aliases)) {
      if (aliasPattern(alias).test(text)) { labels.push({ ...point, nutrient, numeric }); break; }
    }
  }

  const fields: Field[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  const rowTolerance = (label: Located) => Math.max(12, Math.min(34, Math.round((label.line.box.length ? Math.max(...label.line.box.map(point => Number(point[1]))) - Math.min(...label.line.box.map(point => Number(point[1]))) : 20) * 0.85)));
  for (const label of labels) {
    let candidates: Array<{ line: OCRLine; x: number; y: number; match: RegExpMatchArray }>;
    if (label.numeric) {
      candidates = [{ line: label.line, x: label.x, y: label.y, match: label.numeric }];
    } else {
      const tolerance = rowTolerance(label);
      const sameRow = cells.filter(cell => cell.index !== label.index && Math.abs(cell.y - label.y) <= tolerance && cell.x > label.x + 8)
        .sort((a, b) => a.x - b.x);
      const closeToNextLabel = (cell: typeof sameRow[number]) => labels.some(other => other.index !== label.index && Math.abs(other.y - label.y) <= tolerance && other.x > label.x && other.x < cell.x);
      candidates = sameRow.filter(cell => !closeToNextLabel(cell)).map(cell => ({ line: cell.line, x: cell.x, y: cell.y, match: cell.match }));
      if (!candidates.length && sameRow.some(closeToNextLabel)) warnings.push(`Could not safely assign a value to ${label.nutrient}; review the source table row.`);
    }
    const columnHeaders = headers.filter(header => header.x > label.x + 8 && header.y < label.y && label.y - header.y < 1200)
      .sort((a, b) => a.x - b.x);
    for (const cell of candidates) {
      if (/^\d{1,3},\d{3}$/.test(cell.match[1])) {
        warnings.push(`The comma in “${cell.match[0]}” could be a decimal or thousands separator; enter the label value manually.`);
        continue;
      }
      const amount = Number(cell.match[1].replace(',', '.'));
      let unit = (cell.match[2] ?? '').toLowerCase();
      const trailing = cell.line.text.slice((cell.match.index ?? 0) + cell.match[0].length).trim();
      const suspiciousUnitGlyph = !unit && /^(?:9|g\b|m9\b|m\s*9\b)/i.test(trailing);
      const missingUnit = !unit && label.nutrient !== 'energy';
      const suspectLabel = label.nutrient === 'energy' && /\be[hm]ergy\b/i.test(label.line.text);
      if (label.nutrient === 'energy' && !unit) unit = 'kcal';
      let basis = label.numeric ? basisOf(label.line.text) : 'not_detected';
      let ambiguousColumn = false;
      if (!label.numeric && columnHeaders.length) {
        const rankedHeaders = [...columnHeaders].sort((a, b) => Math.abs(a.x - cell.x) - Math.abs(b.x - cell.x));
        const nearest = rankedHeaders[0];
        if (Math.abs(nearest.x - cell.x) < Math.max(80, Math.abs(cell.x - label.x) * 0.65)) basis = nearest.basis;
        if (rankedHeaders.length > 1) {
          const firstDistance = Math.abs(rankedHeaders[0].x - cell.x);
          const secondDistance = Math.abs(rankedHeaders[1].x - cell.x);
          ambiguousColumn = secondDistance - firstDistance < Math.max(20, Math.min(50, firstDistance * 0.2));
        }
      }
      const key = `${label.nutrient}|${basis}|${amount}|${unit}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const suspicious = /[.,]\d{4,}/.test(cell.match[1]);
      const reviewReasons: string[] = [];
      if (suspicious) reviewReasons.push('unusual_decimal_length');
      if (suspiciousUnitGlyph) reviewReasons.push('possible_unit_glyph_confusion');
      if (missingUnit) reviewReasons.push('missing_unit');
      if (suspectLabel) reviewReasons.push('possible_nutrient_label_misread');
      if (label.line.confidence < 0.85 || cell.line.confidence < 0.85) reviewReasons.push('low_ocr_confidence');
      if (basis === 'not_detected') reviewReasons.push('basis_not_detected');
      if (ambiguousColumn) reviewReasons.push('ambiguous_column_assignment');
      fields.push({ nutrient: label.nutrient, value: amount, unit, basis,
        source_text: `${label.line.text} | ${cell.line.text}`,
        confidence: Math.min(label.line.confidence, cell.line.confidence), status: 'ocr_extracted',
        source_boxes: label.numeric ? [label.line.box] : [label.line.box, cell.line.box],
        review_required: reviewReasons.length > 0, review_reasons: reviewReasons });
      if (ambiguousColumn) warnings.push(`The value for ${label.nutrient} is close to more than one column heading; verify its serving basis.`);
      if (suspiciousUnitGlyph || missingUnit) warnings.push(`The unit for ${label.nutrient} is missing or may have been misread; inspect the original label (the OCR text was not corrected).`);
      if (suspectLabel) warnings.push(`The OCR label “${label.line.text}” may be a misread of energy; verify the source text and value.`);
    }
  }
  const nutrientBases = new Map<string, Field[]>();
  for (const field of fields) {
    const key = `${field.nutrient}|${field.basis}`;
    nutrientBases.set(key, [...(nutrientBases.get(key) ?? []), field]);
  }
  for (const [key, duplicates] of nutrientBases) {
    if (duplicates.length < 2) continue;
    warnings.push(`Multiple ${key.split('|')[0].replaceAll('_', ' ')} values were detected for ${key.split('|')[1]}; verify the label columns.`);
    for (const field of duplicates) { field.review_required = true; field.review_reasons = [...new Set([...(field.review_reasons ?? []), 'duplicate_same_basis_values'])]; }
  }
  if (!located.length) {
    for (const line of lines) for (const [nutrient, alias] of Object.entries(aliases)) {
      const match = aliasPattern(alias).exec(line.text);
      if (!match) continue;
      const numeric = line.text.slice(match.index + match[0].length).match(valuePattern);
      if (numeric) {
        if (/^\d{1,3},\d{3}$/.test(numeric[1])) { warnings.push(`The comma in “${numeric[0]}” could be a decimal or thousands separator; enter the label value manually.`); break; }
        fields.push({ nutrient, value: Number(numeric[1].replace(',', '.')), unit: (numeric[2] ?? '').toLowerCase(),
          basis: basisOf(line.text), source_text: line.text, confidence: line.confidence, status: 'ocr_extracted',
          review_required: line.confidence < 0.85 || basisOf(line.text) === 'not_detected' || /[.,]\d{4,}/.test(numeric[1]) });
      }
      break;
    }
  }
  const rawText = lines.map(line => line.text).join(' ');
  const serving = rawText.match(/serving\s*size\s*[:-]?\s*(\d+(?:[.,]\d+)?)\s*(g|ml)/i);
  const count = rawText.match(/servings?\s+per\s+package\s*[:-]?\s*(\d+(?:[.,]\d+)?)/i);
  if (!fields.length) warnings.push('No nutrient values were detected. Inspect the OCR text and enter values manually; missing values are not zero.');
  if (fields.some(field => field.basis === 'not_detected')) warnings.push('Measurement basis was not detected for one or more values. Verify the label column manually.');
  warnings.push('Review every detected value against the package. OCR parsing does not resolve every table layout or serving basis.');
  return { fields, warnings, metadata: {
    serving_size_value: serving ? Number(serving[1].replace(',', '.')) : null,
    serving_size_unit: serving?.[2].toLowerCase() ?? null,
    servings_per_package: count ? Number(count[1].replace(',', '.')) : null,
  } };
}

export function findNutritionTableRegion(lines: OCRLine[], imageWidth: number, imageHeight: number) {
  const located = lines.map((line, index) => {
    if (!line.box.length) return null;
    const xs = line.box.map(point => Number(point[0]));
    const ys = line.box.map(point => Number(point[1]));
    return { line, index, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  }).filter((item): item is NonNullable<typeof item> => Boolean(item));
  const nutrientLines = located.filter(item => Object.values(aliases).some(alias => aliasPattern(alias).test(item.line.text)));
  if (!nutrientLines.length) return null;
  const firstY = Math.min(...nutrientLines.map(item => item.y0));
  const headers = located.filter(item => basisOf(item.line.text) !== 'not_detected' && item.y0 <= firstY && firstY - item.y1 < 320);
  const related = new Map<number, typeof located[number]>();
  for (const label of nutrientLines) {
    related.set(label.index, label);
    const height = Math.max(12, label.y1 - label.y0);
    const tolerance = Math.max(12, Math.min(34, Math.round(height * 0.85)));
    for (const cell of located) {
      const numeric = cell.line.text.match(valuePattern);
      if (numeric && Math.abs(cell.y - label.y) <= tolerance && cell.x > label.x + 8) related.set(cell.index, cell);
    }
  }
  for (const header of headers) related.set(header.index, header);
  const cells = [...related.values()];
  const x0 = Math.max(0, Math.floor(Math.min(...cells.map(item => item.x0)) - Math.max(16, imageWidth * 0.025)));
  const y0 = Math.max(0, Math.floor(Math.min(...cells.map(item => item.y0)) - Math.max(16, imageHeight * 0.025)));
  const x1 = Math.min(imageWidth, Math.ceil(Math.max(...cells.map(item => item.x1)) + Math.max(16, imageWidth * 0.025)));
  const y1 = Math.min(imageHeight, Math.ceil(Math.max(...cells.map(item => item.y1)) + Math.max(16, imageHeight * 0.025)));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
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
  if (field.value == null) return { nutrient: field.nutrient, declared_value: null, unit: destinationUnit, declared_basis: field.basis, target_basis: targetBasis, status: 'missing', calculated: false, reason: 'The label value is missing; it is not zero.' };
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
