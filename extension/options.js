import { DEFAULT_SHORTCUTS, SHORTCUT_KEYS, SHORTCUT_LABELS, getSettings } from './settings.js';

const form = document.querySelector('form');
const status = document.querySelector('#status');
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
getSettings().then(settings => {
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
