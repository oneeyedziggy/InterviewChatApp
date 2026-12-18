import { sha256 } from '@noble/hashes/sha2.js';
import { isArtifactDigest } from './contract';

export const MAX_COMPRESSED_PLUGIN_BYTES = 512 * 1024;
export const MAX_EXPANDED_PLUGIN_BYTES = 2 * 1024 * 1024;

export const pluginArtifactDigest = (bytes: Uint8Array): string =>
  Array.from(sha256(bytes), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );

export const decodePluginArtifact = async (
  artifact: Uint8Array,
  expectedDigest: string,
): Promise<string> => {
  if (
    !isArtifactDigest(expectedDigest) ||
    artifact.byteLength > MAX_COMPRESSED_PLUGIN_BYTES
  ) {
    throw new Error('Invalid compressed plugin artifact');
  }
  const bytes = new Uint8Array(artifact);
  if (pluginArtifactDigest(bytes) !== expectedDigest)
    throw new Error('Plugin artifact digest mismatch');
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes[2] !== 0x08) {
    throw new Error('Plugin artifact must be gzip');
  }
  const input = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  const reader = input.pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let expandedBytes = 0;
  let source = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      expandedBytes += value.byteLength;
      if (expandedBytes > MAX_EXPANDED_PLUGIN_BYTES) {
        await reader.cancel();
        throw new Error('Expanded plugin exceeds limit');
      }
      source += decoder.decode(value, { stream: true });
    }
    source += decoder.decode();
    return source;
  } finally {
    reader.releaseLock();
  }
};
