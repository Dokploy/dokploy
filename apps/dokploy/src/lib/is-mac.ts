/** Browser only: call it from an event handler or a page that skips server rendering. */
export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);
