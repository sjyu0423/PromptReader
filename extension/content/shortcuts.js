function promptReaderShortcut(event, shortcuts) {
  if (!event.isTrusted || event.defaultPrevented || event.repeat || event.isComposing || !event.altKey ||
      event.ctrlKey || event.metaKey || event.shiftKey || event.getModifierState('AltGraph')) return;
  if (event.composedPath().some(element => element instanceof HTMLElement &&
      (element.isContentEditable || element.matches('input, textarea, select, [role="textbox"]')))) return;
  return Object.keys(shortcuts).find(action => shortcuts[action] === event.code);
}
