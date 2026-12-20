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
- `npm run eval -- --emit-calibration` compares the distribution of raw composite scores with reference ratings from at least 20 rated pairs. It writes a proposed curve to `eval/candidate.json`. Review it against held-out pairs before considering a change to the checked-in scale. Matching distributions alone cannot improve the underlying order.

The live blend uses 55% overall impression and 45% visible traits. Visibility below 0.4 excludes a trait. From 0.4 to 0.75 the weight increases linearly to full weight. At least six visible traits are required. The app applies the scale in `lib/calibration-anchors.json` once after blending. The curve maps raw scores of 5.5, 6 and 6.5 to 6, 7 and 8. The steeper slope near the middle separates scores that previously rounded to the same tenth. Its endpoints are 4 and 10. The middle range is a design goal, with no per-batch quota.
