# Frontend Vite — tiga tahap:
#   deps  → image berisi node_modules (dipakai docker-compose.yml / mode dev)
#   build → bundel produksi (npm run build)
#   nginx → menyajikan hasil build (docker-compose.prod.yml)
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
# Kunci Supabase & branding diambil dari frontend/.env (wajib ada — lihat
# README). VITE_API_URL di-override lewat build-arg karena process.env
# lebih tinggi prioritasnya daripada file .env di Vite.
RUN grep -q "^VITE_SUPABASE_URL=" .env \
    || { echo "ERROR: frontend/.env belum ada. Salin dulu: cp frontend/.env.example frontend/.env"; exit 1; }
ARG VITE_API_URL=http://localhost:5000/api
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build

FROM nginx:1.27-alpine AS prod
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
