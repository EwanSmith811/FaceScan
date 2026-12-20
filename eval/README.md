# FaceScan evaluation

Run `npm test` for offline geometry, score, and response checks. These use synthetic landmarks and mocked model responses.

The default vision model is `gpt-6-luna` with reasoning disabled. Set `FACESCAN_OPENAI_MODEL=gpt-4.1` to compare with the previous model. Both the app and this evaluation use the same model setting.

## Evaluation on real photos

Use distinct front and side JPEGs that you have permission to send for analysis. Each repeat sends both photos to the configured model and can incur API costs. Put the files under `eval/photos/`, set `OPENAI_API_KEY` in the environment or a local env file, and create an untracked `eval/manifest.json`.

```json
{
  "cases": [
    {
      "id": "case-01",
      "front": "photos/01-front.jpg",
      "side": "photos/01-side.jpg",
      "groundTruth": 6.2,
      "profile": { "rubric": "universal", "ageBand": "25-34" }
    }
  ]
}
```

The optional `groundTruth` is a reference rating on the **raw** 1–10 scale, with 5.5 as the midpoint. Average multiple independent ratings of the same pair. Hold back separate people for evaluation. A reference measures agreement with those raters, not universal attractiveness.

By default the harness uses the two photos alone. To exercise the geometry path, include the actual front photo's `measurements` object from the browser request in its corresponding case. Only version 2 numeric hints pass validation. Use `FACESCAN_GEOMETRY=off` to compare the same cases without hints.

- `npm run eval -- --repeats 3` reports the share of composites between 6 and 8, raw score spreads, rank agreement for at least five rated cases, and maximum repeat drift.
  Pair counts exclude equal reference ratings and separate matching, tied and reversed app scores. Rank correlation uses average ranks for ties.
- For rated cases it reports mean absolute error, Spearman correlation and pair agreement separately for the raw predictions and displayed results. Labels should be on the same scale as the raw predictions.

## How the composite is calculated

The paired review uses 55% overall impression and 45% visible traits. Visibility below 0.4 excludes a trait. From 0.4 to 0.75 the weight increases linearly to full weight. At least six visible traits are required.

By default Luna also estimates a survey mean on the front image alone in a parallel call. This is a prediction, with no human reviewers involved in a scan. It adds one request per scan, limited to 128 completion tokens and 4.5 seconds. A failed or invalid estimate leaves the paired score unchanged before geometry. A failed main review still fails the scan. The front estimate never replaces missing traits. Set `FACESCAN_RANKING=off` to restore the original one-call scoring path including its original two geometry hints. Other model overrides also use the one-call path.

- Convert the front estimate linearly from 1–5 to 1–10 with `1 + (mean − 1) × 9/4`. Blend 55% of the paired raw score with 45% of this estimate when available.
- Add at most ±0.25 raw points for front proportions when the landmarks pass the pose and outlier checks and the associated traits are clear. Older version 2 packets simply omit `proportions`. The server validates ratios and computes the adjustment. A client cannot supply adjustment points.
- Keep individual trait scores and their evidence from the paired review.

The server applies any configured display adjustment once per visible number, bounds it to the valid 1–10 scale and rounds to tenths. The prediction uses the original unrounded values. There is no score quota or curve.

The [ranking study](ranking-study.md) describes the earlier scoring version and the geometry fitting procedure. Its results predate the current scale.
