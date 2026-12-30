// Whether this browser can install the dashboard as an app.

/** Chromium only, and not in the DOM types. It works once. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallState = 'installed' | 'available' | 'ios' | 'unavailable';

let offer: InstallPromptEvent | null = null;
let installed = false;
let asking = false;
const listeners = new Set<() => void>();

const set = (nextOffer: InstallPromptEvent | null, nextInstalled: boolean) => {
  offer = nextOffer;
  installed = nextInstalled;
  listeners.forEach((listener) => listener());
};

// The browser makes its offer once, on whatever page is open. So this module listens from the
// first script on (ServiceWorker.tsx in the root layout), and the settings read the offer later.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // no banner of the browser over the page
    set(event as InstallPromptEvent, false);
  });
  window.addEventListener('appinstalled', () => set(null, true));
}

const runsAsApp = () =>
  window.matchMedia?.('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** An iPad names itself a Mac; its touch screen tells the two apart. */
const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export function installState(): InstallState {
  if (installed || runsAsApp()) return 'installed';
  if (offer) return 'available';
  return isIos() ? 'ios' : 'unavailable';
}

export function subscribeInstallState(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Asks the user through the dialog of the browser. */
export async function install() {
  const asked = offer;
  if (!asked || asking) return;
  asking = true;
  let accepted = false;
  try {
    await asked.prompt();
    accepted = (await asked.userChoice).outcome === 'accepted';
  } catch (error) {
    console.warn('the browser did not ask to install the app', error);
  }
  asking = false;
  // After a refusal the browser may already have made its next offer.
  set(offer === asked ? null : offer, accepted);
}
