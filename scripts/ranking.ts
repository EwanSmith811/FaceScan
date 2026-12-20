// Compare relative order only. The two scales need not share endpoints.
function ranks(values: number[]): number[] {
  const indexed = values.map((value, index) => ({ value, index }));
  indexed.sort((a, b) => a.value - b.value);
  const result = new Array<number>(values.length);
  let i = 0;

  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1].value === indexed[i].value) {
      j += 1;
    }
    const averageRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) {
      result[indexed[k].index] = averageRank;
    }
    i = j + 1;
  }

  return result;
}

function spearman(a: number[], b: number[]): number | null {
  const ra = ranks(a);
  const rb = ranks(b);
  const ma = (a.length + 1) / 2;
  const mb = (b.length + 1) / 2;
  let numerator = 0;
  let denomA = 0;
  let denomB = 0;

  for (let i = 0; i < ra.length; i += 1) {
    numerator += (ra[i] - ma) * (rb[i] - mb);
    denomA += (ra[i] - ma) ** 2;
    denomB += (rb[i] - mb) ** 2;
  }

  const denominator = Math.sqrt(denomA * denomB);
  return denominator === 0 ? null : numerator / denominator;
}

export function rankAgreement(references: number[], scores: number[]) {
  if (references.length !== scores.length) throw new Error("Unpaired scores");
  let agreed = 0;
  let tied = 0;
  let reversed = 0;
  for (let i = 0; i < references.length; i++) {
    for (let j = 0; j < i; j++) {
      const expected = Math.sign(references[i] - references[j]);
      if (expected === 0) continue;
      const order = Math.sign(scores[i] - scores[j]);
      if (order === 0) tied++;
      else if (order === expected) agreed++;
      else reversed++;
    }
  }
  return {
    rho: spearman(references, scores),
    agreed,
    tied,
    reversed,
    total: agreed + tied + reversed,
  };
}
