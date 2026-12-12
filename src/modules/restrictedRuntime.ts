import {
  getQuickJS,
  type QuickJSContext,
  type QuickJSHandle,
} from 'quickjs-emscripten';

const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_IO_BYTES = 1024 * 1024;
const MAX_MEMORY_BYTES = 16 * 1024 * 1024;

const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;

export class RestrictedPluginRuntime {
  private disposed = false;

  private constructor(
    private readonly context: QuickJSContext,
    private readonly entry: QuickJSHandle,
    private readonly invoke: QuickJSHandle,
    private readonly setDeadline: () => void,
  ) {}

  static async create(source: string): Promise<RestrictedPluginRuntime> {
    if (byteLength(source) > MAX_SOURCE_BYTES)
      throw new Error('Plugin source exceeds limit');
    const engine = await getQuickJS();
    const context = engine.newContext();
    context.runtime.setMemoryLimit(MAX_MEMORY_BYTES);
    context.runtime.setMaxStackSize(256 * 1024);
    let deadline = 0;
    let ticks = 0;
    const setDeadline = () => {
      deadline = Date.now() + 50;
      ticks = 0;
    };
    context.runtime.setInterruptHandler(
      () => ++ticks > 2000 || Date.now() > deadline,
    );
    let invoke: QuickJSHandle | undefined;
    let entry: QuickJSHandle | undefined;
    try {
      setDeadline();
      invoke = context.unwrapResult(
        context.evalCode(
          `(function(parse, stringify) {
          return function(entry, input) {
            const output = entry(parse(input));
            if (output && typeof output.then === 'function') throw new Error('Async entrypoints are unsupported');
            return stringify(output);
          };
        })(JSON.parse, JSON.stringify)`,
        ),
      );
      const exports = context.unwrapResult(
        context.evalCode(source, 'plugin.mjs', { type: 'module' }),
      );
      try {
        entry = context.getProp(exports, 'default');
      } finally {
        exports.dispose();
      }
      if (context.typeof(entry) !== 'function')
        throw new Error('Plugin must export a default function');
      return new RestrictedPluginRuntime(context, entry, invoke, setDeadline);
    } catch (error) {
      entry?.dispose();
      invoke?.dispose();
      context.dispose();
      throw new Error('Plugin initialization rejected', { cause: error });
    }
  }

  receive(input: unknown): unknown {
    if (this.disposed) throw new Error('Plugin runtime is disposed');
    const serialized = JSON.stringify(input);
    if (serialized === undefined || byteLength(serialized) > MAX_IO_BYTES) {
      throw new Error('Plugin input exceeds limit or is not JSON');
    }
    const argument = this.context.newString(serialized);
    let failed = false;
    try {
      this.setDeadline();
      const result = this.context.unwrapResult(
        this.context.callFunction(
          this.invoke,
          this.context.undefined,
          this.entry,
          argument,
        ),
      );
      try {
        if (this.context.typeof(result) !== 'string')
          throw new Error('Plugin output must be JSON');
        const output = this.context.getString(result);
        if (byteLength(output) > MAX_IO_BYTES)
          throw new Error('Plugin output exceeds limit');
        return JSON.parse(output) as unknown;
      } finally {
        result.dispose();
      }
    } catch (error) {
      failed = true;
      throw new Error('Plugin execution rejected', { cause: error });
    } finally {
      argument.dispose();
      if (failed) this.dispose();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.entry.dispose();
    this.invoke.dispose();
    this.context.dispose();
  }
}
