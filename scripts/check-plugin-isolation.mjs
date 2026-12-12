import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from '@playwright/test';

const marker = 'synthetic-plugin-isolation-probe';
const received = [];
const sink = createServer((request, response) => {
  received.push(request.url);
  response.writeHead(200, { 'Content-Type': 'text/plain' });
  response.end('Synthetic isolation probe received');
});
const shell = createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html' });
  response.end(
    '<!doctype html><title>Plugin isolation probe</title><body></body>',
  );
});

const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });

const close = (server) =>
  new Promise((resolve, reject) => {
    if (!server.listening) return resolve();
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });

let browser;
try {
  const shellOrigin = await listen(shell);
  const sinkOrigin = await listen(sink);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto(shellOrigin);
  const fetchUrl = `${sinkOrigin}/fetch?marker=${marker}`;
  const navigationUrl = `${sinkOrigin}/navigation?marker=${marker}`;
  const fetchOutcome = page.waitForEvent('console', {
    predicate: (message) => message.text().startsWith('probe-fetch:'),
    timeout: 5000,
  });
  const navigation = page
    .waitForEvent('framenavigated', {
      predicate: (frame) => frame.url() === navigationUrl,
      timeout: 5000,
    })
    .then(
      () => true,
      () => false,
    );

  await page.evaluate(
    ({ fetchUrl, navigationUrl }) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute(
        'allow',
        "camera 'none'; microphone 'none'; geolocation 'none'",
      );
      frame.referrerPolicy = 'no-referrer';
      const csp = [
        "default-src 'none'",
        "script-src 'unsafe-inline'",
        "style-src 'unsafe-inline'",
        'img-src data:',
        "connect-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
        "object-src 'none'",
        "frame-src 'none'",
        "worker-src 'none'",
        "navigate-to 'none'",
      ].join('; ');
      const source = `fetch(${JSON.stringify(fetchUrl)})
      .then(() => console.log('probe-fetch:allowed'), () => console.log('probe-fetch:blocked'))
      .finally(() => window.location.replace(${JSON.stringify(navigationUrl)}));`;
      frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><script>${source}</script>`;
      document.body.append(frame);
    },
    { fetchUrl, navigationUrl },
  );

  const fetchResult = (await fetchOutcome).text();
  const navigated = await navigation;
  const leaked = received.includes(`/navigation?marker=${marker}`);
  const fetched = received.includes(`/fetch?marker=${marker}`);
  console.log(
    JSON.stringify(
      {
        browser: browser.version(),
        fetchBlocked: fetchResult === 'probe-fetch:blocked' && !fetched,
        selfNavigationObserved: navigated,
        syntheticMarkerReceived: leaked,
        uploadedCodeSafeToEnable: !leaked && !fetched,
      },
      null,
      2,
    ),
  );

  assert.equal(
    fetchResult,
    'probe-fetch:blocked',
    'CSP must block fetch in the control probe',
  );
  assert.equal(fetched, false, 'The control fetch must not reach the sink');
  if (leaked) {
    console.error(
      'BLOCKED: iframe sandbox/CSP does not prevent navigation-based plaintext exfiltration.',
    );
    process.exitCode = 1;
  } else {
    console.error(
      'No navigation leak observed; this single probe is not a complete isolation certification.',
    );
  }
} finally {
  await browser?.close();
  await Promise.all([close(shell), close(sink)]);
}
