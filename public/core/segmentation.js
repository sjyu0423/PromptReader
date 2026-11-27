import { ingestText } from './ingestion.js';

export const MAX_SEGMENT_LENGTH = 420;
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
const heading = /^\s{0,3}#{1,6}(?:[ \t]|$)/;
const listItem = /^\s*(?:[-+*]|\d{1,9}[.)])[ \t]+/;
const fenceLine = /^\s{0,3}(`{3,}|~{3,})(.*)$/;

function paragraphRanges(text) {
  const ranges = [];
  let openFence;
  let paragraph;
  let pendingStart = 0;
  function begin(kind, end) {
    paragraph = { kind, start: pendingStart, end };
    ranges.push(paragraph);
    pendingStart = end;
  }
  function extend(end) {
    paragraph.end = end;
    pendingStart = end;
  }

  for (const match of text.matchAll(/[^\r\n]*(?:\r\n|\n|\r|$)/g)) {
    const [raw] = match;
    if (!raw) continue;
    const line = raw.replace(/[\r\n]+$/, '');
    const end = match.index + raw.length;
    const fence = fenceLine.exec(line);
    if (openFence) {
      extend(end);
      if (fence && fence[1][0] === openFence[0] &&
          fence[1].length >= openFence.length && !fence[2].trim()) {
        openFence = undefined;
        paragraph = undefined;
      }
    } else if (fence) {
      begin('code', end);
      openFence = fence[1];
    } else if (!line.trim()) {
      if (ranges.length) ranges.at(-1).end = end;
      if (ranges.length) pendingStart = end;
      paragraph = undefined;
    } else if (heading.test(line)) {
      begin('heading', end);
      paragraph = undefined;
    } else if (listItem.test(line)) {
      begin('list', end);
    } else if (paragraph?.kind === 'prose' || (paragraph?.kind === 'list' && /^[ \t]/.test(line))) {
      extend(end);
    } else {
      begin('prose', end);
    }
  }
  return ranges;
}

function sentenceEnds(value, kind) {
  if (kind === 'code') return [...value.matchAll(/\r\n|\r|\n/g)].map(line => line.index + line[0].length);
  if (kind === 'heading') return [];
  // Mask periods that mark titles, list ordinals, or the interior of dotted abbreviations.
  // Every replacement has the same UTF-16 length as the original.
  const mask = match => match.replaceAll('.', '·');
  const adjusted = value
    .replace(/[\r\n]/g, ' ')
    .replace(/^\s*\d{1,9}\.(?=[ \t])/u, mask)
    .replace(/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|Fig|Eq|No)\.(?=\s+\S)/giu, mask)
    .replace(/\b(?:e\.g|i\.e|cf)\.(?=\s+\S)/giu, mask)
    .replace(/\b[A-Za-z](?:\.[A-Za-z])+\.(?=\s+\p{Ll})/gu, mask)
    .replace(/\b[A-Z]\.(?=\s+[A-Z]\.)/gu, mask)
    .replace(/\b[A-Z]\.(?=\s+\p{Lu}\p{Ll})/gu, mask);
  return Array.from(sentences.segment(adjusted), part => part.index + part.segment.length);
}

function boundedEnds(value) {
  if (value.length <= MAX_SEGMENT_LENGTH) return [value.length];
  const ends = [];
  let start = 0;
  let wordEnd = 0;
  let index = 0;
  for (const character of value) {
    if (index + character.length - start > MAX_SEGMENT_LENGTH && index > start) {
      start = wordEnd > start ? wordEnd : index;
      ends.push(start);
      if (index + character.length - start > MAX_SEGMENT_LENGTH && index > start) {
        start = index;
        ends.push(start);
      }
    }
    index += character.length;
    if (/\s/u.test(character)) wordEnd = index;
  }
  ends.push(value.length);
  return ends;
}

export function segmentText(source) {
  const text = ingestText(source);
  const paragraphs = [];
  const segments = [];
  for (const { kind, start, end } of paragraphRanges(text)) {
    const value = text.slice(start, end);
    const paragraph = { kind, start, end, first: segments.length, last: segments.length };
    const ends = sentenceEnds(value, kind);
    if (ends.at(-1) !== value.length) ends.push(value.length);
    let offset = 0;
    let assignedEnd = start;
    for (const boundary of ends) {
      let chunkStart = offset;
      for (const chunkEnd of boundedEnds(value.slice(offset, boundary))) {
        const absoluteEnd = start + offset + chunkEnd;
        const raw = text.slice(start + chunkStart, absoluteEnd);
        if (raw.trim()) {
          segments.push({ start: assignedEnd, end: absoluteEnd, paragraph: paragraphs.length });
          assignedEnd = absoluteEnd;
        } else if (segments.length > paragraph.first) {
          segments.at(-1).end = absoluteEnd;
          assignedEnd = absoluteEnd;
        }
        chunkStart = offset + chunkEnd;
      }
      offset = boundary;
    }
    paragraph.last = segments.length - 1;
    paragraphs.push(paragraph);
  }
  return { text, paragraphs, segments };
}

export function segmentSource(document, index) {
  const { start, end } = document.segments[index];
  return document.text.slice(start, end);
}

export function timelineSegments(document) {
  let words = 0;
  return document.segments.map(({ start, end }, index) => {
    words += segmentSource(document, index).trim().split(/\s+/u).length;
    return [start, end, words];
  });
}
