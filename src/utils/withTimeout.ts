/**
 * Resolves with the promise's value, or with `undefined` once `ms` have passed
 * without it settling, so one stalled step cannot hold up whatever waits on it.
 * The promise keeps running in the background. A rejection that arrives in
 * time is passed on; one that arrives later is ignored.
 */
export const withTimeout = <T>(
  promise: Promise<T>,
  ms: number,
): Promise<T | undefined> =>
  new Promise<T | undefined>((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    promise.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
