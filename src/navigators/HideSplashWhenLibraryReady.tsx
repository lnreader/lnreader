import { useEffect } from 'react';

import { hideSplashScreen } from '@utils/splashScreen';

/**
 * Keeps the splash up through the library's first load so launch goes
 * straight from the splash to the populated library instead of flashing the
 * loading skeleton.
 */
const HideSplashWhenLibraryReady = () => {
  useEffect(() => {
    hideSplashScreen();
  }, []);

  return null;
};

export default HideSplashWhenLibraryReady;
