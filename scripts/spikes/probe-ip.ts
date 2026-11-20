// Spike helper: create a wallet if needed, build an identity request and print the testnet IP redirect chain.
// Prints URLs with the state parameter elided; never prints the phrase or keys.
import { identityIssuanceUrl, walletPhrase } from '@sworn/chain';

const [wallet = 'operator', ipIndex = '0', identityIndex = '0'] = process.argv.slice(2);
walletPhrase(wallet, { create: true });
let url = await identityIssuanceUrl(wallet, Number(ipIndex), Number(identityIndex));
const short = (u: string) => u.replace(/state=[^&]+/, 'state=<elided>').slice(0, 300);
for (let hop = 0; hop < 8; hop++) {
  const res = await fetch(url, { redirect: 'manual' });
  console.log(hop, res.status, short(url));
  const loc = res.headers.get('location');
  if (!loc) {
    const text = await res.text();
    console.log('final body (first 3000 chars):\n', text.slice(0, 3000));
    break;
  }
  url = new URL(loc, url).toString();
}
