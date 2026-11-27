const symbolNames = {
  '{': 'left brace', '}': 'right brace', '[': 'left bracket', ']': 'right bracket',
  '(': 'left parenthesis', ')': 'right parenthesis', '.': 'period', ',': 'comma',
  ':': 'colon', ';': 'semicolon', '-': 'dash', '_': 'underscore', '=': 'equals',
  '>': 'greater than', '<': 'less than', '*': 'asterisk', '/': 'slash',
  '#': 'hash', '+': 'plus', '!': 'exclamation mark', '?': 'question mark',
  '~': 'tilde', '`': 'backtick', '|': 'pipe', '%': 'percent', '&': 'ampersand',
  '@': 'at sign', '$': 'dollar sign',
};

export function speechText(text) {
  const trimmed = text.trim();
  const fence = /^(`{3,}|~{3,})[ \t]*(.*)$/.exec(trimmed);
  if (fence && /^(?:[\w+#.-]+)?$/.test(fence[2])) {
    return fence[2] ? `Code fence. Language: ${fence[2]}.` : 'Code fence.';
  }
  if (!/[\p{L}\p{N}]/u.test(trimmed)) {
    return Array.from(trimmed, character => {
      if (/\s/u.test(character)) return '';
      return symbolNames[character] ?? `Unicode ${character.codePointAt(0).toString(16).toUpperCase()}`;
    }).filter(Boolean).join(', ');
  }
  // Defuse macOS embedded speech commands while preserving the visible source.
  return trimmed.replaceAll('[[', '[ [');
}

export function premiumSpeechText(text) {
  return speechText(text)
    .replace(/\bC\+\+(?![\w+])/g, 'C plus plus')
    .replace(/\bC#(?![\w#])/g, 'C sharp')
    .replace(/(?<![\w.])\.NET\b/g, 'dot net');
}
