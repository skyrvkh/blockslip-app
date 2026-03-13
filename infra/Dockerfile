FROM node:22-bookworm-slim AS dependencies

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NEXT_TELEMETRY_DISABLED=1

RUN corepack enable
WORKDIR /workspace
COPY . .
RUN pnpm install --frozen-lockfile

# The local-chain profile does not run the API or web application. Keeping its
# image narrow prevents a full Next.js/Turbo build from consuming Docker
# Desktop resources before Quickstart and the contract lifecycle can start.
FROM dependencies AS chain-e2e
RUN pnpm --filter @blockslips/stellar-bootstrap build

FROM dependencies AS build
RUN pnpm build

FROM build AS sandbox

ENV NODE_ENV=production
ENV DELIVERY_PROFILE=sandbox_testnet
WORKDIR /workspace
CMD ["pnpm", "--filter", "@blockslips/api", "start"]
