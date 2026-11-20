/**
 * Spike 8: start a company identity for the programme at Global FinReg's testnet identity provider (index 4).
 *
 * Starts a local callback server on :4999, writes the issuance URL to internal/spikes/company-issuance-url.txt
 * (to open in a browser), and waits. The provider redirects to http://localhost:4999/identity-callback#code_uri=...;
 * the callback page posts the fragment back here, and we poll code_uri until the identity object is ready.
 * Company data entered on the provider's page must be fictitious.
 */
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchIdentityObject, identityIssuanceUrl, keysDir, storeIdentity, walletPhrase } from '@sworn/chain';

const wallet = process.argv[2] ?? 'programme';
const ipIndex = Number(process.argv[3] ?? 4);
walletPhrase(wallet, { create: true });
const url = await identityIssuanceUrl(wallet, ipIndex, 0);
const out = join(keysDir, '..', 'spikes', 'company-issuance-url.txt');
writeFileSync(out, url + '\n');
console.log(`issuance URL written to ${out}`);

const page = `<!doctype html><meta charset="utf-8"><title>Sworn identity callback</title>
<body style="font-family:system-ui;padding:2rem"><p id="s">Handing the identity back to Sworn...</p>
<script>fetch('/code', {method:'POST', body: location.hash.slice(1)}).then(r=>r.text()).then(t=>document.getElementById('s').textContent=t)</script>`;

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url?.startsWith('/identity-callback')) {
    res.writeHead(200, { 'content-type': 'text/html' }).end(page);
    return;
  }
  if (req.method === 'POST' && req.url === '/code') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      const params = new URLSearchParams(body);
      const codeUri = params.get('code_uri');
      if (!codeUri) {
        console.log('callback without code_uri:', [...params.keys()]);
        res.end(`No code_uri in callback (keys: ${[...params.keys()].join(', ')})`);
        return;
      }
      writeFileSync(join(keysDir, '..', 'spikes', 'company-code-uri.txt'), codeUri + '\n');
      res.end('Received. Sworn is waiting for the identity provider to finish; you can close this tab.');
      console.log('code_uri received; polling for the identity object (up to 24 h)');
      try {
        const idObject = await fetchIdentityObject(codeUri, { timeoutMs: 24 * 3600_000 });
        storeIdentity(wallet, ipIndex, 0, idObject);
        console.log(`identity object stored for ${wallet} (ip ${ipIndex})`);
        server.close();
      } catch (e) {
        console.log('identity polling failed:', (e as Error).message);
      }
    });
    return;
  }
  res.writeHead(404).end();
});
server.listen(4999, () => console.log('callback server listening on http://localhost:4999'));
