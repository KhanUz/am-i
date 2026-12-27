# am-i admin — content deck manager
# Self-contained: node:22-alpine, no deps, serves static UI + JSON API.
FROM node:22-alpine
WORKDIR /app

COPY server.mjs package.json ./
COPY public/ public/

ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "server.mjs"]
