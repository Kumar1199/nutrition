# LabelLens nutrition guidance sources

Last reviewed: 2026-12-26

LabelLens currently shows general educational explanations and meal-variety ideas. It does not calculate a product score, label a product healthy or unhealthy, diagnose disease, or predict a personal health outcome. The source material below is not configured as a product-classification system.

## Sources used in the consumer report

| Source | Use in LabelLens | Limits |
| --- | --- | --- |
| [WHO, Healthy diet](https://www.who.int/news-room/fact-sheets/detail/healthy-diet) | Plain-language context for varied diets, dietary fibre, and the distinction between types of dietary fat. | No individual intake or product judgement is derived from one label. |
| [WHO, Trans fat](https://www.who.int/news-room/fact-sheets/detail/trans-fat) | General explanation of why public-health guidance discusses trans fat and industrially produced trans fat. | A declared amount does not identify the source of trans fat; a missing amount does not show that none is present. |
| [WHO, Sodium reduction](https://www.who.int/news-room/fact-sheets/detail/sodium-reduction) | General context for sodium, salt and why overall dietary sodium is discussed. | LabelLens does not calculate a person's total sodium intake or infer a personal health effect. |
| [WHO, Guideline: sugars intake for adults and children](https://www.who.int/publications/i/item/9789241549028) | Free-sugar terminology and general context for why dietary free sugars are discussed. | Total sugars on a package is not assumed to equal free sugars. The report does not apply the guideline's numeric limits to an individual product. |
| [ICMR–National Institute of Nutrition, Dietary Guidelines for Indians, 2024](https://www.nin.res.in/dietaryguidelines/pdfjs/locale/DGI24thJune2024fin.pdf) | Indian food-context examples about variety across food groups and balanced meals. | The report uses qualitative variety guidance only; it does not apply daily quantities as product thresholds or personal prescriptions. |

## Rule records and approval status

The runtime records are in `frontend/src/services/nutritionInterpretation.ts` as `NUTRITION_EDUCATION_RULES`. Each record includes source IDs, rationale, applicable units, applicable label bases, and an approval status. The records are explicitly marked `not_approved_for_automated_classification` and `automatedClassificationEligible: false`.

| Nutrient | Source IDs | Rationale | Applicable units | Label bases | Approval |
| --- | --- | --- | --- | --- | --- |
| Total sugars | WHO sugars guideline; WHO healthy diet | Explain the printed value and distinguish total sugars from free sugars. | g, % | Per 100 g, per 100 ml, per serving, per package, RDA % | Not approved for automated classification |
| Saturated fat | WHO healthy diet | Explain that dietary fat types differ and describe replacement guidance without scoring the product. | g, % | Per 100 g, per 100 ml, per serving, per package, RDA % | Not approved for automated classification |
| Trans fat | WHO trans fat; WHO healthy diet | Explain why trans fat is discussed; do not infer its source or individual outcome. | g, % | Per 100 g, per 100 ml, per serving, per package, RDA % | Not approved for automated classification |
| Sodium | WHO sodium reduction | Explain sodium and salt context without estimating whole-diet intake. | mg, g, % | Per 100 g, per 100 ml, per serving, per package, RDA % | Not approved for automated classification |

The serving basis always comes from the label field. Values with different bases are displayed separately and are not normalized or compared as equivalent. Missing values remain missing; zero remains a distinct numeric value. OCR uncertainty and its original prediction are retained even after the user confirms the label.

## Recommendation availability

Product-specific assessments are unavailable because the application has no approved classification criteria. The report also names missing values, units, serving bases, or pending user review when any of those limit interpretation. General alternatives and meal ideas are educational examples, never rankings or claims that a specific product is better.
