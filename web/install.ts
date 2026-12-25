/** Installing the editor as an app, and the service worker that makes it work offline. */

/** Chrome and Edge fire this when the page can be installed; other browsers have a menu item. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

/** Shows the button while the browser offers to install the page. */
export function setUpInstall(button: HTMLButtonElement): void {
  let offer: BeforeInstallPromptEvent | undefined;
  const set = (event?: BeforeInstallPromptEvent) => {
    offer = event;
    button.hidden = !event;
  };
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // the button takes the place of the browser's own banner
    set(event as BeforeInstallPromptEvent);
  });
  window.addEventListener('appinstalled', () => set());
  button.addEventListener('click', () => {
    const event = offer;
    set(); // an offer can be used only once
    void event?.prompt();
  });

  // Not in development, where cached files would hide changes. Without it the page works online.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((e: unknown) => console.warn('No offline support:', e));
  }
}
