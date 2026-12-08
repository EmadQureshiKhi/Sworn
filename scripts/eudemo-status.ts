/**
 * For each account that moves the stablecoin, show whether it holds EUDemo and is on the token's allow list.
 * Usage: tsx eudemo-status.ts
 */
import { AccountAddress, Cbor } from '@concordium/web-sdk';
import { grpc } from '@sworn/chain';

const ACCOUNTS: [string, string, string][] = [
  ['custodian (stake account)', 'operator', '36WYCpod4XuNfKinbKvGVBA9wHkPgxqKvADZ3QzNswfybAvcmy'],
  ['pool (forfeits)', 'operator', '4DVbgkDptooUicvVEGTvuXdoCAm6Wqkppc2UCqecNgCeX5wEfQ'],
  ['hunter-agent', 'hunter', '4f8ZUyq3V3QB1YfhLfuEeis1gpPUo97irVT5LF1zFt3dNN6j9c'],
  ['junk-agent', 'junk', '4XAYA2mknKkJ2XSR1zGLHA7Sz79cYNkArsRhpfUMVF67jnjncm'],
  ['programme (pays bounties)', 'programme', '4rtiAGSNS3qRbzXTD2xJFea4BxoEykuvR6MjKp5EDcUFFqnWTu'],
];

let ready = 0;
for (const [label, wallet, address] of ACCOUNTS) {
  const info: any = await grpc().getAccountInfo(AccountAddress.fromBase58(address));
  const t = (info.accountTokens ?? []).find((x: any) => String(x.id?.value ?? x.id) === 'EUDemo' || x.id?.toString?.() === 'EUDemo');
  let allowed: unknown = 'unknown';
  try {
    const state: any = t?.state?.moduleState ? Cbor.decode(t.state.moduleState) : undefined;
    allowed = state?.allowList ?? (t ? 'unknown' : false);
  } catch {
    allowed = 'unknown';
  }
  const balance = t ? Number(t.state.balance.value) / 10 ** t.state.balance.decimals : 0;
  const ok = !!t && allowed !== false;
  if (ok) ready++;
  console.log(`${ok ? 'ok  ' : 'todo'} ${label.padEnd(27)} ${wallet.padEnd(10)} ${address.slice(0, 10)}…  allow list: ${String(allowed).padEnd(7)} EUDemo: ${balance}`);
}
console.log(`\n${ready} of ${ACCOUNTS.length} accounts ready for EUDemo stakes and bounties`);
