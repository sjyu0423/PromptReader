/* global Node */
const promptReaderExtraction = (() => {
  const LEGACY = '[data-message-author-role="assistant"]';
  const SEARCH = '[data-content-search-unit-key$=":assistant"], [data-chatgpt-search-unit-key$=":assistant"]';
  const ROLE = '[data-conversation-role="assistant"]';
  const ASSISTANT = `${LEGACY}, ${SEARCH}, ${ROLE}, [data-turn="assistant"]`;
  const USER = '[data-turn="user"], [data-message-author-role="user"], [data-content-search-unit-key$=":user"], ' +
    '[data-chatgpt-search-unit-key$=":user"], [data-conversation-role="user"]';
  const LIVE_TURN = '[data-talvt-turn-state]';
  const TURN = 'article[data-turn="assistant"], section[data-turn="assistant"], [data-testid^="conversation-turn-"]';
  const SEARCH_TURN = '[data-turn-key], [data-content-search-turn-key]';
  const BODY = '[data-response-body]';
  const STREAMING = '[data-is-streaming="true"], [data-streaming="true"], [data-state="streaming"], [aria-busy="true"], .result-streaming';
  const COMPLETED = '[data-is-streaming="false"], [data-streaming="false"], [data-status="complete"], [data-status="completed"], [data-status="finished"]';
  const FINISHED = new Set(['complete', 'completed', 'finished']);
  const ACTIVE = new Set(['pending', 'generating', 'streaming', 'responding', 'in-progress', 'loading', 'working']);
  const STOP = '[data-testid="stop-button"], [data-testid="stop-generating-button"], button[aria-label="Stop generating"], ' +
    'button[aria-label="Stop streaming"], [data-composer-trailing-controls] button[aria-label="Stop"], ' +
    'form[data-chatgpt-composer] button[aria-label="Stop"]';
  const ACTIONS = '[data-testid="copy-turn-action-button"], [data-testid="good-response-turn-action-button"], [data-testid="bad-response-turn-action-button"], [data-testid="read-aloud-turn-action-button"]';
  const SKIP = '[hidden], [aria-hidden="true"], [inert], .sr-only, .visually-hidden, ' +
    'button, input, select, textarea, script, style, template, noscript, svg, nav, [role="button"], [role="toolbar"], [role="menu"], ' +
    '[data-promptreader], [data-testid="turn-action-buttons"], [data-testid="copy-code-button"], ' +
    ':is(h1, h2, h3, h4, h5, h6)[data-conversation-role], .turn-action-controls';

  function hidden(element) {
    if (element.matches('[hidden], [aria-hidden="true"], [inert], .sr-only, .visually-hidden')) return true;
    const style = element.ownerDocument.defaultView.getComputedStyle(element);
    return style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
      style.contentVisibility === 'hidden';
  }

  function excluded(element) {
    return element.matches(SKIP) || hidden(element);
  }

  function visibleRoot(element, isHidden = excluded) {
    for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
      if (isHidden(ancestor)) return false;
    }
    return true;
  }

  function responses(document) {
    const groups = new Map();
    const seen = new Map();
    for (const node of document.querySelectorAll(ASSISTANT)) {
      if (node.closest(USER)) continue;
      let container = node;
      if (!node.matches(SEARCH) && node.matches(ROLE)) {
        if (node.closest(SEARCH)) continue;
        if (node.matches('h1, h2, h3, h4, h5, h6')) {
          container = node.closest(`${LIVE_TURN}, ${SEARCH_TURN}`);
          if (!container?.querySelector(BODY)) continue;
        }
      }
      if (!visibleRoot(container)) continue;
      if (!node.matches(SEARCH) && container === node &&
          (node.parentElement?.closest(`${LEGACY}, ${SEARCH}`) ||
           node.matches('[data-turn="assistant"]') && node.querySelector(`${LEGACY}, ${SEARCH}, ${ROLE}`))) continue;
      const turn = container.closest(LIVE_TURN) ?? container.closest(TURN) ??
        (container !== node || node.matches(SEARCH) ? container.closest(SEARCH_TURN) : null) ?? container;
      const bodies = [...container.querySelectorAll(BODY)].filter(body =>
        visibleRoot(body) && !body.closest(USER) && !body.parentElement?.closest(BODY));
      const roots = bodies.length ? bodies : [container];
      const id = container.dataset.messageId ?? container.dataset.chatgptSearchMessageIds;
      if (id) {
        const copies = seen.get(id) ?? [];
        if (copies.some(copy => copy.textContent.trim() === container.textContent.trim())) continue;
        copies.push(container);
        seen.set(id, copies);
      }
      if (!groups.has(turn)) groups.set(turn, { roots: new Set(), ids: new Set() });
      const group = groups.get(turn);
      if (id) group.ids.add(id);
      for (const root of roots) group.roots.add(root);
    }
    return Array.from(groups, ([turn, { roots, ids }]) => ({
      turn, roots: [...roots].filter(root => ![...roots].some(other => other !== root && other.contains(root))),
      identity: [...ids].join('|') || turn.dataset.turnId || turn.dataset.turnKey || turn.id ||
        turn.closest(SEARCH_TURN)?.getAttribute('data-content-search-turn-key') || undefined,
    }));
  }

  function followedBy(turn, document, selector) {
    return [...document.querySelectorAll(selector)].some(later =>
      !turn.contains(later) && !later.contains(turn) && visibleRoot(later, hidden) &&
      Boolean(turn.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING));
  }

  function composerStopping(document) {
    return [...document.querySelectorAll(STOP)].some(node => !node.disabled &&
      visibleRoot(node, hidden) && node.getClientRects().length > 0);
  }

  function isTurnStreaming({ turn, roots }) {
    const state = turn.getAttribute('data-talvt-turn-state')?.toLowerCase();
    return ACTIVE.has(state) || [turn, ...roots].some(root => root.closest(STREAMING) ||
      [...root.querySelectorAll(STREAMING)].some(node => visibleRoot(node)));
  }

  function status(response, available, document, stopping = composerStopping(document),
      turnStreaming = isTurnStreaming(response)) {
    const { turn, roots } = response;
    const signals = [turn, ...roots];
    const liveState = turn.getAttribute('data-talvt-turn-state')?.toLowerCase();
    if (turnStreaming) return 'streaming';
    if (available.at(-1)?.turn === turn && stopping && !followedBy(turn, document, USER)) return 'streaming';
    if (FINISHED.has(liveState) || signals.some(element => element.matches(COMPLETED) ||
        [...element.querySelectorAll(`${COMPLETED}, ${ACTIONS}`)].some(marker => {
          if (marker.matches(COMPLETED)) return visibleRoot(marker);
          return !marker.disabled && !marker.closest('[hidden], [aria-hidden="true"], [inert]');
        }))) return 'complete';
    // The rollout places the answer's read-aloud control outside its body, alongside Copy.
    // Require the answer-specific control so a user message's Copy button cannot settle an answer.
    if ([...turn.querySelectorAll('button[aria-label="Read aloud"], button[title="Read aloud"]')]
      .some(button => !button.disabled && visibleRoot(button, hidden) &&
        !roots.some(root => root.contains(button)) && !button.closest(USER))) return 'complete';
    if (followedBy(turn, document, `${USER}, ${ASSISTANT}`)) return 'complete';
    return 'unconfirmed';
  }

  function complete(response, available, document) {
    return status(response, available, document) === 'complete';
  }

  function around(text) {
    return text.trim() ? `\n\n${text.trim()}\n\n` : '';
  }

  function children(element, depth, render = serialize) {
    return Array.from(element.childNodes, child => render(child, depth)).join('');
  }

  function codeText(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.data;
    if (node.nodeType !== Node.ELEMENT_NODE || excluded(node)) return '';
    if (node.tagName === 'BR') return '\n';
    return children(node, 0, codeText);
  }

  function fencedCode(pre) {
    const blocks = [...pre.querySelectorAll('code')].filter(node =>
      !node.parentElement?.closest('code') && visibleRoot(node));
    const code = blocks[0] ?? pre;
    const language = [...code.classList].find(name => /^language-[\w+#.-]+$/.test(name))?.slice(9) ??
      (/^[\w+#.-]+$/.test(pre.dataset.language ?? '') ? pre.dataset.language : '');
    const literal = blocks.length < 2 ? codeText(code) : blocks.map(codeText).join('\n');
    if (!literal.trim()) return '';
    let fenceLength = 3;
    for (const run of literal.matchAll(/`+/g)) fenceLength = Math.max(fenceLength, run[0].length + 1);
    const fence = '`'.repeat(fenceLength);
    return `\n\n${fence}${language}\n${literal}${literal.endsWith('\n') ? '' : '\n'}${fence}\n\n`;
  }

  function mathMarkup(node) {
    const annotation = node.querySelector('annotation[encoding="application/x-tex"]');
    const presentation = node.querySelector('.katex-html') ?? node;
    const formula = annotation?.textContent.trim() || node.getAttribute('alttext') ||
      node.getAttribute('aria-label') || children(presentation, 0).trim();
    if (!formula) return '';
    return node.matches('.katex-display, math[display="block"], mjx-container[display="true"]')
      ? around(`$$\n${formula}\n$$`) : `$${formula}$`;
  }

  function listMarkup(list, depth) {
    const items = [...list.children].filter(item => item.tagName === 'LI' && !excluded(item));
    const ordered = list.tagName === 'OL';
    const reversed = list.hasAttribute('reversed');
    let number = list.hasAttribute('start') ? list.start : reversed ? items.length : 1;
    const indent = '  '.repeat(depth);
    const lines = items.map(item => {
      if (item.hasAttribute('value')) number = item.value;
      const marker = ordered ? `${number}.` : '-';
      number += reversed ? -1 : 1;
      const body = children(item, depth + 1).trim();
      return `${indent}${marker} ${body.replace(/\n(?!\s*\n|  )/g, `\n${indent}  `)}`;
    });
    return lines.length ? `\n${lines.join('\n')}\n` : '';
  }

  function tableMarkup(table, depth) {
    const rows = [...table.rows].filter(row => !excluded(row) && !excluded(row.parentElement)).map(row =>
      [...row.cells].filter(cell => !excluded(cell)).map(cell =>
        children(cell, depth).trim().replaceAll('|', '\\|').replace(/\n+/g, ' <br> ')));
    if (!rows.length) return children(table, depth);
    const caption = table.caption && !excluded(table.caption) ? around(children(table.caption, depth)) : '';
    return caption + around(rows.map(row => `| ${row.join(' | ')} |`).join('\n'));
  }

  function serialize(node, depth = 0) {
    if (node.nodeType === Node.TEXT_NODE) return node.data.replace(/[\t\r\n ]+/g, ' ');
    if (node.nodeType !== Node.ELEMENT_NODE || excluded(node)) return '';
    const tag = node.tagName.toUpperCase();
    if (node.matches('.katex-display, .katex, math, mjx-container')) return mathMarkup(node);
    if (tag === 'PRE') return fencedCode(node);
    if (tag === 'TABLE') return tableMarkup(node, depth);
    if (tag === 'OL' || tag === 'UL') return listMarkup(node, depth);
    if (tag === 'BR') return '\n';
    if (tag === 'IMG') return node.alt?.trim() ? `[Image: ${node.alt.trim()}]` : '';
    const text = children(node, depth);
    if (/^H[1-6]$/.test(tag)) return text.trim() ? around(`${'#'.repeat(Number(tag[1]))} ${text.trim()}`) : '';
    if (tag === 'BLOCKQUOTE') return text.trim() ? around(text.trim().split('\n').map(line => `> ${line}`).join('\n')) : '';
    if (['P', 'DIV', 'SECTION', 'ARTICLE', 'FIGCAPTION', 'FIGURE', 'DETAILS', 'SUMMARY', 'DL', 'DT', 'DD'].includes(tag)) return around(text);
    return text;
  }

  function extract(response) {
    return response.roots.map(root => serialize(root).trim()).filter(Boolean).join('\n\n');
  }

  const rangeIndexes = new WeakMap();

  function collectPositions(response) {
    const nodes = [];
    const document = response.turn.ownerDocument;
    for (const root of response.roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(text) { return visibleRoot(text.parentElement) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT; },
      });
      while (walker.nextNode()) nodes.push(walker.currentNode);
    }
    let readable = '';
    const positions = [];
    let previousBlock;
    for (const node of nodes) {
      const block = node.parentElement.closest('p,li,blockquote,pre,h1,h2,h3,h4,h5,h6,td,th');
      if (previousBlock && block !== previousBlock && readable && !readable.endsWith(' ')) {
        readable += ' ';
        positions.push({ node, offset: 0 });
      }
      previousBlock = block;
      for (let offset = 0; offset < node.data.length; offset++) {
        const character = /\s/.test(node.data[offset]) ? ' ' : node.data[offset];
        if (character === ' ' && (!readable || readable.endsWith(' '))) continue;
        readable += character;
        positions.push({ node, offset });
      }
    }
    return { readable, positions, roots: response.roots, signature: response.signature };
  }

  function sentenceRange(response, segment, occurrence = 0) {
    const needle = segment.trim().replace(/^\s*(?:#{1,6}|[-+*]|\d+[.)])\s+/, '').replace(/\s+/g, ' ');
    if (!needle) return null;
    let indexed = rangeIndexes.get(response.turn);
    if (!indexed || indexed.signature !== response.signature || indexed.roots.length !== response.roots.length ||
        indexed.roots.some((root, index) => root !== response.roots[index]) ||
        indexed.positions.some(({ node }, index) => index % 256 === 0 && !node.isConnected)) {
      indexed = collectPositions(response);
      rangeIndexes.set(response.turn, indexed);
    }
    const { readable, positions } = indexed;
    const document = response.turn.ownerDocument;
    let index = -1;
    for (let match = 0; match <= occurrence; match++) {
      index = readable.indexOf(needle, index + 1);
      if (index < 0) return null;
    }
    const first = positions[index];
    const last = positions[index + needle.length - 1];
    const range = document.createRange();
    range.setStart(first.node, first.offset);
    range.setEnd(last.node, last.offset + 1);
    return range;
  }

  return { responses, complete, status, composerStopping, isTurnStreaming, sentenceRange, extract,
    watchSelector: `${ASSISTANT}, ${USER}, ${TURN}, ${SEARCH_TURN}, ${LIVE_TURN}, ${STOP}, ${BODY}` };
})();
