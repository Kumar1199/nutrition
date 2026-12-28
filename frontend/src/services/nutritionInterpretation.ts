import type { Field, FoodCategory } from '../types';

export const NUTRITION_SOURCES = {
  whoHealthyDiet: {
    id: 'who-healthy-diet',
    title: 'WHO: Healthy diet',
    url: 'https://www.who.int/news-room/fact-sheets/detail/healthy-diet',
    publisher: 'World Health Organization',
    supports: ['General nutrient explanations', 'Dietary fat quality', 'Varied foods and fibre'],
  },
  whoTransFat: {
    id: 'who-trans-fat',
    title: 'WHO: Trans fat',
    url: 'https://www.who.int/news-room/fact-sheets/detail/trans-fat',
    publisher: 'World Health Organization',
    supports: ['Why trans fat is discussed', 'General replacement guidance'],
  },
  whoSodium: {
    id: 'who-sodium-reduction',
    title: 'WHO: Sodium reduction',
    url: 'https://www.who.int/news-room/fact-sheets/detail/sodium-reduction',
    publisher: 'World Health Organization',
    supports: ['Sodium and salt context', 'Why sodium is discussed'],
  },
  whoSugars: {
    id: 'who-sugars-guideline',
    title: 'WHO: Guideline on sugars intake for adults and children',
    url: 'https://www.who.int/publications/i/item/9789241549028',
    publisher: 'World Health Organization',
    supports: ['Free-sugar terminology', 'Why frequent dietary free sugars are discussed'],
  },
  icmrNin: {
    id: 'icmr-nin-dgi-2024',
    title: 'Dietary Guidelines for Indians, 2024',
    url: 'https://www.nin.res.in/dietaryguidelines/pdfjs/locale/DGI24thJune2024fin.pdf',
    publisher: 'Indian Council of Medical Research, National Institute of Nutrition',
    supports: ['Food-group variety', 'Balanced meal examples', 'Indian food context'],
  },
} as const;

export type EducationRule = {
  id: string;
  nutrient: string;
  sourceIds: string[];
  rationale: string;
  applicableUnits: string[];
  servingBases: string[];
  approvalStatus: 'not_approved_for_automated_classification';
  automatedClassificationEligible: false;
};

const bases = ['per_100_g', 'per_100_ml', 'per_serving', 'per_package', 'rda_percent'];
export const NUTRITION_EDUCATION_RULES: EducationRule[] = [
  { id: 'sugars-context-v1', nutrient: 'total_sugars', sourceIds: [NUTRITION_SOURCES.whoSugars.id, NUTRITION_SOURCES.whoHealthyDiet.id], rationale: 'Explain the label amount and distinguish total sugars from the WHO term free sugars; do not infer the free-sugar amount from this field.', applicableUnits: ['g', '%'], servingBases: bases, approvalStatus: 'not_approved_for_automated_classification', automatedClassificationEligible: false },
  { id: 'saturated-fat-context-v1', nutrient: 'saturated_fat', sourceIds: [NUTRITION_SOURCES.whoHealthyDiet.id], rationale: 'Explain that dietary fat types differ and that dietary guidance discusses replacing saturated fat with unsaturated fat; no product score or individual risk is inferred.', applicableUnits: ['g', '%'], servingBases: bases, approvalStatus: 'not_approved_for_automated_classification', automatedClassificationEligible: false },
  { id: 'trans-fat-context-v1', nutrient: 'trans_fat', sourceIds: [NUTRITION_SOURCES.whoTransFat.id, NUTRITION_SOURCES.whoHealthyDiet.id], rationale: 'Explain why trans fat is discussed in dietary guidance; the label value does not identify its source or predict an individual outcome.', applicableUnits: ['g', '%'], servingBases: bases, approvalStatus: 'not_approved_for_automated_classification', automatedClassificationEligible: false },
  { id: 'sodium-context-v1', nutrient: 'sodium', sourceIds: [NUTRITION_SOURCES.whoSodium.id], rationale: 'Explain sodium as a mineral found in foods and salt, and why overall dietary sodium is discussed; no intake total is inferred from one product.', applicableUnits: ['mg', 'g', '%'], servingBases: bases, approvalStatus: 'not_approved_for_automated_classification', automatedClassificationEligible: false },
];

export type FieldReadiness = 'verified' | 'review_required' | 'missing_value' | 'missing_unit' | 'missing_basis';
export function getFieldReadiness(field: Field, valuesReviewed: boolean): FieldReadiness {
  if (field.value === null) return 'missing_value';
  if (!field.unit.trim()) return 'missing_unit';
  if (!field.basis || field.basis === 'not_detected') return 'missing_basis';
  if (!valuesReviewed) return 'review_required';
  return 'verified';
}

export type AssessmentReadiness = {
  available: false;
  reasons: Array<'review_required' | 'missing_value' | 'missing_unit' | 'missing_basis' | 'no_approved_criteria'>;
};

export function getAssessmentReadiness(fields: Field[], valuesReviewed: boolean): AssessmentReadiness {
  const reasons: AssessmentReadiness['reasons'] = [];
  if (!valuesReviewed) reasons.push('review_required');
  if (!fields.length || fields.some(field => field.value === null)) reasons.push('missing_value');
  if (fields.some(field => !field.unit.trim())) reasons.push('missing_unit');
  if (fields.some(field => !field.basis || field.basis === 'not_detected')) reasons.push('missing_basis');
  // Education-only notes are deliberately not approved as product classification criteria.
  reasons.push('no_approved_criteria');
  return { available: false, reasons: [...new Set(reasons)] };
}

export const FOOD_CATEGORIES: FoodCategory[] = ['biscuits_cookies', 'breakfast_cereal', 'packaged_snack', 'instant_noodles', 'beverage', 'dairy', 'other'];

export function getServingRows(fields: Field[]) {
  const nutrients = [...new Set(fields.map(field => field.nutrient))];
  return nutrients.map(nutrient => ({
    nutrient,
    per100g: fields.filter(field => field.nutrient === nutrient && field.basis === 'per_100_g'),
    per100ml: fields.filter(field => field.nutrient === nutrient && field.basis === 'per_100_ml'),
    perServing: fields.filter(field => field.nutrient === nutrient && field.basis === 'per_serving'),
  }));
}

export function getCategoryGuidanceKey(category?: FoodCategory) {
  return category ?? 'category_unselected';
}
