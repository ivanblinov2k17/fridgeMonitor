# Демо на VPS за ~200 ₽/мес (без VPN и Render)

Цель: публичная ссылка `http://<IP-сервера>` для заказчика, доступная из РФ
без VPN. На сервере поднимается весь стек (`backend + frontend + SQLite`)
через `docker-compose.local.yml`, при первом старте база сама заполняется
неделей мок-истории.

## 1. Какой VPS брать — самый слабый и дешёвый

Для этой демки хватает **самого минимального тарифа**: 1 vCPU, **512 МБ–1 ГБ
RAM**, 5–10 ГБ диска, Ubuntu 24.04, дата-центр в РФ, с включённым IPv4.
Ориентир по цене на конец 2026 — **~120–200 ₽/мес**:

| Провайдер | Тариф | Цена | Что внутри | Нюансы |
| --- | --- | --- | --- | --- |
| **Selectel** | VDS 1-1-10 | **200 ₽/мес** | 1 vCPU, 1 ГБ RAM, 10 ГБ NVMe, IPv4 включён | Москва/СПб, почасовая оплата, SLA 99.98; бывает раскуплен |
| **4VPS** | LP-cx01 Новосибирск Promo | **от 110 ₽/мес** | 1 vCPU, 1 ГБ RAM, 5 ГБ NVMe, 50 Мбит/с | самый дешёвый; мало диска и слабые отзывы, лучше собирать образы локально |
| **VDSina** | Standard 1 GB | **~$2.1 ≈ 170 ₽/мес** | 1 core, 1 ГБ RAM, 10 ГБ NVMe, 1 ТБ трафика | дата-центр в Амстердаме, посуточная оплата |
| **RuVDS** | Старт | **149 ₽** (с 31.12.2026 — 169 ₽) | 1 ядро, 512 МБ RAM, 10 ГБ HDD, IPv4 | часто нет в наличии; 512 МБ — только со swap; 1 ГБ «Старт Хит» — 279 ₽ |
| Beget | Simple | 330 ₽/мес + IPv4 | 1 vCPU, 1 ГБ RAM, 10 ГБ NVMe | не в бюджет: публичный IPv4 тарифицируется отдельно |
| Timeweb Cloud | минимальный | от ~350 ₽/мес | 1 vCPU, 1 ГБ RAM | в бюджет ~200 ₽ не попадает |

Цены — ориентир по открытым источникам на конец декабря 2026, проверяй
наличие и итоговую сумму в корзине (особенно акции и IPv4).

На 512 МБ RAM всё работает, но **обязательно** добавь swap (шаг 2) и ставь
шаг истории `MOCK_HISTORY_INTERVAL_SECONDS=60` (см. шаг 3) — база за неделю
займёт ~8 МБ вместо ~20 МБ. Если сборка на сервере всё же упадёт от нехватки
памяти — есть запасной вариант: собрать образы у себя и залить на сервер
(раздел 8).

Оплата картой РФ в панели провайдера; после оплаты придёт IP, логин `root`
и пароль (или SSH-ключ).

## 2. Быстрый старт на Selectel (рекомендуется)

1. Зарегистрируйся на [vds.selectel.ru](https://vds.selectel.ru/) и пополни
   баланс (минимальное пополнение — 200 ₽, деньги остаются на балансе и
   списываются почасово).
2. Создай сервер: тариф **VDS 1-1-10** (1 vCPU, 1 ГБ RAM, 10 ГБ NVMe, ~200 ₽/мес),
   регион Москва или СПб, образ **Ubuntu 24.04 LTS 64-bit**. Публичный IPv4
   уже включён. Добавь SSH-ключ (или сохрани пароль root).
3. Через 1–2 минуты сервер готов — скопируй его IP.
4. Подключись и запусти один скрипт:

```bash
ssh root@<IP-СЕРВЕРА>
apt update && apt install -y git
git clone https://github.com/ivanblinov2k17/fridgeMonitor.git /opt/fridgeMonitor
cd /opt/fridgeMonitor
ADMIN_PASSWORD='придумай-свой-пароль' bash setup-vps.sh
```

Скрипт сам создаст swap 2 ГБ, поставит Docker, запишет `.env` с мок-режимом
и неделей истории, соберёт и запустит стек, а в конце напечатает ссылки.

## 2b. Ручная настройка (если без скрипта)

Подключаемся:

```bash
ssh root@<IP-СЕРВЕРА>
```

Ставим swap 2 ГБ, git и Docker:

```bash
apt update && apt upgrade -y
apt install -y git curl ca-certificates

fallocate -l 2G /swapfile
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab

curl -fsSL https://get.docker.com | sh
systemctl enable --now docker
```

Если `get.docker.com` недоступен, вариант из репозитория Ubuntu:

```bash
apt install -y docker.io docker-compose-v2
```

## 3. Забираем проект и настраиваем .env

```bash
git clone https://github.com/ivanblinov2k17/fridgeMonitor.git /opt/fridgeMonitor
cd /opt/fridgeMonitor

cat > .env <<'EOF'
POLLER=mock
WEB_PORT=80
MOCK_HISTORY_DAYS=7
MOCK_HISTORY_INTERVAL_SECONDS=60
ADMIN_PASSWORD=замени-на-свой-пароль
EOF
```

- `POLLER=mock` — демо-данные без реальных датчиков.
- `WEB_PORT=80` — сайт сразу открывается по `http://<IP>`.
- `MOCK_HISTORY_DAYS=7` — при первом старте пустая база заполняется неделей
  показаний и аварий (потом это можно повторить вручную скриптом).
- `ADMIN_PASSWORD` — пароль для тайной страницы `/#admin` и удаления.

## 4. Запуск

```bash
docker compose -f docker-compose.local.yml up -d --build
```

Первая сборка занимает несколько минут. Проверка:

```bash
docker compose -f docker-compose.local.yml ps
curl -I http://127.0.0.1
```

Открывай в браузере:

- демо: `http://<IP-СЕРВЕРА>`
- тайная админка: `http://<IP-СЕРВЕРА>/#admin`

API на порту 8000 наружу не торчит (привязан к `127.0.0.1`), поэтому
снаружи открыт только сайт.

## 5. Файрвол (если включён в панели/на сервере)

Разреши только SSH и HTTP/HTTPS:

```bash
ufw allow 22
ufw allow 80
ufw allow 443
ufw enable
```

У некоторых провайдеров есть отдельная «группа безопасности» в панели —
там тоже должны быть открыты 22 и 80.

## 6. Обновление демо после новых коммитов

```bash
cd /opt/fridgeMonitor
git pull
docker compose -f docker-compose.local.yml up -d --build
```

## 7. Полезное

- Пересоздать неделю мок-истории вручную:

  ```bash
  docker compose -f docker-compose.local.yml exec backend \
    python scripts/seed_mock_history.py --days 7
  ```

- Логи: `docker compose -f docker-compose.local.yml logs -f --tail=100`
- Бэкапы SQLite: сервис `backup` сам кладёт снимки в `./backups`.
- Свой домен и HTTPS (опционально): поставь `WEB_PORT=8080` в `.env`,
  направь A-запись домена на IP, установи Caddy:

  ```bash
  apt install -y caddy
  cat > /etc/caddy/Caddyfile <<'EOF'
  demo.example.ru {
      reverse_proxy 127.0.0.1:8080
  }
  EOF
  systemctl reload caddy
  ```

  После этого `docker compose -f docker-compose.local.yml up -d` и открывай
  `https://demo.example.ru`.

## 8. Если слабый VPS не тянет сборку (512 МБ RAM)

Собери образы на своём компьютере (где Docker Desktop) и перенеси готовые
образы на сервер — тогда `npm`/`pip` на VPS вообще не запускаются:

На своём ПК (PowerShell, из папки проекта):

```powershell
docker compose -f docker-compose.local.yml build
docker save fridge-monitor-api fridge-monitor-ui -o fridge-monitor.tar
# сжать и закинуть на сервер:
scp fridge-monitor.tar root@<IP-СЕРВЕРА>:/opt/fridgeMonitor/
```

На сервере:

```bash
cd /opt/fridgeMonitor
docker load -i fridge-monitor.tar
docker compose -f docker-compose.local.yml up -d --no-build
```

Если после обновлений кончается место на диске (5–10 ГБ):

```bash
docker system prune -af
docker image prune -af
```
