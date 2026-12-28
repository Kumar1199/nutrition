import assert from 'node:assert/strict';
import test from 'node:test';
import { findNutritionTableRegion, parseNutrition } from '../src/services/nutrition.ts';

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

test('preserves 10.9, 0.9, explicit zero, nine, and their printed units', () => {
  const result = parseNutrition([
    line('Per 100 g', 350, 100),
    line('Total carbohydrates', 40, 150), line('10.9 g', 350, 150),
    line('Sodium', 40, 200), line('0.9 mg', 350, 200),
    line('Total fat', 40, 250), line('0 g', 350, 250),
    line('Protein', 40, 300), line('9 g', 350, 300),
  ]);
  assert.deepEqual(result.fields.map(field => [field.value, field.unit]), [[10.9, 'g'], [0.9, 'mg'], [0, 'g'], [9, 'g']]);
});

test('keeps missing values absent and flags values whose unit was omitted', () => {
  const result = parseNutrition([
    line('Per 100 g', 350, 100),
    line('Protein', 40, 150), line('8.0', 350, 150),
    line('Sodium', 40, 200),
  ]);
  assert.equal(result.fields.length, 1);
  assert.equal(result.fields[0].value, 8);
  assert.equal(result.fields[0].unit, '');
  assert.ok(result.fields[0].review_reasons.includes('missing_unit'));
  assert.equal(result.fields.some(field => field.nutrient === 'sodium'), false);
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

test('flags a value positioned ambiguously between serving-column headings', () => {
  const result = parseNutrition([
    line('Per 100 g', 300, 100), line('Per serving', 500, 100),
    line('Protein', 40, 150), line('9.8 g', 417, 150),
  ]);
  assert.equal(result.fields.length, 1);
  assert.equal(result.fields[0].value, 9.8);
  assert.equal(result.fields[0].review_required, true);
  assert.ok(result.fields[0].review_reasons.includes('ambiguous_column_assignment'));
});

test('finds a bounded nutrition-table crop from label, numeric, and header boxes', () => {
  const result = findNutritionTableRegion([
    line('Brand name', 700, 30),
    line('Nutrition Information', 100, 100), line('Per 100 g', 350, 130),
    line('Protein', 100, 180), line('8.0 g', 350, 180),
    line('Sodium', 100, 220), line('240 mg', 350, 220),
  ], 1000, 800);
  assert.ok(result);
  assert.ok(result.x < 100);
  assert.ok(result.y < 130);
  assert.ok(result.x + result.width > 370);
  assert.ok(result.y + result.height > 240);
  assert.ok(result.x + result.width < 700);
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

test('recognizes Indian beverage label headings for per 100 ml, per serve, and RDA per serve', () => {
  const result = parseNutrition([
    line('Per 100ml', 300, 100), line('Per serve', 480, 100), line('% RDA per serve', 650, 100),
    line('Carbohydrate', 40, 150), line('12.2 g', 300, 150), line('24.4 g', 480, 150),
    line('Added sugars', 40, 200), line('11.7 g', 300, 200), line('23.4 g', 480, 200), line('45.8%', 650, 200),
    line('Sodium', 40, 250), line('10.1 mg', 300, 250), line('20.2 mg', 480, 250), line('1%', 650, 250),
  ]);
  assert.deepEqual(result.fields.map(({ nutrient, value, unit, basis }) => [nutrient, value, unit, basis]), [
    ['total_carbohydrates', 12.2, 'g', 'per_100_ml'], ['total_carbohydrates', 24.4, 'g', 'per_serving'],
    ['added_sugars', 11.7, 'g', 'per_100_ml'], ['added_sugars', 23.4, 'g', 'per_serving'],
    ['sodium', 10.1, 'mg', 'per_100_ml'], ['sodium', 20.2, 'mg', 'per_serving'],
  ]);
  assert.ok(result.fields.every(field => field.basis !== 'rda_percent'));
});

test('flags an OCR 9 where a gram unit may have been printed without correcting it', () => {
  const result = parseNutrition([
    line('Per serve', 300, 100), line('Protein', 40, 150), line('0 9', 300, 150, 0.72),
  ]);
  assert.equal(result.fields[0].value, 0);
  assert.equal(result.fields[0].unit, '');
  assert.equal(result.fields[0].review_required, true);
  assert.match(result.fields[0].source_text, /0 9/);
  assert.ok(result.warnings.some(warning => warning.includes('unit for protein')));
});

test('retains an OCR 09 token and marks the low-confidence nutrient row for review', () => {
  const result = parseNutrition([
    line('Per 100 ml', 300, 100), line('Total fat', 40, 150), line('09', 300, 150, 0.785),
  ]);
  assert.equal(result.fields[0].value, 9);
  assert.equal(result.fields[0].source_text, 'Total fat | 09');
  assert.equal(result.fields[0].review_required, true);
});

test('surfaces near-matched energy labels for manual review without changing the value', () => {
  const result = parseNutrition([
    line('Per 100ml', 300, 100), line('EHERGY', 40, 150, 0.83), line('40kcal', 300, 150, 0.96),
  ]);
  assert.deepEqual(result.fields.map(({ nutrient, value, unit }) => [nutrient, value, unit]), [['energy', 40, 'kcal']]);
  assert.equal(result.fields[0].source_text, 'EHERGY | 40kcal');
  assert.equal(result.fields[0].review_required, true);
});

test('preserves and flags real Sprite OCR confusions instead of losing those rows', () => {
  const result = parseNutrition([
    line('PER100ml', 354, 155), line('PER SERVE', 585, 156), line('%RDA*', 599, 116),
    line('EMERGY', 41, 211), line('40kcal', 352, 213), line('4%', 650, 213),
    line('CARBOHYDRATE', 46, 257), line('10g', 352, 260),
    line('-TOTAL SUGARS', 49, 303), line('9.89', 352, 305, 0.88),
    line('-ADDED SUGARS', 57, 348), line('9.8g', 352, 350), line('39.2%', 620, 350),
    line('TOTALFAT', 44, 393), line('0g', 353, 394), line('0%', 630, 394),
    line('PROTEIN', 43, 437), line('0g', 353, 438), line('SODIUM', 40, 490), line('14mg', 352, 492),
  ]);
  assert.deepEqual(result.fields.map(({ nutrient, value, unit, basis }) => [nutrient, value, unit, basis]), [
    ['energy', 40, 'kcal', 'per_100_ml'], ['total_carbohydrates', 10, 'g', 'per_100_ml'],
    ['total_sugars', 9.89, '', 'per_100_ml'], ['added_sugars', 9.8, 'g', 'per_100_ml'],
    ['total_fat', 0, 'g', 'per_100_ml'], ['protein', 0, 'g', 'per_100_ml'], ['sodium', 14, 'mg', 'per_100_ml'],
  ]);
  assert.ok(result.fields.find(field => field.nutrient === 'energy')?.review_required);
  assert.ok(result.fields.find(field => field.nutrient === 'total_sugars')?.review_required);
  assert.ok(result.warnings.some(warning => warning.includes('EMERGY')));
  assert.ok(result.warnings.some(warning => warning.includes('unit for total_sugars')));
});
