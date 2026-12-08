import { Link } from 'react-router-dom';
import { Wordmark } from '../components/Mark';
import { API } from '../lib/api';
import deployment from '../../../../deployments/testnet.json';
import footer3200 from '../assets/img/footer-3200.webp';
import footer1600 from '../assets/img/footer-1600.webp';

const A2A = 'https://agents.34.133.165.139.sslip.io';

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
