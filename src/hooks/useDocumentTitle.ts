import { useEffect } from 'react';

const APP_NAME = 'Mixora';

/** Sets `document.title` as "<title> · Mixora" (or the default tagline title). */
export function useDocumentTitle(title?: string) {
  useEffect(() => {
    document.title = title ? `${title} · ${APP_NAME}` : `${APP_NAME} — Your Music. Your Mix. Your Creativity.`;
  }, [title]);
}
