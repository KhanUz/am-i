# context: repo root (compose sets context: .)
# --- build: compile TS -------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json backend/
RUN npm ci --workspace backend

COPY backend/ backend/
RUN npm run build --workspace backend

# --- run ----------------------------------------------------------------------
# deps are hoisted into /app/node_modules; node resolves them walking up from dist
FROM node:22-alpine
WORKDIR /app/backend
ENV NODE_ENV=production

COPY --from=build /app/package.json /app/package-lock.json /app/
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/backend/package.json ./package.json
COPY --from=build /app/backend/dist ./dist

EXPOSE 8080
CMD ["node", "dist/index.js"]
