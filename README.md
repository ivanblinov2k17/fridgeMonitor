# Mock system for monitoring fridge temperatures

Руководство для заказчика (запуск, добавление ХК на схему, все переменные
окружения): [README_CUSTOMER.md](README_CUSTOMER.md).

## Demo is available at 

https://fridge-monitor-ui.onrender.com/

first run could be slow and with blank data because of the host policies

## To run locally :

```

cd backend
./.venv/scripts/activate
pip install requirements.txt
uvicorn app.main:app --reload

```
python version 3.14


```

cd fridge-monitor-ui
npm install
npm run dev

```

### With Docker

Whole stack (API + frontend) in one command:

```

docker compose -f docker-compose.local.yml up --build

```

Open `http://<host>:8080` from any machine on the network: the frontend
proxies the API and the websocket, so the server's address does not need to
be configured anywhere and only port 8080 has to be reachable. SQLite is
persisted to `backend/data/`.

Port 8000 is published too, but only for reaching the API directly (`/docs`).

| Variable | Default | Purpose |
| --- | --- | --- |
| `WEB_PORT` | `8080` | Port the frontend is published on |
| `API_URL` | empty (same origin) | Full address of a backend on another host |
| `CORS_ORIGINS` | `http://localhost:8080,http://localhost:5173` | Only matters for calls straight to port 8000 |

`API_URL` is baked into the bundle at build time, so changing it needs
`--build`, not just a restart.

Backend only:

```

cd backend
docker compose up --build

```

The root `docker-compose.yml` is the Timeweb deploy file and is backend-only
on purpose: that platform forbids volumes and proxies only the first service.

### Old Docker (Windows 7, Docker Toolbox)

The local compose files work with Docker 19.03 and Compose 1.24, which is
what Docker Toolbox ships. Compose v1 has no `docker compose` subcommand, so
use the hyphenated binary:

```

docker-compose -f docker-compose.local.yml up -d --build

```

- The stack runs inside the Toolbox VirtualBox VM, so open
  `http://192.168.99.100:8080` (`docker-machine ip default` prints the
  address), not `localhost`.
- To open it from other computers on the network, forward port 8080 of the
  `default` VM in VirtualBox (Settings → Network → Adapter 1 (NAT) → Port
  Forwarding, host 8080 → guest 8080), then use the Windows machine's address.
- Toolbox shares only `C:\Users` with the VM, so keep the repository there or
  the `backend/data` volume will be empty.

Images built elsewhere can be carried over instead of building on the
server; the compose file names them `fridge-monitor-api` and
`fridge-monitor-ui`, so after loading them run `up` with `--no-build`:

```

docker save fridge-monitor-api fridge-monitor-ui -o fridge-monitor.tar
docker load -i fridge-monitor.tar
docker-compose -f docker-compose.local.yml up -d --no-build

```

## Real sensors (MV110 + MKON)

`docker-compose.local.yml` reads real sensors by default: the backend talks
Modbus TCP to the MKON gateway at `192.168.1.31`, which passes requests to
the MV110 modules on its RS-485 line.

- On start the backend tries every address in `MODBUS_UNITS` (default
  `2-16`; 1 is the gateway itself) and creates a device for every connected
  input of every module that answers. Afterwards it tries one more address
  per poll, so a module added to the line later shows up on its own.
- Inputs the module reports as switched off are not shown.
- A broken or shorted sensor, or a module that stopped answering, shows its
  state on the card instead of a temperature, and nothing is written to the
  history for it: the module keeps the last good value in its registers,
  and storing it would look like a real reading.
- Sensors are created as `Sensor 2.1` (module 2, input 1). Rename them to
  the chamber in the API docs at `http://<server>:8000/docs`,
  `PATCH /devices/{id}`.
- The first start on an existing database removes the mock devices and
  their random history.

The Export panel under the charts downloads a temperature table for a
period (`GET /export/temperatures.csv`): one row per time step, one column
per sensor, averaged over 1 min to 1 hour or raw. It is written for Excel
with Russian regional settings (`;`, decimal comma) and ISO timestamps
(`YYYY-MM-DD HH:MM:SS`), so it opens with a double click and the time
column is recognized as dates in any locale. Empty cells are times when the sensor was faulty.

Without the hardware, run the demo data instead:

```
POLLER=mock docker compose -f docker-compose.local.yml up
```

On Windows `cmd`, `set POLLER=mock` first. Other settings: `MODBUS_HOST`,
`MODBUS_PORT` (502), `MODBUS_TIMEOUT_SECONDS` (2) - see
`backend/app/core/config.py`.

To check the hardware without the stack, `tools/mv110_scan.py` finds the
module addresses and `tools/mv110_probe.py` prints one module's readings.

### Много демо-данных (неделя истории)

Мок-поллер пишет одно показание раз в несколько секунд, поэтому свежая
база показывает только последние минуты. Скрипт
`backend/scripts/seed_mock_history.py` заполняет мок-устройства
(`unit IS NULL`) историей за неделю: показания, выходы за пороги и обрывы
датчиков (дырки на графике). Реальные датчики не затрагиваются.

```
cd backend
.venv\Scripts\python.exe scripts\seed_mock_history.py
```

По умолчанию: 7 дней, шаг 30 с, существующая история мок-устройств
заменяется (повторный запуск даёт тот же чистый результат). Параметры:
`--days 7`, `--interval 5` (плотность как у поллера, около 1,2 млн строк),
`--keep` (дописать, не удаляя старое), `--no-events` (без аварий),
`--seed 42`, `--db путь`.

### Тайная админ-страница и удаление датчика

Кнопка удаления в обычном интерфейсе скрыта. Администратору доступны два
способа:

- **Тайная страница**: добавьте к адресу `#admin` (например,
  `http://localhost:5173/#admin`). Страница попросит пароль, после чего
  откроется тот же дашборд с баннером «Режим администратора» и видимыми
  кнопками удаления. Пароль запоминается на вкладку (sessionStorage), выход —
  кнопкой «Выйти из админки».
- **Скрытый shortcut**: в обычном режиме откройте карточку датчика и нажмите
  **Ctrl+Shift+Alt+D** — появится то же окно подтверждения с вводом пароля.

Пароль задаётся переменной `ADMIN_PASSWORD` (по умолчанию `fridge-admin`);
без верного пароля API `DELETE /devices/{id}` и `POST /admin/verify` отвечают
403.

На Render диск контейнера эфемерный, поэтому в `render.yaml` включены
`MOCK_HISTORY_DAYS=7` и `MOCK_HISTORY_INTERVAL_SECONDS=30`: при старте с
пустой базой бэкенд сам заливает неделю истории (если у мок-устройств уже
есть показания, ничего не перезаписывается). Локально это поведение
включается теми же переменными в `backend/.env`.

## Оповещения на почту (Yandex SMTP)

При переходе камеры в аварию (выход за настроенные пороги или неисправность
датчика / нет связи с модулем) сервис отправляет письмо на адреса из
`SMTP_TO`. Используется внешний SMTP Яндекса (`smtp.yandex.ru:465`, TLS).

### Как это работает

- `alarms.sync()` при открытии события создаёт запись в таблице `events` и
  в той же транзакции — запись в `notifications` со статусом `pending`. Это
  outbox: письмо не теряется при перезапуске контейнера, а опрос датчиков
  никогда не ждёт почтовый сервер.
- Фоновый воркер (`app/services/notifications.py`) раз в 5 секунд забирает
  готовые к отправке записи и шлёт их одним письмом. Если одновременно
  пропала связь с модулем на 8 датчиках, придёт одна сводка, а не 8 писем.
- Повторный опрос не создаёт новых писем: событие открывается один раз,
  пара `(event_id, kind)` уникальна. Гистерезис `ALARM_HYSTERESIS_C` не даёт
  тревоге «дребезжать» на границе порога.
- При снятии аварии отправляется письмо «тревога снята» с длительностью и
  пиковым значением. Отключается через `NOTIFY_ON_RECOVERY=false`.
  Если авария сменилась на другую (например, «выше порога» → «обрыв
  датчика»), письмо о снятии старой не шлётся — приходит только новое
  оповещение о текущей проблеме.
- Ошибка SMTP не роняет опрос: письмо остаётся в очереди и повторяется до
  `SMTP_MAX_ATTEMPTS` раз с растущей паузой (30 с, 60 с, 120 с… до 15 мин).
  Неверный пароль или отклонённый получатель помечаются `failed` сразу.
  Состояние очереди и текст последней ошибки видны в `GET /notifications`.
- Письма отправляются только по новым авариям. Уже открытые на момент
  запуска аварии повторно не рассылаются; неотправленные письма из очереди
  после перезапуска дошлются.

### Настройка Яндекса

1. Заведите (или используйте существующий) ящик на `yandex.ru`, например
   `fridge-alerts@yandex.ru`. Отправлять можно только с него или с
   подтверждённого в Яндекс 360 алиаса.
2. В Яндекс ID включите двухфакторную аутентификацию и создайте **пароль
   приложения** для «Почты»: <https://id.yandex.ru/security/app-passwords>.
   В `SMTP_PASSWORD` указывается именно он, а не основной пароль ящика.
3. Пропишите переменные (корневой `.env` для Docker, `backend/.env` для
   локального запуска бэкенда):

   ```env
   SMTP_HOST=smtp.yandex.ru
   SMTP_PORT=465
   SMTP_USERNAME=fridge-alerts@yandex.ru
   SMTP_PASSWORD=пароль_приложения
   SMTP_TO=manager@example.com,shop@example.com
   ```

   `SMTP_TO` — список получателей через запятую. `SMTP_FROM` можно не
   задавать: отправителем будет `SMTP_USERNAME`.

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `SMTP_HOST` | `smtp.yandex.ru` | SMTP-сервер |
| `SMTP_PORT` | `465` | 465 — TLS сразу; другой порт (например 587) — STARTTLS |
| `SMTP_USERNAME` | пусто | Логин ящика; пусто — оповещения выключены |
| `SMTP_PASSWORD` | пусто | Пароль приложения Яндекса |
| `SMTP_TO` | пусто | Получатели через запятую |
| `SMTP_FROM` | = логин | Адрес отправителя |
| `SMTP_FROM_NAME` | `Fridge Monitor` | Имя отправителя и префикс темы |
| `NOTIFY_ON_RECOVERY` | `true` | Слать письмо при снятии аварии |
| `ALERT_UTC_OFFSET_HOURS` | `3` | Часовой пояс времени в письме (Москва — UTC+3) |
| `SMTP_POLL_SECONDS` | `5` | Как часто воркер проверяет очередь |
| `SMTP_TIMEOUT_SECONDS` | `15` | Таймаут SMTP |
| `SMTP_MAX_ATTEMPTS` | `5` | Попыток отправки до статуса `failed` |
| `SMTP_RETRY_BASE_SECONDS` | `30` | Пауза перед первым повтором |

`docker-compose.local.yml` и корневой `docker-compose.yml` уже пробрасывают
эти переменные в контейнер, поэтому для Docker достаточно положить их в
корневой `.env` (он в `.gitignore`). Пароль в репозиторий не попадает.

### Проверка

- Тестовое письмо: `POST /notifications/test` в Swagger
  (`http://localhost:8000/docs`) или
  `Invoke-RestMethod -Method Post http://localhost:8000/notifications/test`.
  Ответ `502` означает, что SMTP-сервер или пароль не приняты, текст ошибки
  будет в `detail`.
- Очередь и ошибки: `GET /notifications` (фильтр `?status=failed|pending|sent`).
- Демо без железа: `$env:POLLER="mock"`, затем в Swagger
  `PATCH /devices/1` с `{"max_temp": -25}` при текущей температуре около
  −20 °C — в течение нескольких секунд придёт письмо о превышении порога.

## Резервные копии

В `docker-compose.local.yml` (и в `backend/docker-compose.yml`) есть отдельный
сервис `backup`. Он запускает `backend/scripts/backup.py` — скрипт без
сторонних зависимостей, который делает согласованный снимок SQLite через
`Connection.backup()`, проверяет его `PRAGMA integrity_check` и пишет в
`backups/` на хосте (отдельно от `backend/data`).

Скрипт также можно запускать вручную или из cron:

```
cd backend
python scripts/backup.py --once
```

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `BACKUP_DB_PATH` | из `DATABASE_URL` | Файл SQLite для копирования |
| `BACKUP_DIR` | `./backups` (в compose `/backups`) | Куда складывать копии |
| `BACKUP_INTERVAL_SECONDS` | `86400` | Пауза между копиями; `0` — один запуск и выход |
| `BACKUP_KEEP_COUNT` | `14` | Сколько последних копий хранить; `0` — не удалять |
| `BACKUP_COMPRESS` | `true` | Сжимать копии в `.db.gz`; `false` — писать `.db` |

По умолчанию копии создаются в `.db.gz`. Для ежемесячного бэкапа в корневом
`.env` можно задать `BACKUP_INTERVAL_SECONDS=2592000` (30 дней) и, например,
`BACKUP_KEEP_COUNT=12`. Бэкап делается сразу при запуске сервиса и далее
через указанный интервал.

Восстановление: остановить стек, распаковать выбранную копию
(`gzip -dc backups/fridge-....db.gz > backend/data/fridge.db` или 7-Zip на
Windows), удалить старые `fridge.db-wal`/`fridge.db-shm`, если есть, и
запустить стек снова.

## Тесты

Бэкенд — стандартный `unittest`, отдельная SQLite в памяти, реальная база и
SMTP не затрагиваются:

```
cd backend
.venv\Scripts\python.exe -m unittest discover -s tests -t . -v
```

Фронтенд — Vitest (утилиты, стор, схема, переподключение WebSocket):

```
cd fridge-monitor-ui
npm test
```

## Configuration

Backend (`backend/.env`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `sqlite+aiosqlite:///./data/fridge.db` | Database location |
| `POLL_INTERVAL_SECONDS` | `5` | Mock poller interval |
| `DEFAULT_DEVICES_COUNT` | `10` | Devices seeded on startup |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated allowed origins |

Frontend:

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | `http://127.0.0.1:8000` | Backend URL; websocket URL is derived from it |

## Деплой на Timeweb Cloud (App Platform)

Timeweb настраивается через панель, конфига в репозитории не требуется.
Приложения создаются из одного репозитория, но по отдельности.

Бэкенд сначала — фронтенду нужен его адрес на этапе сборки.

**Бэкенд** (сборка из Docker Compose):

Панель ищет `docker-compose.yml` строго в корне репозитория — для этого он
там и лежит. Подпапку `backend` указать нельзя, путь к ней задан внутри
файла через `build.context`.

| Параметр | Значение |
| --- | --- |
| Файл сборки | `docker-compose.yml` в корне |
| Порт | берётся из `EXPOSE 8000`, панель `PORT` не передаёт |
| Healthcheck | `/` |
| Переменные | `CORS_ORIGINS` = адрес фронтенда |

Compose-режим запрещает `volumes`, поэтому корневой файл их не содержит, а
`backend/docker-compose.yml` с монтированием `./data` остаётся для локальной
разработки.

**Фронтенд** (тип «Фронтенд»):

| Параметр | Значение |
| --- | --- |
| Путь к директории проекта | `fridge-monitor-ui` |
| Команда сборки | `npm ci && npm run build` |
| Директория сборки | `dist` |
| Переменные | `VITE_API_URL` = адрес бэкенда |

«Директория сборки» складывается с путём к директории проекта, а не задаётся
от корня репозитория, как сказано в документации. Здесь итог — 
`fridge-monitor-ui/dist`. Если написать полный путь, сборка пройдёт успешно,
но статика распакуется пустой и сайт отдаст 404 на все запросы.

`VITE_API_URL` вшивается в бандл при сборке, поэтому после её изменения
фронтенд нужно пересобрать — правки одной переменной недостаточно.

Диск контейнера эфемерный: SQLite обнуляется при каждом редеплое.
