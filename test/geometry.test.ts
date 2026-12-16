import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildSmoothPath,
  pointsToSvgPath,
  strokeToViewportPoints,
  unitsToViewportPoint,
  viewportPointToUnits,
  type EditorMetrics,
} from '../src/core/geometry';

const metrics: EditorMetrics = { charWidth: 8, lineHeight: 20 };

test('viewport and unit coordinates convert both ways', () => {
  const origin = { x: 50, y: 100 };
  const units = viewportPointToUnits({ x: 90, y: 160 }, origin, metrics);
  assert.deepEqual(units, { x: 5, y: 3 });
  assert.deepEqual(unitsToViewportPoint(units, origin, metrics), { x: 90, y: 160 });
});

test('negative offsets round to the configured precision without negative zero', () => {
  const origin = { x: 100, y: 100 };
  const units = viewportPointToUnits({ x: 100 - 8 * 0.123456, y: 100 - 20 * 0.00001 }, origin, metrics);
  assert.deepEqual(units, { x: -0.1235, y: 0 });

  const exactNegativeZero = viewportPointToUnits({ x: 100 - 8 * -0, y: 100 - 20 * 0 }, origin, metrics);
  assert.equal(Object.is(exactNegativeZero.x, -0), false);
  assert.equal(Object.is(exactNegativeZero.y, -0), false);
});

test('invalid metrics fall back to unit scale instead of producing NaN', () => {
  const units = viewportPointToUnits({ x: 10, y: 20 }, { x: 0, y: 0 }, { charWidth: 0, lineHeight: -5 });
  assert.deepEqual(units, { x: 10, y: 20 });
  assert.deepEqual(unitsToViewportPoint({ x: 3, y: 4 }, { x: 0, y: 0 }, { charWidth: 0, lineHeight: 0 }), {
    x: 3,
    y: 4,
  });
});

test('stored points follow their anchor origin when scrolling', () => {
  const points = [
    { x: 2, y: 0.25 },
    { x: 8, y: 3 },
  ];
  const atTop = strokeToViewportPoints(points, { x: 60, y: 100 }, metrics);
  assert.deepEqual(atTop, [
    { x: 76, y: 105 },
    { x: 124, y: 160 },
  ]);

  // Scrolling down by 40px moves the anchor origin up; the same stored points
  // are now rendered 40px higher without rewriting geometry.
  const scrolled = strokeToViewportPoints(points, { x: 60, y: 60 }, metrics);
  assert.deepEqual(scrolled, [
    { x: 76, y: 65 },
    { x: 124, y: 120 },
  ]);
});

test('stored points scale with font metrics and follow horizontal scroll', () => {
  const point = { x: 10, y: 2 };
  assert.deepEqual(unitsToViewportPoint(point, { x: 60, y: 100 }, { charWidth: 10, lineHeight: 24 }), {
    x: 160,
    y: 148,
  });
  assert.deepEqual(unitsToViewportPoint(point, { x: 35, y: 100 }, metrics), { x: 115, y: 140 });
});

test('smooth path handles empty, single-point, two-point and multi-point strokes', () => {
  assert.equal(buildSmoothPath([]), '');
  assert.equal(buildSmoothPath([{ x: 10, y: 20 }]), 'M 10 20 L 10.01 20');
  assert.equal(
    buildSmoothPath([
      { x: 10, y: 20 },
      { x: 30, y: 40 },
    ]),
    'M 10 20 L 30 40',
  );
  assert.equal(
    buildSmoothPath([
      { x: 0, y: 0 },
      { x: 10, y: 20 },
      { x: 30, y: 30 },
    ]),
    'M 0 0 Q 10 20 20 25 L 30 30',
  );
  assert.equal(
    buildSmoothPath([
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 20, y: 0 },
      { x: 30, y: 10 },
    ]),
    'M 0 0 Q 10 10 15 5 Q 20 0 25 5 L 30 10',
  );
});

test('pointsToSvgPath applies anchor origin and metrics before smoothing', () => {
  const path = pointsToSvgPath(
    [
      { x: 1, y: 0 },
      { x: 2, y: 1 },
      { x: 3, y: 0.5 },
    ],
    { x: 20, y: 40 },
    metrics,
  );
  assert.equal(path, 'M 28 40 Q 36 60 40 55 L 44 50');
});
