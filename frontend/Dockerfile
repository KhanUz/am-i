# context: repo root (compose sets context: .)
# --- build: vite production bundle -------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY frontend/package.json frontend/
RUN npm ci --workspace frontend

COPY frontend/ frontend/
RUN npm run build --workspace frontend

# --- run: nginx serves UI + reverse-proxies api/ws ----------------------------
FROM nginx:1.27-alpine
COPY --from=build /app/frontend/dist /usr/share/nginx/html
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 8080
