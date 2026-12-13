import { useEffect } from 'react';

/**
 * Sign-in / sign-up / security screens read better a little larger on phones.
 * While one of them is on screen, <html> gets `pos-auth-scale`, which (on
 * screens under 640px only) raises the root font size; everything sized in rem
 * scales with it. Desktop and the dashboards are unaffected.
 */
let mountedCount = 0;

export function useAuthScreenScale(): void {
  useEffect(() => {
    mountedCount += 1;
    document.documentElement.classList.add('pos-auth-scale');
    return () => {
      mountedCount = Math.max(0, mountedCount - 1);
      if (mountedCount === 0) document.documentElement.classList.remove('pos-auth-scale');
    };
  }, []);
}
