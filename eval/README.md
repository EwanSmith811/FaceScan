# FaceScan eval / calibration set

This directory holds the local calibration + regression set used by
`scripts/eval.ts`. Photos are **not** committed (see `.gitignore`) — they are
personal/licensed images that must not ship in the repo or the product.

## Setup

1. Drop photo pairs anywhere under this folder (e.g. `photos/`).
2. Create `manifest.json` here:

```json
{
  "cases": [
    {
      "id": "regression-near-perfect-female",
      "front": "photos/regression-01-front.jpg",
      "side": "photos/regression-01-side.jpg",
      "groundTruth": 8.5,
      "profile": { "rubric": "female", "ageBand": "25-34" }
    }
  ]
}
```

3. Ensure `OPENAI_API_KEY` is set (in `.env.local` or the environment).

## Run

```bash
npm run eval                     # spread + rank-correlation + per-trait/holistic report
npm run eval -- --repeats 3      # add stability (same photo repeated)
npm run eval -- --emit-calibration   # refit lib/calibration-anchors.json from raw quantiles
```

## Round 2 regression case (do this first)

The face that exposed the over-correction (scored 5.5 when it should be ~8.5)
is the most important single case. Add it as `regression-near-perfect-female`
with `groundTruth` ~8.5. After the Round 2 changes it must composite **>= 8.0**.
If it doesn't, the geometry containment or the holistic blend regressed.

## Targets

- Composite spread across a full-range ladder: at least ~3.5 to ~8.5.
- Spearman rho vs ground truth: >= 0.8.
- Stability (max composite drift across repeats): < 0.4.

## Getting ground-truth ratings WITHOUT your own bias

The rule: **never use a single rater — especially yourself — as ground truth.**
One person's ratings are noisy and biased. Ground truth must be an *average over
many independent raters*. There are three clean ways to get that, best first:

### Option A — Reuse existing crowd-rated datasets (recommended, zero rating effort)

These datasets already ship attractiveness scores averaged over dozens of raters.
You do no rating at all, so none of your bias enters. Sample ~5-8 faces from each
rating decile to build a 30-60 face ladder that spans the full range:

- **SCUT-FBP5500** — 5,500 faces, each rated 1-5 by 60 people. Balanced by
  gender and ethnicity. The averaged score is your `groundTruth` (rescale 1-5 →
  1-10 with `gt10 = 1 + (gt5 - 1) * 9 / 4`).
- **Chicago Face Database (CFD)** — ~600 faces with norming data including
  averaged attractiveness ratings, plus neutral standardized frontal shots.
- **MEBeauty** / **Hot-or-Not** — additional crowd-rated options.

Caveat: these are mostly **single frontal images**, not the front+side pairs the
app takes. That's fine — see "Frontal-only calibration" below.

### Option B — Collect your own crowd ratings (if you need front+side pairs)

Put your own photo pairs in front of many independent raters and average them:

- **Prolific** or **Amazon MTurk**: show each image to 15-30 raters, ask for a
  1-10 attractiveness score, average per image. ~$0.02-0.10 per rating. The
  averaging is what removes individual bias, including yours.
- Show raters **one face at a time** (absolute score) OR use **pairwise
  comparisons** ("which is more attractive?") — pairwise is more reliable and
  easier for people to do consistently. Convert pairwise wins to a latent score
  with Elo or TrueSkill, then use those as `groundTruth`.
- Randomize order, collect a demographic mix of raters, drop raters who fail
  attention checks.

### Option C — Your own eyes, but only as an ordinal sanity ladder (not ground truth)

If you just want a quick check without spending money: rank a handful of faces
**worst → best** rather than assigning numbers, do it blind to the model's
output, and treat it only as a rough ordering to eyeball — not as the
`groundTruth` you calibrate against. Absolute numbers from one person drift;
relative ordering from one person is merely okay.

## Why ordinal ground truth is often enough

`scripts/eval.ts` reports **Spearman rank correlation**, which only needs the
*order* of your ground-truth ratings, not perfectly calibrated absolute numbers.
So even a rough-but-unbiased ordering validates that the model discriminates
correctly (target rho >= 0.8). The absolute anchor map (`--emit-calibration`)
does use the score distribution — that's where the crowd-averaged absolute
scores from Option A/B matter.

## Frontal-only calibration

Most of the attractiveness signal is in the frontal photo; the side profile
mainly informs chin projection and nose. So you can calibrate against
frontal-only datasets (Option A) by pairing each frontal image with itself (or a
blank side) in the manifest, and simply ignore the chin/nose side-profile
component during calibration. This unlocks the big pre-rated datasets without
needing paired photos.

## Datasets

For a full-range ladder, sample across the rating deciles of the Chicago Face
Database or SCUT-FBP5500. Both are research-licensed: fine for local
calibration, **not** for shipping their images in the app.
