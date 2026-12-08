# Sworn service. Keys and data are mounted at run time, never baked into the image.
FROM node:22.22.1-bookworm-slim
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@10.7.0 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/chain/package.json packages/chain/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter @sworn/server... --filter sworn
COPY packages/chain packages/chain
COPY apps/server apps/server
COPY contracts/sworn/schema contracts/sworn/schema
COPY deployments deployments
ENV SWORN_KEYS_DIR=/data/keys SWORN_DATA_DIR=/data/server PORT=4300 NODE_ENV=production
EXPOSE 4300
USER node
WORKDIR /app/apps/server
CMD ["node", "--import", "tsx", "src/index.ts"]
