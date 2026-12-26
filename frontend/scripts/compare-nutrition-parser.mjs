import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNutrition } from '../src/services/nutrition.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const reportPath = resolve(root, 'research/browser_onnx_comparison/comparison_report.json');
const baseline = JSON.parse(readFileSync(reportPath, 'utf8'));
if (!baseline.comparisons?.length) throw new Error('Run npm run test:browser-ocr in dev mode first to create the genuine 16-image comparison report.');
const valueKey = field => `${field.nutrient}|${field.basis}|${field.unit}|${Number(field.value).toPrecision(9)}`;
const comparison = baseline.comparisons.map(sample => {
  const old = parseNutritionLegacy(sample.browser_lines_detail);
  const next = parseNutrition(sample.browser_lines_detail);
  const reference = new Set(sample.python_field_predictions.map(valueKey));
  const oldKeys = new Set(old.fields.map(valueKey));
  const newKeys = new Set(next.fields.map(valueKey));
  const countMatches = keys => [...keys].filter(key => reference.has(key)).length;
  return {
    id: sample.id,
    python_reference_fields: reference.size,
    original_parser_fields: oldKeys.size,
    original_exact_matches: countMatches(oldKeys),
    updated_parser_fields: newKeys.size,
    updated_exact_matches: countMatches(newKeys),
    updated_review_flags: next.fields.filter(field => field.review_required).length,
    updated_warnings: next.warnings,
  };
});
const result = {
  note: 'Parser-only comparison using the same previously recorded genuine browser OCR lines. Agreement is with the Python parser output, not ground truth or OCR accuracy.',
  samples: comparison.length,
  original_exact_matches: comparison.reduce((sum, sample) => sum + sample.original_exact_matches, 0),
  updated_exact_matches: comparison.reduce((sum, sample) => sum + sample.updated_exact_matches, 0),
  python_reference_fields: comparison.reduce((sum, sample) => sum + sample.python_reference_fields, 0),
  per_sample: comparison,
};
const outputDir = resolve(root, 'research/browser_onnx_comparison');
mkdirSync(outputDir, { recursive: true });
writeFileSync(resolve(outputDir, 'parser_comparison.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ samples: result.samples, original_exact_matches: result.original_exact_matches, updated_exact_matches: result.updated_exact_matches, python_reference_fields: result.python_reference_fields, output: resolve(outputDir, 'parser_comparison.json') }, null, 2));

function parseNutritionLegacy(lines) {
  const aliases = {
    energy: /energy|calor(?:y|ies)/i, total_carbohydrates: /total\s+carbohydrate|carbohydrate/i,
    total_sugars: /total\s+sugars?|(?<!added )sugars?/i, added_sugars: /added\s+sugars?/i,
    total_fat: /total\s+fat|(?<!saturated )(?<!trans )fat/i, saturated_fat: /saturated\s+fat|sat(?:urated)?\.?\s*fat/i,
    trans_fat: /trans\s+fat/i, protein: /protein/i, dietary_fibre: /dietary\s+fibre|dietary\s+fiber|fibre|fiber/i,
    sodium: /sodium/i, salt: /salt/i, cholesterol: /cholesterol/i,
  };
  const valuePattern = /(\d+(?:[.,]\d+)?)\s*(kcal|kj|mg|g|ml|%)?/i;
  const headerPattern = /per\s*(100\s*g|100\s*ml|serving|package)|%\s*rda|rda\s*%/i;
  const basis = text => {
    const value = text.match(headerPattern)?.[0]?.toLowerCase().replaceAll(' ', '') ?? '';
    return value.includes('100g') ? 'per_100_g' : value.includes('100ml') ? 'per_100_ml' : value.includes('serving') ? 'per_serving' : value.includes('package') ? 'per_package' : value ? 'rda_percent' : 'not_detected';
  };
  const located = lines.flatMap(line => {
    const points = line.box ?? [];
    if (!points.length) return [];
    const x = points.reduce((sum, point) => sum + Number(point[0]), 0) / points.length;
    const y = points.reduce((sum, point) => sum + Number(point[1]), 0) / points.length;
    return [{ line, x, y }];
  });
  const headers = []; const cells = []; const labels = [];
  for (const point of located) {
    const text = point.line.text; const declaredBasis = basis(text);
    if (declaredBasis !== 'not_detected') headers.push({ ...point, basis: declaredBasis });
    if (/\b\d+(?:[.,]\d+)?\s*%/.test(text) && !Object.values(aliases).some(alias => alias.test(text))) continue;
    const numeric = text.match(valuePattern);
    if (numeric && (numeric[2] || /\d/.test(text))) cells.push({ ...point, match: numeric });
    for (const [nutrient, alias] of Object.entries(aliases)) if (alias.test(text)) { labels.push({ ...point, nutrient, numeric }); break; }
  }
  const fields = []; const consumed = new Set();
  for (const label of labels) {
    let candidates;
    if (label.numeric) { candidates = [{ ...label, match: label.numeric }]; consumed.add(label.line); }
    else {
      candidates = cells.filter(cell => !consumed.has(cell.line) && Math.abs(cell.y - label.y) <= 34 && cell.x > label.x + 45)
        .sort((a, b) => Math.abs(a.y - label.y) - Math.abs(b.y - label.y) || a.x - b.x);
      if (candidates.length) { const y = candidates[0].y; candidates = candidates.filter(cell => Math.abs(cell.y - y) <= 16); candidates.forEach(cell => consumed.add(cell.line)); }
    }
    const columnHeaders = headers.filter(header => header.x > label.x + 45 && Math.abs(header.y - label.y) > 12);
    for (const cell of candidates) {
      let unit = (cell.match[2] ?? '').toLowerCase();
      if (label.nutrient === 'energy' && !unit) unit = 'kcal';
      let declaredBasis = 'not_detected';
      if (columnHeaders.length) { const nearest = [...columnHeaders].sort((a, b) => Math.abs(a.x - cell.x) - Math.abs(b.x - cell.x))[0]; if (nearest.y < cell.y && cell.y - nearest.y < 1200) declaredBasis = nearest.basis; }
      else if (label.numeric) declaredBasis = basis(label.line.text);
      fields.push({ nutrient: label.nutrient, value: Number(cell.match[1].replace(',', '.')), unit, basis: declaredBasis, source_text: `${label.line.text} | ${cell.line.text}`, confidence: Math.min(label.line.confidence, cell.line.confidence), status: 'ocr_extracted' });
    }
  }
  return { fields };
}
