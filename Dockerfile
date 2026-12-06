FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/server/package.json packages/server/package.json
COPY packages/client/package.json packages/client/package.json
RUN npm ci
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/server packages/server
COPY packages/client packages/client
RUN npm run build
# The server only serves packages/client/dist, so the public/ sources (already copied into dist
# by Vite) are dead weight in the image. The reference-cast GLBs are artist downloads, not game
# assets: the viewer at /?cast=1 hides its Download GLB button when they are absent.
# Build with --build-arg INCLUDE_REFERENCE_CAST=1 to keep them in the image.
ARG INCLUDE_REFERENCE_CAST=0
RUN rm -rf packages/client/public \
 && if [ "$INCLUDE_REFERENCE_CAST" != "1" ]; then rm -rf packages/client/dist/models/reference-cast; fi

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=8787 AHOY_DATA_DIR=/app/.data
WORKDIR /app
# tsx is currently a root dev dependency required by the runtime entrypoint.
# Keep the installed dependency tree until it moves to production dependencies.
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /app/.data && chown node:node /app/.data
USER node
EXPOSE 8787
# Persist /app/.data with a mounted volume (docker run -v ..., or a Railway volume at /app/.data).
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "tsx", "packages/server/src/index.ts"]
