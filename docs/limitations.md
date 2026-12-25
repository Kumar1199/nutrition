# Limitations

- Nutrient extraction now associates OCR boxes with nearby label rows and column headers, but remains heuristic and English-alias based. Every extracted value requires human review.
- Orientation correction and perspective correction are not currently automatic; preprocessing is intentionally mild.
- The OCR pipeline consumes substantial memory during initialization and may cold-start slowly on CPU infrastructure. Model weights are downloaded by PaddleX unless a compatible cache is configured.
- Serving normalization converts compatible declared mass or volume bases only; it does not infer density. Missing or ambiguous serving sizes stay unconverted.
- Allergen extraction is a conservative phrase scan over OCR text. OCR misses can hide statements; failure to detect an allergen statement does not mean a product is allergen-free.
- Classification rules are configurable but disabled until reviewed, sourced criteria are approved. No thresholds or health rankings are invented.
- Evaluation helpers and UI support exact value/unit/basis comparisons, missing-value rates, numeric errors and field exports. CER/WER require complete manually verified text. The current Open Food Facts sample has no ground-truth rows, so no accuracy result is available.
- Layout, parser, and evaluation behavior have been verified on synthetic fixtures and API tests, not on a representative, manually annotated Indian-label benchmark. Real product OCR output varies by image quality and label layout.
- Browser IndexedDB can be cleared by the user/browser; export JSON backups. Usability feedback remains local and is not transmitted or persisted.
