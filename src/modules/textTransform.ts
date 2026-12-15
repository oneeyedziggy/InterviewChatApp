import type { DisplayMessage } from './contract';

export const applyTextTransform = (
  input: readonly DisplayMessage[],
  output: unknown,
): readonly DisplayMessage[] => {
  if (
    !output ||
    typeof output !== 'object' ||
    Array.isArray(output) ||
    Object.keys(output).length !== 1 ||
    !('messages' in output) ||
    !Array.isArray(output.messages) ||
    output.messages.length !== input.length
  )
    throw new Error('Invalid text transform output');
  const allowed = new Set(input.map((message) => message.id));
  const replacements = new Map<string, string>();
  let textLength = 0;
  for (const value of output.messages) {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).length !== 2 ||
      typeof value.id !== 'string' ||
      typeof value.text !== 'string' ||
      !allowed.has(value.id) ||
      replacements.has(value.id)
    )
      throw new Error('Invalid text transform message');
    textLength += value.text.length;
    if (textLength > 256 * 1024)
      throw new Error('Text transform output exceeds limit');
    replacements.set(value.id, value.text);
  }
  return input.map((message) => ({
    ...message,
    text: replacements.get(message.id)!,
  }));
};
