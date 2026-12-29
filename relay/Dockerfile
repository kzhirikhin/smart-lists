# Сервер синхронизации одним контейнером: его можно запустить на любом хостинге.
# Образ закреплён по содержимому, обновляет его Dependabot.
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Без install-хуков: готовый модуль SQLite лежит внутри пакета Evolu.
RUN npm ci --omit=dev --ignore-scripts

FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
ENV NODE_ENV=production RELAY_DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
EXPOSE 4000
# Диск хостинга принадлежит root, поэтому контейнер стартует от root, отдаёт
# каталог данных пользователю node и дальше работает только от него, без
# возможности вернуть права. exec — чтобы сигнал остановки дошёл до сервера.
CMD ["sh", "-c", "mkdir -p /data && chown node:node /data && exec setpriv --reuid=node --regid=node --init-groups --no-new-privs --inh-caps=-all --bounding-set=-all node src/main.ts"]
