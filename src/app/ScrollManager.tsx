import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router';

/**
 * Scrolls to the top on page navigation, or to the in-page section when the
 * URL contains a hash (e.g. `/#how-it-works` linked from the dashboard).
 */
export function ScrollManager() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (hash) {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (el) {
        el.scrollIntoView();
        return;
      }
    }
    window.scrollTo(0, 0);
  }, [pathname, hash]);

  return <Outlet />;
}
