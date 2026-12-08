import { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';
import { credentials } from '@grpc/grpc-js';
import { TESTNET } from './network.js';

let cached: ConcordiumGRPCNodeClient | undefined;

/** The public node asking us to slow down (HTTP 429 under gRPC). */
export function isRateLimited(e: unknown): boolean {
  const err = e as { code?: unknown; message?: unknown };
  return err?.code === 'RESOURCE_EXHAUSTED' || /status code 429|429 Too Many Requests|Registry MCP rate limited/i.test(String(err?.message ?? ''));
}

/** A dropped connection (common after a long idle period) or a rate limit, not an answer from the node. */
export function isTransient(e: unknown): boolean {
  const err = e as { code?: unknown; message?: unknown };
  // A 502, 503 or 504 from the node's front proxy is a passing gateway error, not an answer.
  return err?.code === 'UNAVAILABLE' || err?.code === 'DEADLINE_EXCEEDED' || isRateLimited(e) || /ECONNRESET|EPIPE|socket hang up|HTTP status code 50[234]|Deadline exceeded|DEADLINE_EXCEEDED/i.test(String(err?.message ?? ''));
}

/**
 * Wrap a node client so queries survive dropped connections and sustained rate limits. Submissions (`send*`)
 * are not retried: a lost answer to a send is resolved by the caller from the locally computed transaction hash,
 * never by sending again.
 */
export function withRetries<T extends object>(client: T, delayMs = 500): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== 'function' || String(prop).startsWith('send')) return v;
      return (...args: unknown[]) => {
        const first = v.apply(target, args);
        if (!(first instanceof Promise)) return first;
        return (async () => {
          let attempt = first;
          for (let i = 1; ; i++) {
            try {
              return await attempt;
            } catch (e) {
              if (!isTransient(e)) throw e;
              const limited = isRateLimited(e);
              if (i > (limited ? 5 : 2)) throw e;
              // A public node's 429 can outlast a short linear retry. Back off for about a minute in total,
              // with jitter so independent verifiers do not all return at the same instant.
              const delay = limited ? delayMs * 2 ** (i + 2) * (0.8 + Math.random() * 0.4) : delayMs * i;
              await new Promise((r) => setTimeout(r, delay));
              attempt = v.apply(target, args);
            }
          }
        })();
      };
    },
  });
}

/** One TLS gRPC client to the public testnet node, shared by the process. */
export function grpc(): ConcordiumGRPCNodeClient {
  cached ??= withRetries(new ConcordiumGRPCNodeClient(TESTNET.grpcHost, TESTNET.grpcPort, credentials.createSsl(), { timeout: 30_000 }));
  return cached;
}
