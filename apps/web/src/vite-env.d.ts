/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The Sworn service's public API. Default http://localhost:4300. */
  readonly VITE_SWORN_API?: string;
  /** WalletConnect project id; defaults to Concordium's own project id from @concordium/wallet-connectors. */
  readonly VITE_WALLETCONNECT_PROJECT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module '*?inline' {
  const css: string;
  export default css;
}
