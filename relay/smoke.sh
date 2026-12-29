#!/usr/bin/env bash
# Проверяет собранный образ в условиях хостинга: 256 МБ памяти, диск
# принадлежит root. Запуск: relay/smoke.sh <образ>
set -euo pipefail

image="$1"
volume="$(docker volume create)"
container=""
cleanup() {
  [ -z "$container" ] || docker rm --force "$container" >/dev/null
  docker volume rm "$volume" >/dev/null
}
trap cleanup EXIT

token="smoke"
hash="$(printf '%s' "$token" | sha256sum | cut -d ' ' -f 1)"
owner="AAAAAAAAAAAAAAAAAAAAAA"

start() {
  container="$(docker run --detach --memory 256m --publish 127.0.0.1::4000 \
    --volume "$volume:/data" --env RELAY_ACCESS_HASH="$hash" "$image")"
  url="http://$(docker port "$container" 4000/tcp)"
  for _ in $(seq 50); do
    curl --silent --fail "$url/health" && return
    sleep 0.2
  done
  docker logs "$container"
  echo "Сервер не запустился" >&2
  exit 1
}
expect() {
  [ "$2" = "$3" ] || { echo "$1: ожидалось «$3», получено «$2»" >&2; exit 1; }
}
status() { curl --silent --output /dev/null --write-out '%{http_code}' "$@"; }

start
expect "без ключа" "$(status "$url/owners")" 401
expect "добавление владельца" \
  "$(status --request PUT --header "authorization: Bearer $token" "$url/owners/$owner")" 204
expect "пользователь процесса" \
  "$(docker exec "$container" sh -c 'grep -E "^(Uid|CapEff|CapBnd|NoNewPrivs)" /proc/1/status | tr -s "\t\n" " "')" \
  "Uid: 1000 1000 1000 1000 CapEff: 0000000000000000 CapBnd: 0000000000000000 NoNewPrivs: 1 "

# Остановка по сигналу, а не по таймауту, и данные после неё на месте.
docker stop --time 10 "$container" >/dev/null
expect "код остановки" "$(docker inspect --format '{{.State.ExitCode}}' "$container")" 0
docker rm "$container" >/dev/null
start
expect "владелец после перезапуска" \
  "$(curl --silent --header "authorization: Bearer $token" "$url/owners")" "[\"$owner\"]"
docker rm --force "$container" >/dev/null

# На пределе трафика сервер выходит сам и без ошибки: с другим кодом хостинг
# запустил бы его снова.
container="$(docker run --detach --memory 256m --publish 127.0.0.1::4000 \
  --env RELAY_ACCESS_HASH="$hash" --env RELAY_MAX_MONTHLY_TRAFFIC_BYTES=1 "$image")"
url="http://$(docker port "$container" 4000/tcp)"
curl --silent --output /dev/null --retry 20 --retry-all-errors --retry-delay 1 "$url/health"
expect "остановка на пределе трафика" "$(timeout 20 docker wait "$container")" 0
echo "Образ работает"
