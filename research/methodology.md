# Research methodology

Label photographs are uploaded to the local or separately deployed API for OCR. PaddleOCR output includes original recognized text, confidence and polygon positions. Nutrient candidates are generated using explicit English aliases and adjacent numeric values; no model-generated or fabricated values are added. Reviewers must verify the package and preserve the raw prediction alongside corrected and ground-truth values.

Evaluation should use held-out products and report exact match, unit/basis accuracy, numeric errors, missing rate, and complete-text CER/WER where applicable. Failed extractions remain in denominators. No participant data should be collected before supervisor and ethics approval. This prototype does not make health classifications or medical recommendations.
