# Two targets:
#   dev  — `next dev` for local work (docker-compose.yml builds this one).
#   prod — the default (last) stage, what a plain `docker build` / Railway
#          deploys: a compiled build served by `next start`. Never deploy the
#          dev server — it compiles pages on demand and holds the compiler and
#          file watchers in memory, costing several times the RAM and CPU.
FROM node:24-alpine AS deps

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install

COPY . .

FROM deps AS dev

EXPOSE 3000
CMD ["npm", "run", "dev"]

FROM deps AS prod

# NEXT_PUBLIC_* values are inlined into the bundle at build time, so they
# must be present here (Railway passes service variables to declared ARGs).
# Changing one needs a rebuild/redeploy, not just a restart.
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID
ARG NEXT_PUBLIC_GMAIL_CLIENT_ID
ARG NEXT_PUBLIC_PLATFORM_FREE
ARG NEXT_PUBLIC_GA_MEASUREMENT_ID
ARG NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
ARG NEXT_PUBLIC_BING_SITE_VERIFICATION
ARG NEXT_PUBLIC_POSTHOG_KEY
ARG NEXT_PUBLIC_POSTHOG_HOST
ARG NEXT_PUBLIC_TURN_URL
ARG NEXT_PUBLIC_TURN_USERNAME
ARG NEXT_PUBLIC_TURN_CREDENTIAL
ENV NEXT_TELEMETRY_DISABLED=1

# `next build` lints and type-checks, so an ESLint error still stops the
# deploy here instead of shipping. `npm run lint:fix` fixes what it can.
RUN npm run build

EXPOSE 3000

# `next start` listens on $PORT (default 3000) on all interfaces.
CMD ["node", "node_modules/next/dist/bin/next", "start"]
