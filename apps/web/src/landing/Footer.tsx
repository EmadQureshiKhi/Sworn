import { Link } from 'react-router-dom';
import { Wordmark } from '../components/Mark';
import { API } from '../lib/api';
import deployment from '../../../../deployments/testnet.json';
import footer3200 from '../assets/img/footer-3200.webp';
import footer1600 from '../assets/img/footer-1600.webp';

const A2A = 'https://agents.34.133.165.139.sslip.io';
const GITHUB = 'https://github.com/EmadQureshiKhi/Sworn';
/** Placeholder until Sworn's own X account exists. */
const X_URL = 'https://x.com';

type Item = [string, string, boolean?];
const COLUMNS: [string, Item[]][] = [
  [
    'Rail',
    [
      ['/app', 'Dashboard'],
      ['/rail', 'The rail'],
      ['/reports', 'Reports'],
      ['/account', 'Your account'],
    ],
  ],
  [
    'Proof',
    [
      ['/ledger', 'Ledger'],
      ['/verify', 'Verify'],
      [`https://ccdexplorer.io/testnet/instance/${deployment.sworn.instance.index}/0`, 'Contract', true],
      [`${API}/health`, 'Sworn service', true],
    ],
  ],
  [
    'Agents',
    [
      ['/agents', 'Registry checks'],
      [`${A2A}/hunting-agent/.well-known/agent-card.json`, 'Hunting agent card', true],
      [`${A2A}/triage-agent/.well-known/agent-card.json`, 'Triage agent card', true],
      ['./runs/hunting-agent-programme-0.jsonl', 'A hunting run', true],
    ],
  ],
];

/** A red sky over a still sea, the cliff and its watcher on the right; the links sit in the sky. */
export function Footer() {
  const link = 'text-[15px] text-white/85 transition-colors hover:text-white';
  return (
    <footer className="relative isolate overflow-hidden bg-[#ee5222] text-white">
      <img
        src={footer3200}
        srcSet={`${footer1600} 1600w, ${footer3200} 3200w`}
        sizes="100vw"
        width={3200}
        height={1778}
        loading="lazy"
        decoding="async"
        alt="A lone figure on a cliff ledge below temple columns, over a red sea under a full moon"
        className="absolute inset-0 -z-10 hidden size-full object-cover object-[100%_50%] lg:block"
      />
      {/* the top edge dissolves into the sky colour, which is where the section above fades to */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 -z-10 hidden h-[15vw] max-h-[280px] bg-gradient-to-b from-[#ee5222] via-[#ee5222]/55 to-transparent [mask-image:linear-gradient(to_right,transparent_42%,black_68%)] lg:block" />
      <div className="px-5 pt-16 pb-12 sm:px-8 lg:min-h-[55.5vw] lg:w-[64vw] lg:pt-[4.6vw] lg:pr-0 lg:pb-0 lg:pl-[4.4vw]">
        <div className="grid grid-cols-1 gap-12 md:grid-cols-[1.25fr_2fr]">
          <div className="max-w-[440px]">
            <Link to="/" aria-label="Sworn home" className="group inline-flex text-white">
              <Wordmark size={34} lower="rgb(255 255 255 / 0.55)" className="[&>span:last-child]:text-[30px]" />
            </Link>
            <p className="mt-6 text-[16px] leading-[1.65] text-white/90">
              Sworn is a reporting rail where both sides of a security report answer for their decisions. Every figure on these pages links to the chain.
            </p>
            <div className="mt-7 flex items-center gap-3">
              <a href={X_URL} target="_blank" rel="noreferrer" aria-label="Sworn on X" className="grid size-10 place-items-center rounded-[4px] border border-white/45 text-white/90 transition-colors hover:border-white hover:text-white">
                <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="currentColor">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                </svg>
              </a>
              <a href={GITHUB} target="_blank" rel="noreferrer" aria-label="Sworn on GitHub" className="grid size-10 place-items-center rounded-[4px] border border-white/45 text-white/90 transition-colors hover:border-white hover:text-white">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
                  <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
                </svg>
              </a>
            </div>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-8 gap-y-10 sm:grid-cols-3">
            {COLUMNS.map(([title, items]) => (
              <div key={title}>
                <h2 className="text-[16px] font-medium">{title}</h2>
                <ul className="mt-5 space-y-3">
                  {items.map(([to, label, external]) => (
                    <li key={label}>
                      {external ? (
                        <a href={to} target="_blank" rel="noreferrer" className={link}>
                          {label}
                        </a>
                      ) : (
                        <Link to={to} className={link}>
                          {label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="mt-14 flex flex-col gap-2 border-t border-white/40 pt-6 text-[14px] text-white/85 sm:flex-row sm:items-center sm:justify-between lg:mt-[4.2vw]">
          <span>Built for the Concordium Trusted Agents Hackathon</span>
          <span>Sworn © 2026. Testnet only, no real funds.</span>
        </div>
      </div>
      <img
        src={footer1600}
        srcSet={`${footer1600} 1600w, ${footer3200} 3200w`}
        sizes="100vw"
        width={1600}
        height={889}
        loading="lazy"
        decoding="async"
        alt="A lone figure on a cliff ledge below temple columns, over a red sea under a full moon"
        className="block h-[420px] w-full object-cover object-[86%_50%] [mask-image:linear-gradient(to_bottom,transparent,black_20%)] lg:hidden"
      />
    </footer>
  );
}
