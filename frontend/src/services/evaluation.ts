import type { Product } from '../types';

const factors: Record<string, number> = { g: 1, mg: 0.001, 'µg': 0.000001, mcg: 0.000001, kcal: 1, kj: 1 / 4.184 };
const unitKinds: Record<string, string> = { g: 'mass', mg: 'mass', 'µg': 'mass', mcg: 'mass', kcal: 'energy', kj: 'energy' };
const compatible = (a: string, b: string) => unitKinds[a.toLowerCase()] && unitKinds[a.toLowerCase()] === unitKinds[b.toLowerCase()];
const toUnit = (value: number, from: string, to: string) => compatible(from, to) ? value * factors[from.toLowerCase()] / factors[to.toLowerCase()] : null;

export type Evaluation = { rows: number; comparable: number; exact: number; unitCorrect: number; basisCorrect: number; missing: number; mae: number | null; rmse: number | null; byNutrient: { nutrient: string; n: number; exact: number; missing: number }[]; byCategory: { category: string; n: number; exact: number; missing: number }[] };

export function evaluateProducts(products: Product[]): Evaluation {
  let rows = 0, comparable = 0, exact = 0, unitCorrect = 0, basisCorrect = 0, missing = 0;
  const errors: number[] = [];
  const nutrients = new Map<string, { n: number; exact: number; missing: number }>();
  const categories = new Map<string, { n: number; exact: number; missing: number }>();
  for (const product of products) for (const truth of product.groundTruth ?? []) {
    if (!truth.nutrient.trim() || truth.value == null || !Number.isFinite(truth.value)) continue;
    rows++;
    const prediction = (product.predictions ?? []).find(field => field.nutrient.toLowerCase() === truth.nutrient.toLowerCase());
    const isMissing = !prediction || prediction.value == null;
    if (isMissing) missing++;
    const sameUnit = Boolean(prediction?.value != null && prediction.unit.toLowerCase() === truth.unit.toLowerCase());
    const sameBasis = Boolean(prediction?.value != null && prediction.basis === truth.basis);
    if (sameUnit) unitCorrect++;
    if (sameBasis) basisCorrect++;
    let exactRow = false;
    if (prediction?.value != null) {
      let predictedValue = prediction.value;
      let basisCompatible = prediction.basis === truth.basis;
      if (prediction.basis !== truth.basis && product.servingSizeValue) {
        if (prediction.basis === 'per_100_g' && truth.basis === 'per_serving' && product.servingSizeUnit === 'g') { predictedValue *= product.servingSizeValue / 100; basisCompatible = true; }
        if (prediction.basis === 'per_100_ml' && truth.basis === 'per_serving' && product.servingSizeUnit === 'ml') { predictedValue *= product.servingSizeValue / 100; basisCompatible = true; }
        if (prediction.basis === 'per_serving' && truth.basis === 'per_100_g' && product.servingSizeUnit === 'g') { predictedValue *= 100 / product.servingSizeValue; basisCompatible = true; }
        if (prediction.basis === 'per_serving' && truth.basis === 'per_100_ml' && product.servingSizeUnit === 'ml') { predictedValue *= 100 / product.servingSizeValue; basisCompatible = true; }
      }
      const normalized = toUnit(predictedValue, prediction.unit, truth.unit);
      if (basisCompatible && normalized !== null) { comparable++; const error = normalized - truth.value; errors.push(error); exactRow = Math.abs(error) < 1e-9; }
    }
    if (exactRow) exact++;
    for (const [map, key] of [[nutrients, truth.nutrient], [categories, product.category]] as const) {
      const entry = map.get(key) ?? { n: 0, exact: 0, missing: 0 };
      entry.n++; entry.exact += Number(exactRow); entry.missing += Number(isMissing); map.set(key, entry);
    }
  }
  return { rows, comparable, exact, unitCorrect, basisCorrect, missing,
    mae: errors.length ? errors.reduce((sum, error) => sum + Math.abs(error), 0) / errors.length : null,
    rmse: errors.length ? Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length) : null,
    byNutrient: [...nutrients].map(([nutrient, values]) => ({ nutrient, ...values })),
    byCategory: [...categories].map(([category, values]) => ({ category, ...values })) };
}

export function evaluationCSV(products: Product[]) {
  const rows = [['product_id','product_name','category','split','nutrient','predicted_value','ground_truth_value','predicted_unit','ground_truth_unit','predicted_basis','ground_truth_basis','prediction_status']];
  for (const product of products) for (const truth of product.groundTruth ?? []) {
    if (!truth.nutrient.trim() || truth.value == null || !Number.isFinite(truth.value)) continue;
    const predicted = (product.predictions ?? []).find(field => field.nutrient.toLowerCase() === truth.nutrient.toLowerCase());
    rows.push([product.id, product.name, product.category, product.split ?? 'development', truth.nutrient, String(predicted?.value ?? ''), String(truth.value), predicted?.unit ?? '', truth.unit, predicted?.basis ?? '', truth.basis, predicted?.value == null ? 'missing' : 'predicted']);
  }
  return rows.map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\r\n');
}
