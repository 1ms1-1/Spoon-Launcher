FROM node:24-slim
WORKDIR /app

RUN corepack enable

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/

RUN pnpm install

COPY packages ./packages
RUN pnpm build

ENV NODE_ENV=production
ENV SPOON_HOST=0.0.0.0
ENV SPOON_PORT=7860
ENV SPOON_DATA_DIR=/app/data

# Required secrets — set these in your host's secret settings (e.g. Hugging Face "Secrets"), never in this file:
#   SPOON_PASSWORD    login password, 8+ characters. Without it every request from outside the
#                     container is refused, so the app can't be used remotely.
#   SPOON_MASTER_KEY  16+ random characters used to encrypt stored API keys. Without it the key is
#                     written to /app/data/.spoon.key, next to the database in the same volume.
# Optional:
#   SPOON_USERNAME     login id (default: admin)
#   SPOON_TRUST_PROXY  set to 1 only behind a proxy that rewrites X-Forwarded-For / CF-Connecting-IP,
#                      so login rate limiting can tell visitors apart.

RUN mkdir -p /app/data
EXPOSE 7860
VOLUME ["/app/data"]

CMD ["pnpm", "start"]
