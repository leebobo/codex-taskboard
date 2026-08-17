interface LifecycleDatabase {
  close(): void;
}

interface LifecycleServer {
  connect(): Promise<void>;
  close(): Promise<void>;
}

interface LifecycleSignals {
  add(signal: NodeJS.Signals, listener: () => void): void;
  remove(signal: NodeJS.Signals, listener: () => void): void;
  onError(error: unknown): void;
}

export interface TaskboardServerLifecycleDependencies<TDatabase extends LifecycleDatabase> {
  openDatabase(): TDatabase;
  initialize(database: TDatabase): Promise<LifecycleServer>;
  signals: LifecycleSignals;
}

export async function runTaskboardServerLifecycle<TDatabase extends LifecycleDatabase>(
  dependencies: TaskboardServerLifecycleDependencies<TDatabase>,
): Promise<void> {
  const database = dependencies.openDatabase();
  let server: LifecycleServer | undefined;
  let closePromise: Promise<void> | undefined;
  let signalsActive = false;

  const close = () => closePromise ??= (async () => {
    let serverError: unknown;
    try {
      await server?.close();
    } catch (error) {
      serverError = error;
    }

    let databaseError: unknown;
    try {
      database.close();
    } catch (error) {
      databaseError = error;
    }

    if (serverError !== undefined && databaseError !== undefined) {
      throw new AggregateError([serverError, databaseError], "Taskboard server and database cleanup failed.");
    }
    if (serverError !== undefined) throw serverError;
    if (databaseError !== undefined) throw databaseError;
  })();

  const removeSignalListeners = () => {
    if (!signalsActive) return;
    signalsActive = false;
    dependencies.signals.remove("SIGINT", onSignal);
    dependencies.signals.remove("SIGTERM", onSignal);
  };
  const onSignal = () => {
    if (!signalsActive) return;
    removeSignalListeners();
    void close().catch((error) => {
      try { dependencies.signals.onError(error); } catch { /* Signal cleanup must not reject without an observer. */ }
    });
  };

  try {
    server = await dependencies.initialize(database);
    signalsActive = true;
    dependencies.signals.add("SIGINT", onSignal);
    dependencies.signals.add("SIGTERM", onSignal);
    await server.connect();
  } catch (error) {
    removeSignalListeners();
    try {
      await close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Taskboard server failed and cleanup also failed.");
    }
    throw error;
  }
}

export function reportTaskboardSignalError(error: unknown): void {
  const detail = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(`Codex Taskboard failed to close: ${detail}\n`);
  process.exitCode = 1;
}
