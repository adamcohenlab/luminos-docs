FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && mkdir -p /var/lib/luminos-approvals && chown node:node /var/lib/luminos-approvals
COPY --chown=node:node src ./src
COPY --chown=node:node migrations ./migrations
COPY --chown=node:node public ./public
USER node
EXPOSE 3015
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.mjs"]
