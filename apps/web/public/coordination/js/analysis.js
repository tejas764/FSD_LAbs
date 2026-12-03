// The worker and the comparison on the UI thread call this same synchronous function.
export function analyze(records, threshold = 2.25, passes = 1, progress = () => {}) {
  if (!Number.isFinite(threshold) || threshold < 0) throw new RangeError('Invalid anomaly threshold.');
  if (!Number.isInteger(passes) || passes < 1 || passes > 100) throw new RangeError('Invalid workload.');
  const total = records.length * 2 * passes;
  let completed = 0;
  let next = 10;
  function advance() {
    completed++;
    while (next <= 100 && completed * 100 >= next * total) {
      progress(next);
      next += 10;
    }
  }
  progress(0);
  let result;
  for (let pass = 0; pass < passes; pass++) {
    let count = 0, mean = 0, sumSquares = 0;
    for (const record of records) {
      const value = record.peopleAffected;
      if (Number.isFinite(value) && value >= 0) {
        count++;
        const delta = value - mean;
        mean += delta / count;
        sumSquares += delta * (value - mean);
      }
      advance();
    }
    const deviation = count ? Math.sqrt(Math.max(0, sumSquares / count)) : 0;
    const points = [];
    let anomalies = 0;
    for (const { id, timestamp, peopleAffected: value, category, severity } of records) {
      if (Number.isFinite(value) && value >= 0) {
        const z = deviation ? (value - mean) / deviation : 0;
        const anomaly = z > threshold;
        if (anomaly) anomalies++;
        points.push({ id, timestamp, value, z, anomaly, category, severity });
      }
      advance();
    }
    result = { points, summary: { count, skipped: records.length - count, mean, deviation, anomalies } };
  }
  if (!total) progress(100);
  return result;
}
