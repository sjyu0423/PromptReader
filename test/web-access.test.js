import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { WEB_COMMANDS, webDocumentAllowed, webPageAllowed } from '../extension/web/access.js';

test('webpage access accepts ordinary HTTP URLs and excludes restricted surfaces', () => {
  for (const url of ['https://en.wikipedia.org/wiki/Grace_Hopper', 'http://example.test/page']) {
    assert.equal(webPageAllowed(url), true);
  }
  for (const url of [undefined, 'chrome://settings/', 'chrome-extension://test/page.html', 'file:///notes.html',
    'about:blank', 'view-source:https://example.test', 'https://chromewebstore.google.com/detail/example',
    'https://chrome.google.com/webstore/category/extensions']) {
    assert.equal(webPageAllowed(url), false, String(url));
  }
});

test('webpage playback messages require the particular active granted document', () => {
  const sender = { url: 'https://example.test', documentId: 'granted', frameId: 0, documentLifecycle: 'active' };
  assert.equal(webDocumentAllowed(sender, 'granted'), true);
  assert.equal(webDocumentAllowed(sender, undefined), false);
  assert.equal(webDocumentAllowed(sender, 'another-document'), false);
  assert.equal(webDocumentAllowed({ ...sender, frameId: 1 }, 'granted'), false);
  assert.equal(webDocumentAllowed({ ...sender, documentLifecycle: 'cached' }, 'granted'), false);
  assert.equal(webDocumentAllowed({ ...sender, url: 'chrome://version' }, 'granted'), false);
});

test('webpage permissions remain temporary and all reading methods have configurable Chrome commands', async () => {
  const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.host_permissions, ['http://127.0.0.1/*']);
  assert.ok(manifest.permissions.includes('activeTab') && manifest.permissions.includes('scripting'));
  assert.ok(!manifest.permissions.includes('tabs') && !manifest.permissions.includes('history'));
  assert.deepEqual(manifest.content_scripts.flatMap(script => script.matches),
    ['https://chatgpt.com/*', 'https://www.youtube.com/*']);
  assert.deepEqual(Object.values(WEB_COMMANDS), ['selection', 'article', 'page']);
  assert.deepEqual(Object.keys(manifest.commands).sort(), ['open-reader', ...Object.keys(WEB_COMMANDS)].sort());
});
