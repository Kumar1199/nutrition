import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getAssessmentReadiness,
  getFieldReadiness,
  getServingRows,
  NUTRITION_EDUCATION_RULES,
  NUTRITION_SOURCES,
} from '../src/services/nutritionInterpretation.ts';

const field = (overrides = {}) => ({
  nutrient: 'total_sugars', value: 12.5, unit: 'g', basis: 'per_100_g',
  source_text: 'Total sugars | 12.5 g', confidence: 0.91, status: 'ocr_extracted',
  review_required: false, review_reasons: [], ...overrides,
});

test('missing values are unavailable and never treated as zero', () => {
  const missing = field({ value: null });
  assert.equal(getFieldReadiness(missing, true), 'missing_value');
  assert.ok(getAssessmentReadiness([missing], true).reasons.includes('missing_value'));
  assert.equal(getFieldReadiness(field({ value: 0 }), true), 'verified');
});

test('zero values stay explicit and do not become missing', () => {
  const zero = field({ value: 0 });
  assert.equal(getFieldReadiness(zero, true), 'verified');
  assert.ok(!getAssessmentReadiness([zero], true).reasons.includes('missing_value'));
});

test('different serving bases remain separate without normalization', () => {
  const rows = getServingRows([
    field({ value: 12.5, basis: 'per_100_g' }),
    field({ value: 3.75, basis: 'per_serving' }),
    field({ value: 25, unit: 'g', basis: 'per_100_ml' }),
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].per100g.map(item => item.value), [12.5]);
  assert.deepEqual(rows[0].per100ml.map(item => item.value), [25]);
  assert.deepEqual(rows[0].perServing.map(item => item.value), [3.75]);
  assert.equal(rows[0].per100g[0].basis, 'per_100_g');
  assert.equal(rows[0].perServing[0].basis, 'per_serving');
});

test('missing units and serving bases block assessment and remain distinguishable', () => {
  const noUnit = field({ unit: '' });
  const noBasis = field({ basis: 'not_detected' });
  assert.equal(getFieldReadiness(noUnit, true), 'missing_unit');
  assert.equal(getFieldReadiness(noBasis, true), 'missing_basis');
  const readiness = getAssessmentReadiness([noUnit, noBasis], true);
  assert.ok(readiness.reasons.includes('missing_unit'));
  assert.ok(readiness.reasons.includes('missing_basis'));
  assert.ok(readiness.reasons.includes('no_approved_criteria'));
  assert.equal(readiness.available, false);
});

test('OCR uncertainty is pending until user review and remains in provenance after review', () => {
  const uncertain = field({ confidence: 0.61, review_required: true, review_reasons: ['low_ocr_confidence'] });
  assert.equal(getFieldReadiness(uncertain, false), 'review_required');
  assert.equal(getFieldReadiness(uncertain, true), 'verified');
  assert.equal(uncertain.review_required, true);
  assert.deepEqual(uncertain.review_reasons, ['low_ocr_confidence']);
});

test('education rules retain source, rationale, units, bases, and excluded approval status', () => {
  assert.deepEqual(NUTRITION_EDUCATION_RULES.map(rule => rule.nutrient).sort(), ['saturated_fat', 'sodium', 'total_sugars', 'trans_fat']);
  for (const rule of NUTRITION_EDUCATION_RULES) {
    assert.ok(rule.sourceIds.length > 0);
    assert.ok(rule.sourceIds.every(sourceId => Object.values(NUTRITION_SOURCES).some(source => source.id === sourceId)));
    assert.ok(rule.rationale.length > 0);
    assert.ok(rule.applicableUnits.length > 0);
    assert.ok(rule.servingBases.includes('per_serving'));
    assert.equal(rule.approvalStatus, 'not_approved_for_automated_classification');
    assert.equal(rule.automatedClassificationEligible, false);
  }
});
