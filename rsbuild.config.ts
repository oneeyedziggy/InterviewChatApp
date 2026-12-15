import { defineConfig, type RsbuildConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';

const configuredPath = process.env.APP_BASE_PATH || '';
const basePath =
  configuredPath && configuredPath !== '/'
    ? `/${configuredPath.replace(/^\/+|\/+$/g, '')}`
    : '';
const backend = process.env.GO_SERVER_URL || 'http://127.0.0.1:3001';

export default defineConfig(
  ({ command }): RsbuildConfig => ({
    plugins: [pluginReact()],
    source: {
      entry: { index: './src/main.tsx' },
      define: {
        'process.env.NEXT_PUBLIC_BASE_PATH': JSON.stringify(basePath),
        'process.env.NEXT_PUBLIC_BUILD_STAMP': JSON.stringify(
          new Date().toISOString(),
        ),
        // MLS-only: scripts/client.mjs sets "false" when the Wasm runtime was not built.
        'process.env.NEXT_PUBLIC_MLS_ENABLED': JSON.stringify(
          process.env.NEXT_PUBLIC_MLS_ENABLED === 'false' ? 'false' : 'true',
        ),
      },
    },
    html: { title: 'Interview Chat' },
    output: {
      distPath: { root: command === 'dev' ? '.rsbuild-dev' : 'out' },
      assetPrefix: `${basePath}/`,
    },
    server: {
      port: 3100,
      strictPort: false,
      proxy: {
        [`${basePath}/api`]: { target: backend, changeOrigin: true },
        [`${basePath}/ws`]: { target: backend, changeOrigin: true, ws: true },
      },
    },
    tools: { rspack: { experiments: { asyncWebAssembly: true } } },
  }),
);
