import { useEffect, useState } from 'react';
import { observeInternet } from '@services/backgroundTasks/connectivity';

export function useOffline() {
  const [offline, setOffline] = useState(false);
  useEffect(() => observeInternet(available => setOffline(!available)), []);
  return offline;
}
