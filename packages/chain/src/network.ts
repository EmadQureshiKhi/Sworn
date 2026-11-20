/**
 * Concordium testnet constants. Every value here was read from a live service or the SDK
 * on 2026-12-02 (the gRPC port is 20000, not 20001).
 */
export const TESTNET = {
  name: 'Testnet' as const,
  grpcHost: 'grpc.testnet.concordium.com',
  grpcPort: 20000,
  walletProxy: 'https://wallet-proxy.testnet.concordium.com',
  genesisHash: '4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796',
  /** CAIP-2 chain id used by x402 and the registry badge. */
  caip2: 'ccd:4221332d34e1694168c2a0c0b3fd0f27',
  explorer: 'https://ccdexplorer.io/testnet',
  registry: {
    cis8004: { index: 12802n, subindex: 0n },
    cis8: { index: 12801n, subindex: 0n },
    mcp: 'https://agent-registry-mcp.concordium.com/mcp',
    rest: 'https://agent-registry-mcp.concordium.com/v1',
    indexer: 'https://agent-registry-indexer.concordium.com',
  },
} as const;

export const explorerTx = (hash: string) => `${TESTNET.explorer}/transaction/${hash}`;
export const explorerAccount = (address: string) => `${TESTNET.explorer}/account/${address}`;
export const explorerInstance = (index: bigint | number, subindex: bigint | number = 0) =>
  `${TESTNET.explorer}/instance/${index}/${subindex}`;
export const explorerModule = (ref: string) => `${TESTNET.explorer}/module/${ref}`;
