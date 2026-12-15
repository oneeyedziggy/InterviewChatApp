import type { PluginManifest } from './contract';
import { parsePluginView, type PluginView } from './renderContract';

export type PluginAction = Readonly<{
  kind: string;
  payload: unknown;
  ephemeral: boolean;
}>;

export const parsePluginUpdate = (
  output: unknown,
  manifest: PluginManifest,
): { view: PluginView; actions: readonly PluginAction[] } => {
  if (
    !output ||
    typeof output !== 'object' ||
    Array.isArray(output) ||
    !('view' in output)
  ) {
    return { view: parsePluginView(output), actions: [] };
  }
  const record = output as Record<string, unknown>;
  if (
    Object.keys(record).length !== 2 ||
    !Array.isArray(record.actions) ||
    record.actions.length > 8
  ) {
    throw new Error('Invalid plugin action batch');
  }
  const actions = record.actions.map((input: unknown): PluginAction => {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('Invalid plugin action');
    const action = input as Record<string, unknown>;
    const declaration = manifest.eventKinds?.find(
      (event) => event.kind === action.kind,
    );
    const payload = JSON.stringify(action.payload);
    if (
      !manifest.permissions.includes('room:events') ||
      Object.keys(action).length !== 2 ||
      !declaration ||
      payload === undefined ||
      new TextEncoder().encode(payload).length > 65536
    ) {
      throw new Error('Undeclared or oversized plugin action');
    }
    return Object.freeze({
      kind: declaration.kind,
      ephemeral: declaration.ephemeral,
      payload: JSON.parse(payload),
    });
  });
  return {
    view: parsePluginView(record.view),
    actions: Object.freeze(actions),
  };
};
