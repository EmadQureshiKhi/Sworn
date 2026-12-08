import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, LoaderCircle, LogOut, Smartphone, Wallet } from 'lucide-react';
import { useWallet } from '../lib/useWallet';

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Connect Concordium Wallet for Web or a mobile wallet over WalletConnect, then open the account page. */
export function WalletButton({ compact = false, tone = 'dark', onConnected }: { compact?: boolean; tone?: 'dark' | 'paper'; onConnected?: () => void }) {
  const { session, connecting, connect, disconnect } = useWallet();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const button = `inline-flex h-8 items-center gap-2 border px-3 font-mono text-[12px] tracking-[0.08em] uppercase transition-colors ${tone === 'paper' ? 'border-ink/25 text-ink hover:border-ink' : 'border-line-2 bg-[#0c0c0c] text-ink hover:border-ink-2'}`;
  const menu = `absolute right-0 z-30 mt-2 border p-1.5 shadow-2xl ${tone === 'paper' ? 'border-line bg-card' : 'border-line-2 bg-[#0c0c0c]'}`;
  const item = `flex w-full items-start gap-2.5 px-2.5 py-2 text-left ${tone === 'paper' ? 'hover:bg-sunk' : 'hover:bg-white/5'}`;
  if (session) {
    return (
      <div className="relative" ref={ref}>
        <button type="button" className={button} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
          <span className={`size-1.5 rounded-full ${session.onTestnet ? 'bg-pos' : 'bg-neg'}`} />
          <span className="normal-case">{short(session.account)}</span>
          <ChevronDown size={13} className="text-faint" />
        </button>
        {open && (
          <div role="menu" className={`${menu} w-64`}>
            <div className="cap px-2.5 py-2 text-muted">{session.onTestnet ? session.label : 'Wrong network: switch the wallet to testnet'}</div>
            <Link role="menuitem" to="/account" onClick={() => setOpen(false)} className={`${item} items-center text-[13.5px]`}>
              <Wallet size={15} /> Your account on Sworn
            </Link>
            <button role="menuitem" type="button" onClick={() => (setOpen(false), disconnect())} className={`${item} items-center text-[13.5px]`}>
              <LogOut size={15} /> Disconnect
            </button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="relative" ref={ref}>
      <button type="button" className={button} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" disabled={!!connecting}>
        {connecting ? <LoaderCircle size={14} className="animate-spin" /> : <Wallet size={14} />}
        <span className={compact ? 'hidden sm:inline' : ''}>{connecting ? 'Waiting for wallet' : 'Connect wallet'}</span>
      </button>
      {open && (
        <div role="menu" className={`${menu} w-[min(300px,calc(100vw-24px))]`}>
          <button role="menuitem" type="button" onClick={() => (setOpen(false), void connect('web').then((s) => s && onConnected?.()))} className={item}>
            <Wallet size={16} className="mt-0.5 shrink-0" />
            <span>
              <span className="block text-[13.5px] font-medium">Concordium Wallet for Web</span>
              <span className="block text-[12px] text-muted">The browser extension, set to Testnet</span>
            </span>
          </button>
          <button role="menuitem" type="button" onClick={() => (setOpen(false), void connect('mobile').then((s) => s && onConnected?.()))} className={item}>
            <Smartphone size={16} className="mt-0.5 shrink-0" />
            <span>
              <span className="block text-[13.5px] font-medium">Mobile wallet (WalletConnect)</span>
              <span className="block text-[12px] text-muted">Scan a QR code with the Concordium mobile wallet</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
