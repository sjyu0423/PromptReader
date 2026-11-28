import { testLocalPairing } from './extension-provider.js';
import { forgetPairing, pairingKey, savedPairingKey, storePairingKey } from './pairing.js';
import { DEFAULT_SHORTCUTS, SHORTCUT_KEYS, SHORTCUT_LABELS, getSettings } from './settings.js';

const form = document.querySelector('#shortcuts');
const status = document.querySelector('#status');
const youtubeForm = document.querySelector('#youtube-preferences');
const youtubeStatus = document.querySelector('#youtube-status');
const controls = new Map();
function display(values) {
  for (const [action, select] of controls) select.value = values[action];
}

for (const [action, title] of Object.entries(SHORTCUT_LABELS)) {
  const label = document.createElement('label');
  label.textContent = title;
  const select = document.createElement('select');
  select.name = action;
  select.add(new Option('Disabled', ''));
  for (const key of SHORTCUT_KEYS) select.add(new Option(`Option + ${key.replace(/^(Key|Digit|Arrow)/, '')}`, key));
  label.append(select);
  document.querySelector('#bindings').append(label);
  controls.set(action, select);
}

display(DEFAULT_SHORTCUTS);
function displayYouTube(preferences) {
  for (const [key, value] of Object.entries(preferences)) {
    const input = youtubeForm.elements.namedItem(key);
    if (input.type === 'checkbox') input.checked = value;
    else input.value = value;
  }
}
getSettings().then(settings => {
  displayYouTube(settings.youtube);
  display(settings.shortcuts);
  document.documentElement.dataset.theme = settings.theme;
}).catch(error => { status.textContent = error.message; });
form.addEventListener('submit', async event => {
  event.preventDefault();
  const shortcuts = Object.fromEntries(Array.from(controls, ([action, select]) => [action, select.value]));
  const assigned = Object.values(shortcuts).filter(Boolean);
  if (new Set(assigned).size !== assigned.length) {
    const conflicts = assigned.filter((key, index) => assigned.indexOf(key) !== index);
    status.textContent = `Shortcut conflict: Option + ${[...new Set(conflicts)].map(key => key.replace(/^(Key|Digit|Arrow)/, '')).join(', ')} is assigned more than once.`;
    return;
  }
  try {
    await chrome.storage.local.set({ shortcuts });
    status.textContent = assigned.some(key => key === 'Space' || key.startsWith('Arrow'))
      ? 'Shortcuts saved. If Chrome, macOS, or a keyboard utility intercepts Option + Space or an arrow, choose an Option + letter.'
      : 'Shortcuts saved.';
  } catch (error) {
    status.textContent = error.message;
  }
});
document.querySelector('#reset').addEventListener('click', () => {
  display(DEFAULT_SHORTCUTS);
  form.requestSubmit();
});

document.querySelector('#chrome-shortcuts').addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }).catch(error => { status.textContent = error.message; });
});

youtubeForm.addEventListener('submit', event => event.preventDefault());
youtubeForm.addEventListener('change', async () => {
  const youtube = Object.fromEntries([...youtubeForm.elements].map(input =>
    [input.name, input.type === 'checkbox' ? input.checked : input.value]));
  try {
    await chrome.storage.local.set({ youtube });
    youtubeStatus.textContent = 'YouTube preferences saved.';
  } catch (error) {
    youtubeStatus.textContent = error.message;
  }
});

const pairingForm = document.querySelector('#service-pairing');
const pairingStatus = document.querySelector('#pairing-status');
savedPairingKey().then(key => { pairingStatus.textContent = key ? 'Pairing saved.' : 'Service not paired.'; })
  .catch(() => { pairingStatus.textContent = 'Pairing storage is unavailable.'; });
let pairingBusy = false;
pairingForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!event.isTrusted || pairingBusy) return;
  pairingBusy = true;
  const code = pairingForm.elements.code;
  try {
    const key = await pairingKey(code.value.trim());
    code.value = '';
    await testLocalPairing(key);
    await storePairingKey(key);
    pairingStatus.textContent = 'Local service authenticated and paired.';
  } catch {
    pairingStatus.textContent = 'Pairing failed. Start the updated service and check the pairing code.';
  } finally {
    code.value = '';
    pairingBusy = false;
  }
});
document.querySelector('#forget-service').addEventListener('click', async event => {
  if (!event.isTrusted || pairingBusy) return;
  try {
    await forgetPairing();
    pairingStatus.textContent = 'Pairing forgotten.';
  } catch {
    pairingStatus.textContent = 'Pairing storage is unavailable.';
  }
});
