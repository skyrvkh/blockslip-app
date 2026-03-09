FROM node:22-bookworm-slim AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NEXT_TELEMETRY_DISABLED=1

RUN corepack enable
WORKDIR /workspace
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm build

FROM build AS sandbox

ENV NODE_ENV=production
ENV DELIVERY_PROFILE=sandbox_testnet
WORKDIR /workspace
CMD ["pnpm", "--filter", "@blockslips/api", "start"]
