'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import '@/lib/install-prompt'; // hears the offer of the browser before the settings are opened

// The worker comes with the first page after the login, and the chat window belongs to a page that has it.
const WITHOUT_WORKER = ['/login', '/chat-popup'];

/** Registers public/sw.js, which shows a notice when a page cannot be reached. Renders nothing. */
export default function ServiceWorker() {
  const wanted = !WITHOUT_WORKER.includes(usePathname());

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !wanted) return;
    navigator.serviceWorker?.register('/sw.js', { updateViaCache: 'none' })
      .catch((error) => console.warn('service worker not registered', error));
  }, [wanted]);

  return null;
}
