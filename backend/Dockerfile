# Backend Express — dipakai docker-compose.yml (dev) & docker-compose.prod.yml.
FROM node:22-alpine

WORKDIR /app

# Dependensi dipasang dulu supaya lapisan cache tetap terpakai saat kode berubah.
# `npm ci` (tanpa --omit=dev) agar nodemon ikut tersedia untuk mode dev.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# NODE_ENV sengaja TIDAK di-set di sini: npm membaca NODE_ENV saat instalasi,
# dan perintah dev (nodemon) juga memakai image yang sama.
EXPOSE 5000

# docker-compose.yml menimpa perintah ini dengan `npm run dev` (nodemon)
CMD ["node", "server.js"]
