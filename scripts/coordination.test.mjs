import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../apps/web/public/coordination/js/analysis.js';
import { generateRecords, parseCoordinates, preferences } from '../apps/web/public/coordination/js/field.js';

const rows = (...values) => values.map((peopleAffected, i) => ({ id: String(i), timestamp: i, peopleAffected }));

test('one-sided population z-scores use a strict threshold', () => {
  const input = rows(0, 0, 0, 4);
  const { points, summary } = analyze(input, 1.5);
  assert.equal(summary.mean, 1);
  assert.equal(summary.deviation, Math.sqrt(3));
  assert.deepEqual(points.map(p => p.anomaly), [false, false, false, true]);
  assert.equal(analyze(input, points[3].z).summary.anomalies, 0);
});

test('missing values never become zero and a constant population is finite', () => {
  for (const input of [[], rows(7), rows(7, 7)]) {
    const result = analyze(input, 2.25);
    assert.equal(result.summary.count, input.length);
    assert.equal(result.summary.deviation, 0);
    assert.ok(result.points.every(p => p.z === 0 && !p.anomaly));
  }
  assert.equal(analyze(rows(null, '', NaN, Infinity, -1, '4', 0), 2.25).summary.skipped, 6);
});

test('test data has a reproducible signal, bounded coordinates and real progress', () => {
  const fix = { latitude: 89.9999, longitude: -179.9999, accuracy: 8, locationStatus: 'captured' };
  assert.throws(() => generateRecords({ ...fix, locationStatus: 'manual' }));
  const batch = generateRecords(fix, 1700000000000);
  assert.equal(batch.length, 7300);
  assert.equal(new Set(batch.map(r => r.id)).size, batch.length);
  assert.deepEqual(batch, generateRecords(fix, 1700000000000));
  assert.ok(batch.every(r => r.isSynthetic && Math.abs(r.latitude) <= 90 && Math.abs(r.longitude) <= 180));
  const progress = [];
  const { summary } = analyze(batch, 2.25, 2, n => progress.push(n));
  assert.ok(summary.anomalies > 0 && summary.anomalies < 100);
  assert.deepEqual(progress, Array.from({ length: 11 }, (_, i) => i * 10));
});

test('coordinate entry and damaged preferences fail safely', () => {
  for (const invalid of ['1,', '12x, 3', '0, 181', '91, 0']) assert.throws(() => parseCoordinates(invalid));
  assert.deepEqual(parseCoordinates('0, 0'), [0, 0]);
  assert.equal(parseCoordinates('  '), null);
  assert.equal(preferences({ threshold: -1, range: 'broken' }).threshold, 2.25);
});
