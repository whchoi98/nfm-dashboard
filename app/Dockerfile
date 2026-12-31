# Build context = repo root (monorepo): docker build -f app/Dockerfile .
# The Alpine version is written out: the last stage takes node from here and must have the same libraries.
FROM public.ecr.aws/docker/library/node:22-alpine3.25 AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
# All workspace manifests must exist for npm ci to resolve the workspace tree.
COPY app/package.json app/
COPY collector/package.json collector/
COPY infra/package.json infra/
COPY judge/package.json judge/
RUN npm ci --workspace app

FROM public.ecr.aws/docker/library/node:22-alpine3.25 AS build
WORKDIR /repo
COPY --from=deps /repo/node_modules ./node_modules
# package-lock.json lets Next infer the workspace root for standalone tracing.
COPY tsconfig.base.json package.json package-lock.json ./
COPY app ./app
# /api/releases reads it during the build.
COPY CHANGELOG.md ./
# Workspace-nested deps (version conflicts get placed under app/node_modules).
COPY --from=deps /repo/app/node_modules ./app/node_modules
COPY collector/src/types.ts ./collector/src/types.ts
# RUM (aws-rum-pipeline): NEXT_PUBLIC_* are inlined into the bundle at build
# time; unset args disable collection (RumProvider renders nothing).
ARG NEXT_PUBLIC_RUM_ENDPOINT
ARG NEXT_PUBLIC_RUM_API_KEY
ENV NEXT_PUBLIC_RUM_ENDPOINT=$NEXT_PUBLIC_RUM_ENDPOINT \
    NEXT_PUBLIC_RUM_API_KEY=$NEXT_PUBLIC_RUM_API_KEY
RUN cd app && npx next build

# Only node itself: the server needs no npm, and 65 of the 69 known vulnerabilities of the image were in
# the packages that npm brings (2026-12-31). User, group and libraries are those of the node image.
FROM public.ecr.aws/docker/library/alpine:3.25
RUN apk upgrade --no-cache && apk add --no-cache libstdc++ \
  && addgroup -g 1000 node && adduser -u 1000 -G node -s /bin/sh -D node
COPY --from=build /usr/local/bin/node /usr/local/bin/node
WORKDIR /srv
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /repo/app/.next/standalone ./
COPY --from=build /repo/app/.next/static ./app/.next/static
COPY --from=build /repo/app/public ./app/public
EXPOSE 3000
CMD ["node", "app/server.js"]
