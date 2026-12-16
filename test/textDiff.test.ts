import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyTextDiff, diffText, rebaseText } from '../src/core/textDiff';

function isSurrogateBoundary(text: string, offset: number): boolean {
  if (offset <= 0 || offset >= text.length) return false;
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

test('identical text has no diff', () => {
  assert.equal(diffText('let x = 1;', 'let x = 1;'), null);
  assert.equal(applyTextDiff('let x = 1;', null), 'let x = 1;');
});

test('insert, delete, and replace produce a minimal single-range diff', () => {
  const cases: Array<[string, string, { start: number; end: number; text: string }]> = [
    ['abc', 'abcd', { start: 3, end: 3, text: 'd' }],
    ['abcd', 'abc', { start: 3, end: 4, text: '' }],
    ['abc', 'axc', { start: 1, end: 2, text: 'x' }],
    ['hello', 'help', { start: 3, end: 5, text: 'p' }],
    ['line1\nline2', 'line1\ninserted\nline2', { start: 6, end: 6, text: 'inserted\n' }],
    ['A\nB\nC', 'A\nC', { start: 2, end: 4, text: '' }],
  ];
  for (const [oldText, newText, expected] of cases) {
    const diff = diffText(oldText, newText);
    assert.deepEqual(diff, expected, `${JSON.stringify(oldText)} -> ${JSON.stringify(newText)}`);
    assert.equal(applyTextDiff(oldText, diff), newText);
  }
});

test('multi-cursor style edits are enclosed in one replacement range', () => {
  const oldText = 'one two three';
  const single = diffText(oldText, 'one 2 three');
  assert.deepEqual(single, { start: 4, end: 7, text: '2' });
  assert.equal(applyTextDiff(oldText, single), 'one 2 three');

  const newText = 'ONE two THREE';
  const diff = diffText(oldText, newText);
  assert.ok(diff);
  assert.equal(applyTextDiff(oldText, diff), newText);
  assert.equal(diff.start, 0);
  assert.equal(diff.end, oldText.length);
  assert.equal(diff.text, newText);
});

test('surrogate pairs are never split at the diff boundaries', () => {
  const cases: Array<[string, string]> = [
    ['a😀b', 'a😀c'],
    ['a😀b', 'a😁b'],
    ['😀a', '😁a'],
    ['a😀', 'b😀'],
    ['a😀b', 'ab'],
    ['ab', 'a😀b'],
    ['😀', '😀😀'],
    ['x😀y😀z', 'x😀Y😀z'],
  ];
  for (const [oldText, newText] of cases) {
    const diff = diffText(oldText, newText);
    assert.ok(diff, `${JSON.stringify(oldText)} should differ from ${JSON.stringify(newText)}`);
    if (!diff) continue;
    assert.equal(isSurrogateBoundary(oldText, diff.start), false, `old start boundary for ${oldText} -> ${newText}`);
    assert.equal(isSurrogateBoundary(oldText, diff.end), false, `old end boundary for ${oldText} -> ${newText}`);
    assert.equal(isSurrogateBoundary(newText, diff.start), false, `new start boundary for ${oldText} -> ${newText}`);
    assert.equal(
      isSurrogateBoundary(newText, diff.start + diff.text.length),
      false,
      `new end boundary for ${oldText} -> ${newText}`,
    );
    assert.equal(applyTextDiff(oldText, diff), newText);
  }
});

test('CRLF and LF changes are represented exactly', () => {
  const oldText = 'a\r\nb\r\n';
  const newText = 'a\nb\n';
  const diff = diffText(oldText, newText);
  assert.ok(diff);
  assert.equal(applyTextDiff(oldText, diff), newText);
});

test('rebaseText keeps concurrent insertions at the same position in host-then-local order', () => {
  assert.equal(rebaseText('A\n', 'A\nlocal\n', 'A\nhost\n'), 'A\nhost\nlocal\n');
  assert.equal(rebaseText('', 'typed', 'host'), 'hosttyped');
});

test('rebaseText applies non-overlapping local changes before and after host changes', () => {
  // Local edit before host edit: local offsets stay unchanged in host text.
  assert.equal(rebaseText('0123456789', '0X23456789', '012345Y89'), '0X2345Y89');
  // Local edit after a host insert: local offsets shift by the insert length.
  assert.equal(rebaseText('abc', 'abcX', 'aZZbc'), 'aZZbcX');
  // Local edit before a host insert: host shift does not affect local offsets.
  assert.equal(rebaseText('abcdef', 'aXbcdef', 'abcdZZef'), 'aXbcdZZef');
  // Concurrent insertions at the same position use the host-then-local order.
  assert.equal(rebaseText('abc', 'aXbc', 'aZZbc'), 'aZZXbc');
});

test('rebaseText preserves both sides of overlapping changes without dropping content', () => {
  assert.equal(rebaseText('0123456789', '01L56789', '0123H89'), '01HL89');
  // An insertion inside a host replacement is kept adjacent to the host text.
  assert.equal(rebaseText('abcdef', 'abcLdef', 'abHef'), 'abHLef');
});

test('rebaseText fast-paths unchanged local or host text', () => {
  assert.equal(rebaseText('base', 'base', 'host'), 'host');
  assert.equal(rebaseText('base', 'local', 'base'), 'local');
  assert.equal(rebaseText('same', 'same', 'same'), 'same');
});
