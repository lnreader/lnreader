const mockRecordFatalJsCrash = jest.fn();
const mockRecordNonFatalError = jest.fn();

jest.mock('../nativeCrashState', () => ({
  recordFatalJsCrash: (error: unknown) => mockRecordFatalJsCrash(error),
}));

jest.mock('../recentErrors', () => ({
  recordNonFatalError: (source: string, error: unknown) =>
    mockRecordNonFatalError(source, error),
}));

describe('installJsCrashHandler', () => {
  const originalErrorUtils = (
    globalThis as typeof globalThis & { ErrorUtils?: unknown }
  ).ErrorUtils;

  afterEach(() => {
    (globalThis as typeof globalThis & { ErrorUtils?: unknown }).ErrorUtils =
      originalErrorUtils;
  });

  it('records fatal errors via recordFatalJsCrash and non-fatal errors via recordNonFatalError', () => {
    const defaultHandler = jest.fn();
    let registeredHandler:
      | ((error: unknown, isFatal?: boolean) => void)
      | undefined;

    (
      globalThis as typeof globalThis & {
        ErrorUtils?: {
          getGlobalHandler(): typeof defaultHandler;
          setGlobalHandler(handler: typeof defaultHandler): void;
        };
      }
    ).ErrorUtils = {
      getGlobalHandler: () => defaultHandler,
      setGlobalHandler: handler => {
        registeredHandler = handler;
      },
    };

    jest.isolateModules(() => {
      const { installJsCrashHandler } = require('../installJsCrashHandler');
      installJsCrashHandler();
    });

    expect(registeredHandler).toBeDefined();

    const fatalError = new Error('fatal boom');
    registeredHandler!(fatalError, true);
    expect(mockRecordFatalJsCrash).toHaveBeenCalledTimes(1);
    expect(mockRecordFatalJsCrash).toHaveBeenCalledWith(fatalError);
    expect(mockRecordNonFatalError).not.toHaveBeenCalled();
    expect(defaultHandler).toHaveBeenCalledWith(fatalError, true);

    jest.clearAllMocks();

    const nonFatalError = new Error('unhandled rejection');
    registeredHandler!(nonFatalError, false);
    expect(mockRecordFatalJsCrash).not.toHaveBeenCalled();
    expect(mockRecordNonFatalError).toHaveBeenCalledTimes(1);
    expect(mockRecordNonFatalError).toHaveBeenCalledWith(
      'js.unhandled',
      nonFatalError,
    );
    expect(defaultHandler).toHaveBeenCalledWith(nonFatalError, false);

    jest.clearAllMocks();

    const unspecifiedFatalError = new Error('implicit non-fatal');
    registeredHandler!(unspecifiedFatalError);
    expect(mockRecordFatalJsCrash).not.toHaveBeenCalled();
    expect(mockRecordNonFatalError).toHaveBeenCalledTimes(1);
    expect(mockRecordNonFatalError).toHaveBeenCalledWith(
      'js.unhandled',
      unspecifiedFatalError,
    );
    expect(defaultHandler).toHaveBeenCalledWith(
      unspecifiedFatalError,
      undefined,
    );
  });
});
