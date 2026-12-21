FROM node:24-bookworm-slim AS build
WORKDIR /opt/daime
COPY package*.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /opt/daime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates gosu python3 python3-venv \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir -r requirements.txt
COPY --from=build /opt/daime/node_modules ./node_modules
COPY --from=build /opt/daime/dist ./dist
COPY server ./server
COPY scripts ./scripts
COPY public ./public
COPY start-container.sh ./
RUN install -d -o node -g node /data
ENV NODE_ENV=production DEMO_MODE=0 DATA_DIR=/data HOST=0.0.0.0 PORT=8787 PHOTO_AI_PYTHON=/opt/venv/bin/python
EXPOSE 8787
ENTRYPOINT ["/bin/sh", "/opt/daime/start-container.sh"]
CMD ["node", "server/index.mjs"]
