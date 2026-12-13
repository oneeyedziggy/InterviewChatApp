export const LEGACY_TILE_WORLD_DIGEST = 'df3ac9dfc5637ac323d288a2ef148331eac8020591987ab9d0f31b8a64be03c8';
export const UPDATED_TILE_WORLD_DIGEST = '088eb78b7f73d6b09351330f04d5aa7cb74139ed0b6099ec80a438672f37401d';

export const isCompatibleTileWorldUpgrade = (boundDigest: string, executionDigest: string): boolean =>
  boundDigest === LEGACY_TILE_WORLD_DIGEST && executionDigest === UPDATED_TILE_WORLD_DIGEST;
