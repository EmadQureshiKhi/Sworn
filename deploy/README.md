# Hosting the Sworn service

The service runs on one small VM with Docker: the Sworn container, the agents' A2A container, and Caddy, which gets real HTTPS certificates for `<ip>.sslip.io` and `agents.<ip>.sslip.io`.
The public pages are static on Vercel and call it.

## What the VM holds
- The code (copied from a commit, never with `internal/`).
- `deploy/data/keys`: only `accounts.json` (public index) and the `sponsor` and `custodian` key files, mode 0600, mounted read-only.
- `deploy/data/server`: the service's records and journals.
- The `agents` container (the agents' public A2A endpoints) has no mounts and no keys.

Only one service instance may run at a time: two workers would each act on the same obligations from different journals.

## Deploy or update
```bash
git archive HEAD | ssh sworn-vm 'rm -rf ~/sworn-new && mkdir ~/sworn-new && tar -x -C ~/sworn-new && rsync -a --delete --exclude deploy/data ~/sworn-new/ ~/sworn/ && rm -rf ~/sworn-new'
```

```bash
ssh sworn-vm 'cd ~/sworn/deploy && SWORN_DOMAIN=34.133.165.139.sslip.io SWORN_PUBLIC_API=https://34.133.165.139.sslip.io docker compose up -d --build'
```

Then publish the pages against it: `pnpm publish:web`.
If the Caddyfile changed, also run `docker compose up -d --force-recreate caddy` (with the same variables): a bind-mounted file replaced on disk is not seen by the running container.

## Watch it
```bash
ssh sworn-vm 'cd ~/sworn/deploy && docker compose logs -f --tail 50 sworn'
```

`GET /health` reports the sponsor's and custodian's CCD and the contract's solvency.

## Stop it
```bash
gcloud compute instances stop sworn-1 --zone us-central1-a --project sworn-26120357
```
A stopped VM still pays for its disk and static IP; delete the project to stop all charges.

## On mainnet
Keep the sponsor and custodian keys in a key management service, put the custodian behind a multi-signature account until Protocol-Level Locks replace it, and alert on sponsor balance and on any reconcile failure.
