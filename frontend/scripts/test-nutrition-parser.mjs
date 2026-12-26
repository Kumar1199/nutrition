import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNutrition } from '../src/services/nutrition.ts';

const line = (text, x, y, confidence = 0.98) => ({
  text,
  confidence,
  box: [[x, y], [x + Math.max(20, text.length * 7), y], [x + Math.max(20, text.length * 7), y + 18], [x, y + 18]],
});

test('assigns two numeric columns to each matching nutrient row without consuming the next row', () => {
  const result = parseNutrition([
    line('Nutrient', 40, 100), line('Per 100 g', 350, 100), line('Per serving', 620, 100),
    line('Protein', 40, 150), line('8.0 g', 350, 150), line('2.4 g', 620, 150),
    line('Total sugars', 40, 200), line('25.5 g', 350, 200), line('7.7 g', 620, 200),
    line('Sodium', 40, 250), line('240 mg', 350, 250), line('72 mg', 620, 250),
  ]);
  assert.deepEqual(result.fields.map(({ nutrient, value, unit, basis }) => ({ nutrient, value, unit, basis })), [
    { nutrient: 'protein', value: 8, unit: 'g', basis: 'per_100_g' },
    { nutrient: 'protein', value: 2.4, unit: 'g', basis: 'per_serving' },
    { nutrient: 'total_sugars', value: 25.5, unit: 'g', basis: 'per_100_g' },
    { nutrient: 'total_sugars', value: 7.7, unit: 'g', basis: 'per_serving' },
    { nutrient: 'sodium', value: 240, unit: 'mg', basis: 'per_100_g' },
    { nutrient: 'sodium', value: 72, unit: 'mg', basis: 'per_serving' },
  ]);
});

test('retains zeros and decimal punctuation without guessing OCR corrections', () => {
  const result = parseNutrition([
    line('Per 100 g', 350, 100), line('Trans fat', 40, 150), line('0 g', 350, 150),
    line('Sodium', 40, 200), line('0,5 mg', 350, 200),
    line('Protein', 40, 250), line('9 g', 350, 250, 0.61),
  ]);
  assert.equal(result.fields.find(field => field.nutrient === 'trans_fat')?.value, 0);
  assert.equal(result.fields.find(field => field.nutrient === 'sodium')?.value, 0.5);
  const protein = result.fields.find(field => field.nutrient === 'protein');
  assert.equal(protein?.value, 9);
  assert.equal(protein?.review_required, true);
  assert.match(protein?.source_text ?? '', /9 g/);
});

test('deduplicates repeated OCR detections and flags repeated same-basis amounts for review', () => {
  const result = parseNutrition([
    line('Per serving', 350, 100),
    line('Protein', 40, 150), line('9 g', 350, 150), line('9 g', 351, 151),
    line('Protein', 40, 200), line('8 g', 350, 200),
  ]);
  assert.equal(result.fields.filter(field => field.nutrient === 'protein').length, 2);
  assert.ok(result.fields.every(field => field.review_required));
  assert.ok(result.warnings.some(warning => warning.includes('Multiple protein values')));
});

test('records table values with unknown basis as requiring verification', () => {
  const result = parseNutrition([line('Protein', 40, 150), line('8 g', 350, 150)]);
  assert.equal(result.fields[0].basis, 'not_detected');
  assert.equal(result.fields[0].review_required, true);
  assert.ok(result.warnings.some(warning => warning.includes('Measurement basis')));
});

test('parses leading decimal points and refuses ambiguous comma grouping', () => {
  const result = parseNutrition([
    line('Protein .9 g', 40, 150),
    line('Sodium 1,000 mg', 40, 200),
  ]);
  assert.equal(result.fields.find(field => field.nutrient === 'protein')?.value, 0.9);
  assert.equal(result.fields.some(field => field.nutrient === 'sodium'), false);
  assert.ok(result.warnings.some(warning => warning.includes('decimal or thousands separator')));
});

test('does not match saturated fat inside unsaturated fatty acid labels', () => {
  const result = parseNutrition([
    line('Per 100 g', 350, 100),
    line('Unsaturated fatty acids', 40, 150), line('4.0 g', 350, 150),
    line('Saturated fat', 40, 200), line('1.2 g', 350, 200),
  ]);
  assert.deepEqual(result.fields.map(field => [field.nutrient, field.value]), [['saturated_fat', 1.2]]);
});
