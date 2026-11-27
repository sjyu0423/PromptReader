import { WEB_UNAVAILABLE, webPageAllowed } from './web/access.js';

const buttons = [...document.querySelectorAll('[data-mode]')];
const status = document.querySelector('#toolbar-status');
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
let site;
try { site = new URL(tab?.url); } catch {}
const restricted = Boolean(tab?.url && !webPageAllowed(tab.url));
const chat = site?.origin === 'https://chatgpt.com';
const youtube = site?.origin === 'https://www.youtube.com' && site.pathname === '/watch' &&
  /^[\w-]{11}$/.test(site.searchParams.get('v') ?? '');
if (chat || youtube) {
  for (const button of buttons) {
    if (['article', 'page'].includes(button.dataset.mode) || (youtube && button.dataset.mode === 'selection')) button.hidden = true;
  }
}
for (const button of buttons) {
  button.addEventListener('click', async () => {
    for (const item of buttons) item.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ target: 'setup', type: 'toolbar', tabId: tab?.id, mode: button.dataset.mode });
      if (!result?.ok) throw new Error(result?.error || 'Try opening the toolbar again.');
      window.close();
    } catch (error) {
      status.textContent = restricted ? WEB_UNAVAILABLE : error.message;
      for (const item of buttons) item.disabled = false;
    }
  });
  button.disabled = false;
}
