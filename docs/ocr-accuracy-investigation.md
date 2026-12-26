# OCR and nutritional extraction investigation

## Causes found

The PP-OCRv5 detector/recognizer was returning genuine text, but several problems were downstream of recognition:

- The parser consumed every numeric cell on a row for the first nutrient it visited. A second per-serving/per-100 column could be lost, or nearby values could be assigned to the wrong label.
- Nutrient labels were matched as substrings. For example, `saturated fat` could match inside `unsaturated fatty acids`.
- Nutrient rows did not show their measurement basis in the results table, so correct per-serving and per-100 values looked like repeated fields.
- The parser treated every comma as a decimal separator. A token such as `1,000` could silently become `1.0`; it is now left unparsed with a warning because the intended grouping is ambiguous.
- OCR model output can still confuse similar glyphs such as 0/9, 1/7, 3/8, or miss decimal points. The application cannot infer the printed label from OCR confidence alone, so it preserves the model value and marks low-confidence or unresolved values for checking instead of substituting a guessed digit.

## Changes

- Nutrient labels now require word boundaries; the unsaturated-fat false positive is covered by a regression test.
- Numeric cells are associated with a nutrient row and the nearest detected header. Duplicate exact fields are suppressed. Multiple differing values for the same nutrient and basis are retained and marked for review.
- Leading decimals are accepted; zeros remain zero. Four-or-more decimal places, confidence below 0.85, missing basis and ambiguous comma grouping receive review cues or warnings. Comma grouping that cannot be interpreted safely is not returned as a numeric prediction.
- Results now label each field's basis and show a visible “Verify value” cue when review is required. Hovering the cue exposes the associated original OCR source text; the OCR text panel remains available.
- A user edit changes the editable field and status while the saved `predictions` snapshot remains untouched. CSV now exports corrected values and the separate OCR prediction, OCR source text, confidence, basis and OCR review status. JSON already keeps prediction and corrected fields separately.
- The original uploaded `File` is kept intact. Browser preprocessing draws a separate canvas image, applies EXIF orientation through `createImageBitmap`, and downscales only when the longest dimension exceeds 2400 pixels.
- The browser OCR evidence panel now clusters detected text regions by their vertical coordinates and presents each region in a row and cell layout with its confidence. Nutrient values remain editable in the separate parsed-field table.
- Indian beverage headers spelled `per serve` now map to the per-serving basis. `% RDA per serve` remains identified as RDA rather than being confused with a measured nutrient basis.
- A Sprite OCR spot check exposed `EMERGY`, `TOTALFAT`, and a missing gram unit after `9.89`. The parser now surfaces the energy row with a warning, accepts `TOTALFAT` as the total-fat label, and marks nutrient cells with omitted units for review. It retains `9.89` exactly and does not infer a `g` or replace a digit.
- Grayscale, contrast stretch, adaptive threshold, 90-degree rotation, simulated blur, small-text capture and center-crop modes are available to the benchmark script only. No model was replaced and no experimental transform is enabled by default.

## Measured checks

The existing local Open Food Facts Sprite image (`8901764032912`) is a separate package photo from the Sprite bottle photo attached in the conversation. The saved Python and previous browser parses each returned five fields. Re-parsing the saved genuine browser OCR lines with the revised parser surfaced seven fields: energy `40 kcal`, carbohydrate `10 g`, total sugars `9.89` with no unit, added sugars `9.8 g`, total fat `0 g`, protein `0 g`, and sodium `14 mg`, all on the per-100-ml basis. The OCR text had `EMERGY`, `TOTALFAT`, and `9.89`; energy and total fat are flagged for review (the latter has 0.81 OCR confidence), and the missing sugar unit is flagged. This is two additional extracted fields versus the old parser on the same OCR output, not an accuracy result. The saved OCR data did not provide trustworthy numeric values in the per-serve column, so the parser does not synthesize them from RDA percentages.

The attached bottle photo appears to show a different label: 49 kcal, 12.2 g carbohydrate, 11.7 g total and added sugars, 0 g total fat, 0 g protein, and 10.1 mg sodium per 100 ml; its right column contains `% RDA per serve`. These are visual readings from the supplied image, not OCR output. The image bytes and the app's browser-local IndexedDB record were not available in the repository, so an exact same-image saved-record comparison could not be run.

The [test matrix](../research/ocr_test_matrix.csv) describes the synthetic fixture with labels including zero, integers, decimals, kcal, g and mg; eight transformed copies/variants (original, grayscale, contrast, adaptive threshold, rotated, blurred, small text and center crop); and the 15 previously collected Indian packaged-food Open Food Facts images. The collected images are local/ignored research inputs. Their online nutritional metadata is not independent ground truth, and no manual annotations were added for this pass.

On the synthetic fixture, genuine browser OCR and the Python reference each produced 14 parsed fields; all 14 fields matched exactly. The preprocessing measurements were:

| Variant | Lines | Parsed fields | Exact match with Python fixture fields | Time |
|---|---:|---:|---:|---:|
| Original | 30 | 14 | 14/14 | 9.89 s |
| Grayscale | 30 | 14 | 14/14 | 13.16 s |
| Contrast stretch | 30 | 14 | 14/14 | 11.75 s |
| Adaptive threshold | 28 | 14 | 13/14 | 9.89 s |
| 90-degree rotation | 28 | 0 | 0/14 | 8.40 s |
| Simulated blur | 28 | 14 | 14/14 | 8.34 s |
| Small-text simulation | 28 | 14 | 14/14 | 6.48 s |
| Center crop | 27 | 8 | 4/14 | 4.88 s |

These are fixture-to-Python implementation comparisons, not measurements against independent ground truth. Grayscale/contrast did not change field agreement on this easy synthetic fixture. The rotated and center-cropped versions regressed. The implementation retains the unmodified image path as its default. Center crop is not a nutrition-table detector; a layout-aware ROI detector has not been demonstrated.

The parser-only comparator reprocessed the same saved genuine browser OCR lines from the prior 16-image comparison. Exact field agreement with the Python parser changed from 69 to 70 of 96 unique Python field keys in that saved comparison. The subsequent full genuine browser rerun reported 70 exact field matches among 98 Python field predictions (14/14 on the fixture); the difference in denominators comes from duplicate predictions across image records. This small agreement change does not establish improved accuracy. Several Python predictions themselves appear malformed or duplicated, so ground-truth adjudication is needed before drawing accuracy conclusions.

The latest full browser run processed the fixture and all 15 food images with unchanged PP-OCRv5 ONNX weights. It took 3.62 seconds to initialize and 3.88–48.97 seconds per image (median 15.38 seconds) in the available desktop Chromium WASM environment. iPhone 13 viewport emulation returned 30 fixture lines in 13.23 seconds; this was not a physical phone test. Production preview verified inference, correction and CSV/JSON export after the results UI change. No backend calls or browser runtime errors were observed in the browser-mode checks.

## Remaining limits

There is no independent ground truth for the 15 real product photos, no manually labelled set targeted at 0/9/1/7/3/8 confusions, and no measured character error rate. Blur, rotation and small-text results are transformations of one synthetic fixture, not a representative food-label benchmark. The official browser SDK still reports that its document preprocessor and line-orientation options are ignored. A safe automatic rotation fallback, a real nutrition-table region detector, and a second OCR pass for uncertain numbers remain unimplemented because they have not been benchmarked on ground-truth labels.

Reproduce the parser tests and experiments from `frontend/`:

```powershell
npm run test:parser
npm run benchmark:preprocessing
npm run test:browser-ocr
npm run compare:parser
npm run typecheck
npm run lint
npm run build
```

The comparison scripts require the local ignored research results and images from the earlier verification stage. They write outputs to ignored `research/browser_onnx_comparison/`.
