# Front-view ranking study

The goal is agreement with the mean order of a human panel. The comparison starts at commit `294095c`. It uses displayed scores rounded to a tenth, omits pairs with equal reference means, and counts ties in predictions separately from matches. Spearman correlation uses midranks.

## Choosing the inputs

We used [SCUT-FBP5500](https://github.com/HCIILAB/SCUT-FBP5500-Database-Release) ([Liang et al., ICPR 2018](https://arxiv.org/abs/1801.06345)) in an offline, noncommercial comparison of candidate measurements. The [packaged copy](https://huggingface.co/datasets/ljnlonoljpiljm/scut-fbp5500-v2-facial-beauty-scores) includes estimated age bands. Excluding bands below 20 left 5,179 out of 5,500 images. Ages are estimates. This set covers a wider range of panel ratings than London but has narrow demographics and a young rater pool. It has no matched side images. No SCUT images, extracted records or SCUT-trained weights are shipped with this app.

We filtered similar images before a 60/20/20 split using a correlation threshold of 0.96 on centered 18×18 grayscale thumbnails. This removed 645 candidates and left partitions of 2,720, 907 and 907. We also checked the last partition against the others for MobileNet embedding similarities of 0.95 or higher. Image similarity cannot guarantee unique identities. Among the 907 reserved images, 608 passed the pose, similarity and proportion checks.

The front-only analysis compared two simple predictors with the same fitting procedure on London development data. One used the existing eye tilt and nose ratio. The other used relative eyelid opening, jaw width relative to the cheeks, mid-to-lower face ratio and eye width relative to face width. The four inputs showed more consistent associations across sets than the original pair. On the 608 reserved images, pair agreement went from 56.8% to 67.1%, and Spearman from 0.203 to 0.497. This comparison isolates geometry. The old app supplied its two measurements to the language model as hints, without a separate numeric predictor.

## Fitting and testing the full score

The [Face Research Lab London Set v5](https://figshare.com/articles/dataset/Face_Research_Lab_London_Set/5047666/5) by Lisa DeBruine and Benedict Jones is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We averaged 2,513 ratings per front view. FaceScan uses both neutral front and right profile, with profile settings skipped. We kept the original two paired Luna runs and added independent front predictions without giving the model any panel ratings.

We put 40 people in development and reserved the other 62 for this update. Split the IDs in rating file order with NumPy 2.2.6, using the first 40 indices from `np.random.default_rng(20261220).permutation(102)`. The previous display curve had already been assessed on the whole London set. This is a holdout for the new ranking inputs only.

Of the 40 development photos, 35 passed pose checks. Standardize each of the four ratio columns by its mean and population SD on these 35. Clip to ±2.5. With X denoting that matrix and y the panel means, solve `(X.T @ X + n * I) @ w = X.T @ (y - y.mean())`. Rescale w so that the population SD of `X @ w` is 0.13 raw points. Store centers, spreads and coefficients rounded to five decimals. At inference, reject outliers at five SD before clipping and bound the total correction to ±0.25. Geometry is skipped if the relevant traits lack clear views.

The separate Luna front mean had a mean of 3.36 and SD of 0.29 on the development partition. Its mapping centers it around 6 raw points and scales SD to approximately 0.35. We chose the combination of both adjustments for the primary comparison. Individual trait scores and the display curve are unchanged.

| 62 reserved people | Original match | Revised match | Original ρ | Revised ρ | Revised 6–8 |
|---|---:|---:|---:|---:|---:|
| First run | 72.1% | 77.3% | 0.679 | 0.765 | 54/62 |
| Repeat | 68.8% | 76.9% | 0.622 | 0.761 | 55/62 |

Repeat scans use the same people. Differences in agreement had 95% paired bootstrap intervals of +0.1 to +10.8 and +2.9 to +13.8 percentage points, respectively, from 10,000 resamples of people per run. Treat the findings as preliminary. Within the 32 men the match rate fell from 72.4% to 70.0% on the first run and rose from 69.6% to 72.6% on repeat. Within the 30 women it rose from 75.4% to 79.1% and from 71.7% to 77.9%. The aggregate gain includes comparisons between groups. No demographic labels are inputs to the new correction.

The next validation should use independently collected, consented adult selfie pairs, ratings of both views and multiple poses per person. Keep every photo of the same person in one partition. Report pose exclusions, within-group comparisons and repeat variability alongside aggregate rank agreement.
