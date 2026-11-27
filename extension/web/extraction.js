var promptReaderWebExtraction = globalThis.promptReaderWebExtraction ?? (() => {
  const excluded = [
    'script', 'style', 'noscript', 'template', 'iframe', 'svg', 'canvas', 'audio', 'video', 'input', 'textarea', 'select',
    '[contenteditable]:not([contenteditable="false"])', '[data-promptreader]', '[hidden]', '[inert]', '[aria-hidden="true"]',
    '.sr-only', '.visually-hidden', '[data-paywall-hidden="true"]', '[data-requires-subscription="true"]',
  ].join(',');
  const chrome = [
    'nav', 'footer', 'button', 'dialog', '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
    '[role="button"]', '[role="menu"]', '[role="dialog"]', '[aria-modal="true"]', '[role="search"]',
    '[data-ad-slot]', '[data-ad-client]', '[data-ad-unit]', 'ins.adsbygoogle', '.advertisement', '.ad-container',
    '.mw-editsection', '.lineno', '.line-numbers-rows', '.votearrow', '.hnmore', '.pagetop', '.yclinks',
    'shreddit-post-overflow-menu', 'shreddit-post-share-button', 'shreddit-async-loader',
  ].join(',');
  const block = [
    'address', 'article', 'aside', 'blockquote', 'caption', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer',
    'header', 'hr', 'li', 'main', 'ol', 'p', 'section', 'summary', 'table', 'ul', '[role="heading"]',
  ].join(',');
  const paywall = 'dialog[open]:is([id*="paywall" i],[class*="paywall" i]),' +
    '[aria-modal="true"]:is([id*="paywall" i],[class*="paywall" i],[data-paywall])';

  function view(node) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility) ||
        style.contentVisibility === 'hidden' || Number(style.opacity) === 0 || /blur\(/.test(style.filter) ||
        /inset\(50%/.test(style.clipPath)) return;
    return style;
  }

  function unavailable(node, selection) {
    return node.matches(excluded) || (!selection && (node.matches(chrome) ||
      (node.matches('header,footer') && !node.closest('article,main,[role="main"],[role="article"]'))));
  }

  function clippedY(node, style) {
    if (node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 1 &&
        (['hidden', 'clip'].includes(style.overflowY) || Number(style.webkitLineClamp) > 0)) {
      const { top, bottom } = node.getBoundingClientRect();
      return [top + node.clientTop, Math.min(bottom, top + node.clientTop + node.clientHeight)];
    }
  }

  function collect(root, selection) {
    let buffer = '';
    let spans = [];
    let text = '';
    const pieces = [];
    const lists = new WeakMap();
    let prefix = '';
    const document = root.ownerDocument;
    const probe = document.createRange();

    function flush(preformatted = false) {
      const value = preformatted ? buffer : buffer.trimEnd();
      if (value.trim()) {
        if (text) text += '\n\n';
        let fence = '';
        if (preformatted) {
          let size = 3;
          for (const match of value.matchAll(/^ {0,3}(~{3,})/gm)) size = Math.max(size, match[1].length + 1);
          fence = '~'.repeat(size);
        }
        if (fence) text += fence + '\n';
        for (const span of spans) {
          const end = Math.min(span.end, value.length);
          if (span.start < end) {
            const to = span.end - span.start === span.to - span.from ? span.from + end - span.start : span.to;
            pieces.push({ ...span, to, start: span.start + text.length, end: end + text.length });
          }
        }
        text += value;
        if (fence) text += (value.endsWith('\n') ? '' : '\n') + fence;
      }
      buffer = '';
      spans = [];
    }

    function write(value, node, from, to) {
      if (prefix) {
        if (!value.trim()) return;
        buffer += prefix;
        prefix = '';
      }
      if (!value) return;
      const start = buffer.length;
      buffer += value;
      if (!node) return;
      const last = spans.at(-1);
      if (last?.node === node && last.end === start && last.to === from &&
          last.end - last.start === last.to - last.from && value.length === to - from) {
        last.end = buffer.length;
        last.to = to;
      } else spans.push({ node, from, to, start, end: buffer.length });
    }

    function inClip(node, from, to, clip) {
      if (!clip) return true;
      probe.setStart(node, from);
      probe.setEnd(node, to);
      return [...probe.getClientRects()].some(rect =>
        rect.width > 0 && rect.height > 0 && rect.top >= clip[0] - 1 && rect.bottom <= clip[1] + 1);
    }

    function readText(node, preformatted, clip) {
      const start = selection?.startContainer === node ? selection.startOffset : 0;
      const end = selection?.endContainer === node ? selection.endOffset : node.length;
      const value = node.data.slice(start, end);
      if (preformatted && !clip) return write(value, node, start, end);
      for (const match of value.matchAll(/\s+|\S+/gu)) {
        const from = start + match.index;
        const to = from + match[0].length;
        if (!inClip(node, from, to, clip)) continue;
        if (preformatted || match[0].trim()) write(match[0], node, from, to);
        else if (buffer && !/\s$/.test(buffer)) write(' ', node, from, to);
      }
    }

    function listMarker(node) {
      const list = node.parentElement;
      if (list?.tagName !== 'OL') return '- ';
      if (!lists.has(list)) {
        const items = [...list.children].filter(child => child.tagName === 'LI');
        const step = list.reversed ? -1 : 1;
        let index = list.hasAttribute('start') ? list.start : step === 1 ? 1 : items.length;
        for (const item of items) {
          if (item.hasAttribute('value')) index = item.value;
          lists.set(item, index);
          index += step;
        }
        lists.set(list, true);
      }
      return `${lists.get(node)}. `;
    }

    function walk(node, flat = false, preformatted = false, clipping) {
      if (selection && !selection.intersectsNode(node)) return;
      if (node.nodeType === Node.TEXT_NODE) return readText(node, preformatted, clipping);
      if (node.nodeType !== Node.ELEMENT_NODE || unavailable(node, selection)) return;
      const style = view(node);
      if (!style) return;
      const clip = clippedY(node, style);
      if (clip && clipping) {
        clip[0] = Math.max(clip[0], clipping[0]);
        clip[1] = Math.min(clip[1], clipping[1]);
      }
      const limits = clip ?? clipping;
      const tag = node.tagName;
      if (tag === 'BR') {
        if (buffer || preformatted) write('\n');
        return;
      }
      // Layout tables may wrap entire tables. Keep their nested rows as blocks.
      const row = tag === 'TR' && !flat && ![...node.cells].some(cell => cell.querySelector('table'));
      const code = tag === 'PRE' && !flat;
      const heading = /^H[1-6]$/.test(tag) ? Number(tag[1]) :
        node.getAttribute('role') === 'heading' ? Math.min(6, Math.max(1, Number(node.getAttribute('aria-level')) || 2)) : 0;
      const boundary = !flat && (tag === 'TR' || code || heading || node.matches(block) ||
        ['block', 'list-item', 'flex', 'grid', 'table'].includes(style.display));
      const cellBlock = flat && !preformatted && node.matches(block);
      if (boundary) flush();
      else if (cellBlock && buffer && !/\s$/.test(buffer)) write(' ');
      if (!selection && !flat) {
        if (heading) prefix = '#'.repeat(heading) + ' ';
        if (tag === 'LI') prefix = listMarker(node);
      }
      const first = tag === 'DETAILS' && !node.open ? node.querySelector(':scope > summary') : undefined;
      const children = tag === 'DETAILS' && !node.open ? (first ? [first] : []) : node.childNodes;
      let cells = 0;
      for (const child of children) {
        if (row && child.nodeType === Node.TEXT_NODE && !child.data.trim()) continue;
        if (row && ['TD', 'TH'].includes(child.tagName)) {
          const before = buffer;
          const previousSpanCount = spans.length;
          if (cells) {
            if (!/\s$/.test(buffer)) write(' ');
            write('| ');
          }
          const start = buffer.length;
          walk(child, true, preformatted, limits);
          if (buffer.slice(start).trim()) cells++;
          else {
            buffer = before;
            spans.length = previousSpanCount;
          }
        } else walk(child, flat || row || code, preformatted || code, limits);
      }
      if (boundary) {
        flush(code);
        if (heading || tag === 'LI') prefix = '';
      } else if (cellBlock && buffer && !/\s$/.test(buffer)) write(' ');
    }

    for (let parent = root.parentElement; parent; parent = parent.parentElement) {
      if (unavailable(parent, selection) || !view(parent)) return { text, pieces };
    }
    walk(root);
    flush();
    return { text, pieces };
  }

  function withPageHeading(document, root, source) {
    if (root.querySelector('h1')) return source;
    const heading = (root.closest('main, [role="main"]') ?? document.body).querySelector('h1');
    if (!heading || !(heading.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING)) return source;
    const headline = collect(heading);
    const title = headline.text.replace(/^# /, '');
    if (!title || !document.title.toLowerCase().includes(title.toLowerCase())) return source;
    const offset = headline.text.length + 2;
    return { text: headline.text + '\n\n' + source.text, pieces: [
      ...headline.pieces, ...source.pieces.map(part => ({ ...part, start: part.start + offset, end: part.end + offset })),
    ] };
  }

  function articleRoot(document) {
    const hostname = document.location.hostname;
    const sites = [
      ['github.com', 'main .markdown-body, #readme .markdown-body'],
      ['wikipedia.org', 'main#content, #mw-content-text .mw-parser-output'],
      ['reddit.com', 'shreddit-post'],
      ['news.ycombinator.com', '.comment-tree'],
    ];
    const preferred = sites.find(([site]) => hostname === site || hostname.endsWith('.' + site))?.[1];
    if (preferred) {
      const root = [...document.querySelectorAll(preferred)].find(node => view(node) &&
        (hostname !== 'www.reddit.com' || document.location.pathname.includes('/comments/')));
      if (root) {
        const source = collect(root);
        if (source.text) return source;
      }
    }
    const candidates = [...document.querySelectorAll('article, [role="article"], [data-article-body], [itemprop="articleBody"]')];
    let best, score = 0;
    for (const candidate of candidates) {
      if (candidate.parentElement?.closest('article, [role="article"], [data-article-body], [itemprop="articleBody"]')) continue;
      const source = collect(candidate);
      const content = source.text;
      const next = content.length;
      if (next > score && (next >= 140 || candidate.querySelector('p, pre, blockquote, table') && /\n\n/.test(content))) {
        best = { root: candidate, source };
        score = next;
      }
    }
    // A collection of equally prominent articles usually represents a feed or listing.
    if (best && (candidates.length < 2 || score >= 240)) return withPageHeading(document, best.root, best.source);
    const main = document.querySelector('main, [role="main"]');
    if (main) {
      const source = collect(main);
      if (source.text && main.querySelector('p, article, pre, h1, h2, table')) return source;
    }
  }

  function read(document, mode, savedSelection) {
    if (!document.body) throw new Error('Wait for the page to load, then try again.');
    if ([...document.querySelectorAll(paywall)].some(node => view(node) && node.getClientRects().length)) {
      throw new Error('This page shows an access restriction. Open an accessible page or dismiss the restriction if the site allows it.');
    }
    let content;
    let fallback = false;
    if (mode === 'selection') {
      const selection = document.getSelection();
      const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : savedSelection;
      if (!range || range.collapsed || !range.commonAncestorContainer.isConnected) {
        throw new Error('Select some visible text on the page, then try again.');
      }
      content = collect(document.body, range);
    } else if (mode === 'article') {
      content = articleRoot(document);
      fallback = !content;
    }
    content ??= collect(document.body);
    if (!content.text) throw new Error('No readable visible text was found. Try selecting a passage on the page.');
    return { ...content, kind: 'webpage', narration: 'full', title: document.title.trim() || document.location.hostname, source: document.location.hostname,
      mode: fallback ? 'page' : mode, fallback };
  }

  function ranges(source, start, end, document) {
    const { pieces } = source;
    let lo = 0, hi = pieces.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (pieces[mid].end <= start) lo = mid + 1;
      else hi = mid;
    }
    const found = [];
    for (let i = lo; i < pieces.length && pieces[i].start < end; i++) {
      const part = pieces[i];
      if (!part.node.isConnected || part.to > part.node.length) continue;
      const identicalLength = part.end - part.start === part.to - part.from;
      const from = part.from + (identicalLength ? Math.max(0, start - part.start) : 0);
      const to = identicalLength ? part.from + Math.min(part.end, end) - part.start : part.to;
      if (part.node.data.slice(from, to).replace(/\s+/gu, ' ') !==
          source.text.slice(Math.max(start, part.start), Math.min(end, part.end)).replace(/\s+/gu, ' ')) continue;
      const range = document.createRange();
      range.setStart(part.node, from);
      range.setEnd(part.node, to);
      found.push(range);
    }
    return found;
  }

  return { read, ranges };
})();
