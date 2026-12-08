/**
 * Development only: move a protocol-level token (or CCD) between two of the project's own testnet accounts,
 * with Sworn's sponsor paying the fee. Used to refill the programme account's bounty asset before a run.
 *
 * Usage: tsx dev/move-token.ts <asset> <amount> <from-role> <to-role>     (amount in whole units, e.g. 100)
 */
import { account, assetBalance, assetTransfer, submitSponsored, tokenDecimals, waitFinal } from '@sworn/chain';

const [asset, whole, from, to] = process.argv.slice(2);
if (!asset || !whole || !from || !to) throw new Error('usage: tsx dev/move-token.ts <asset> <amount> <from-role> <to-role>');
const decimals = asset.toUpperCase() === 'CCD' ? 6 : await tokenDecimals(asset);
const amount = BigInt(Math.round(Number(whole) * 10 ** decimals));
const toAddress = account(to).address;
const before = await assetBalance(asset, toAddress);
const { hash } = await submitSponsored(await assetTransfer(asset, toAddress, amount), from, 'sponsor');
await waitFinal(hash);
const after = await assetBalance(asset, toAddress);
console.log(`${whole} ${asset} ${from} -> ${to}: ${hash}`);
console.log(`${to} ${asset}: ${Number(before) / 10 ** decimals} -> ${Number(after) / 10 ** decimals}`);
