export const WEB_COMMANDS = { 'read-selection': 'selection', 'read-article': 'article', 'read-page': 'page' };
export const WEB_UNAVAILABLE = 'PromptReader can read ordinary HTTP or HTTPS pages. Chrome pages, the Chrome Web Store and protected documents are unavailable.';

export function webPageAllowed(url) {
  try {
    const page = new URL(url);
    return ['http:', 'https:'].includes(page.protocol) &&
      page.hostname !== 'chromewebstore.google.com' &&
      !(page.hostname === 'chrome.google.com' && /^\/webstore(?:\/|$)/.test(page.pathname));
  } catch { return false; }
}

export function webDocumentAllowed(sender, documentId) {
  return Boolean(documentId && sender.documentId === documentId &&
    sender.frameId === 0 && sender.documentLifecycle === 'active' && webPageAllowed(sender.url));
}
