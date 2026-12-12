import { pluginContextKey, type PluginContext } from './contract';

export class PluginInstanceScope {
  readonly contextKey: string;
  private readonly controller = new AbortController();
  private readonly cleanups = new Set<() => void>();

  constructor(context: PluginContext) {
    this.contextKey = pluginContextKey(context);
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  assertActive(): void {
    if (this.signal.aborted)
      throw new Error('Plugin instance has been revoked');
  }

  registerCleanup(cleanup: () => void): () => void {
    this.assertActive();
    this.cleanups.add(cleanup);
    return () => {
      this.cleanups.delete(cleanup);
    };
  }

  run<Result>(
    operation: (signal: AbortSignal) => Promise<Result>,
  ): Promise<Result> {
    this.assertActive();
    return new Promise<Result>((resolve, reject) => {
      const onAbort = () =>
        reject(new Error('Plugin instance has been revoked'));
      this.signal.addEventListener('abort', onAbort, { once: true });
      Promise.resolve()
        .then(() => {
          this.assertActive();
          return operation(this.signal);
        })
        .then(
          (result) => {
            this.signal.removeEventListener('abort', onAbort);
            if (this.signal.aborted) {
              onAbort();
            } else {
              resolve(result);
            }
          },
          (error: unknown) => {
            this.signal.removeEventListener('abort', onAbort);
            reject(error);
          },
        );
    });
  }

  dispose(): void {
    if (this.signal.aborted) return;
    this.controller.abort();
    const cleanups = [...this.cleanups];
    this.cleanups.clear();
    const errors: unknown[] = [];
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(
        errors,
        'Plugin cleanup failed after revocation',
      );
    }
  }
}
