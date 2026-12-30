# Builds the screens, then copies only what's needed to run into a small image.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY server ./server
COPY integrations ./integrations
COPY ir-codes ./ir-codes
COPY web ./web
RUN npm run build && npm prune --omit=dev
# Matter's library brings its source and a second build along, which nothing uses: 150 MB becomes about 20.
RUN cd node_modules/@matter && rm -rf */src */dist/cjs && find . -name '*.map' -delete -o -name '*.d.ts' -delete

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=8300 PORCHLIGHT_IN_DOCKER=1
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server ./server
COPY --from=build /app/integrations ./integrations
COPY --from=build /app/ir-codes ./ir-codes
COPY --from=build /app/web/dist ./web/dist
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8300 8343 4002/udp
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8300/health || exit 1
CMD ["node", "server/index.js"]
