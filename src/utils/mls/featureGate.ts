// MLS-only: decides whether this tab runs MLS device setup and manifest checks.
import { apiPath } from '../appPaths';

// `npm run dev` omits the MLS Wasm build unless run with --mls; other builds include it.
const clientAssetsIncluded = process.env.NEXT_PUBLIC_MLS_ENABLED !== 'false';

const serverStatusRequests = new Map<string, Promise<boolean>>();

// Fails closed to legacy-only behavior when the server status is unavailable.
export const fetchServerMlsEnabled = (): Promise<boolean> => {
  if (!clientAssetsIncluded) return Promise.resolve(false);
  const path = apiPath('/api/server-status');
  const existing = serverStatusRequests.get(path);
  if (existing) return existing;
  const pending = fetch(path)
    .then(async (response) => {
      if (!response.ok) throw new Error('Unable to load server status.');
      const status = await response.json();
      return status?.mlsEnabled === true;
    })
    .catch(() => {
      serverStatusRequests.delete(path);
      return false;
    });
  serverStatusRequests.set(path, pending);
  return pending;
};
