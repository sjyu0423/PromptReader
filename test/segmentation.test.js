import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_SEGMENT_LENGTH, segmentSource, segmentText } from '../public/core/segmentation.js';
import { longText } from '../bench/fixtures.js';

const slices = document => document.segments.map((_, index) => segmentSource(document, index));

test('sentence segmentation keeps titles, initials, decimal numbers and mid-sentence abbreviations', () => {
  const text = 'Dr. J. R. Rivera measured 3.14 volts, e.g. in the U.S. circuit. The API passed! Did it? Yes.';
  assert.deepEqual(slices(segmentText(text)).map(value => value.trim()), [
    'Dr. J. R. Rivera measured 3.14 volts, e.g. in the U.S. circuit.',
    'The API passed!', 'Did it?', 'Yes.',
  ]);
});

test('paragraph navigation units cover headings, wrapped prose, list items and fenced code', () => {
  const source = ' \r\n# Results\r\n\r\nFirst sentence.\r\nSecond sentence.\r\n\r\n- A bullet\r\n  continued.\r\n1. Numbered. More detail.\r\n2) Another.\r\n\r\n~~~js\r\nconst reading = 3.14;\r\n\r\n~~~\r\nLast paragraph.\r\n';
  const document = segmentText(source);
  assert.deepEqual(document.paragraphs.map(paragraph => paragraph.kind),
    ['heading', 'prose', 'list', 'list', 'list', 'code', 'prose']);
  assert.deepEqual(document.paragraphs.map(({ first, last }) => last - first + 1), [1, 2, 1, 2, 1, 3, 1]);
  assert.equal(slices(document).join(''), source);
  for (const [index, paragraph] of document.paragraphs.entries()) {
    assert.equal(document.segments[paragraph.first].start, paragraph.start);
    assert.equal(document.segments[paragraph.last].end, paragraph.end);
    assert.ok(document.segments.slice(paragraph.first, paragraph.last + 1).every(segment => segment.paragraph === index));
  }
});

test('long sentences split to bounded nonblank text while preserving source and code points', () => {
  const text = ' '.repeat(900) + 'a'.repeat(419) + '🧪'.repeat(700) + ' word'.repeat(300) + '.   ';
  const chunks = slices(segmentText(text));
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.length > 3);
  for (const chunk of chunks) {
    assert.ok(chunk.trim().length > 0 && chunk.trim().length <= MAX_SEGMENT_LENGTH);
    assert.equal(chunk.isWellFormed(), true);
  }
});

test('long answer preserves 10,000 words and every contiguous offset', () => {
  const document = segmentText(longText);
  assert.equal(longText.trim().split(/\s+/).length, 10_000);
  assert.equal(document.paragraphs.length, 500);
  assert.equal(document.segments.length, 1_000);
  assert.equal(slices(document).join(''), longText);
  for (const [index, segment] of document.segments.entries()) {
    assert.equal(segment.start, document.segments[index - 1]?.end ?? 0);
  }
});

test('ingestion rejects empty and oversized text', () => {
  assert.throws(() => segmentText(' \r\n '), /Enter some text/);
  assert.throws(() => segmentText('x'.repeat(1_000_001)), /exceeds/);
});
