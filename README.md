# TourBoard

Сервис для турагентств и туроператоров: быстрое создание и отправка подборок туров клиентам и учёт сделок в CRM.

## Состав репозитория

| Папка | Что внутри |
| --- | --- |
| `server/` | Сервер на Node.js без фреймворка. `server.js` загружает `.env`, собирает модули, обрабатывает запрос (CSRF, CORS, перебор маршрутов, статика) и запускает фоновые задачи. Рядом лежат модули подписок, заказов, оплаты, почты, уведомлений и CRM (`server/crm/`). |
| `server/services/` | Общая логика сервера по областям: `config`, `runtime` (изменяемое состояние), `data-store`, `http`, `static-files` (файлы из `public/`: типы и кэширование), `auth`, `organizations`, `collections`, `events`, `email`, `tbank-payments`, `subscriptions`, `system-monitor`. Модули подключают друг друга через `require`, без циклов. |
| `server/routes/` | Маршруты HTTP по областям: `auth`, `collections`, `clients`, `organizations`, `orders`, `tariffs`, `pages` и другие. Каждый модуль экспортирует `create…Routes(context)` и возвращает `NOT_HANDLED`, если запрос не его. |
| `server/public/` | Страницы и скрипты сайта, личного кабинета, CRM и клиентской подборки. |
| `server/db/` | Схема PostgreSQL, миграции (`migrations/`) и автотесты сервера (`test-*.js`). |
| `extension/` | Расширение Chrome: парсеры сайтов туроператоров и popup подборки. |
| `extension-tests/` | Автотесты парсеров расширения на сохранённых страницах (Playwright). |
| `scripts/` | Резервное копирование PostgreSQL и проверка синтаксиса JS. |
| `deploy/` | systemd-таймеры резервного копирования на VPS. |
| `docs/` | Инструкции и [история изменений](docs/CHANGELOG.md). |

## Локальный запуск

Нужны Node.js 22 и PostgreSQL 16.

1. Создайте `server/.env` (в репозиторий не добавляется) и укажите как минимум `DATABASE_URL`. При первом запуске на пустой базе также нужен `CREATOR_INITIAL_PASSWORD` (не короче 10 символов).
2. `cd server && npm install`
3. `npm start` (сервер слушает `PORT`, по умолчанию 8787).

Подробнее: [PostgreSQL](docs/POSTGRES_MIGRATION.md), [почта](docs/EMAIL_SETUP.md), [оплата Т-Банк](docs/TBANK_ACQUIRING_SETUP.md), [резервные копии](docs/CRM_BACKUP_RUNBOOK.md), [договоры из сделки](docs/CRM_DOCUMENTS.md), [безопасность и настройка VPS](docs/SECURITY.md).

## Проверки

- `node scripts/check-js-syntax.js` проверяет синтаксис всех JS-файлов и inline-скриптов в HTML.
- `npm install` в корне ставит инструменты разработки. `npm run format` форматирует весь JS, CSS и HTML по `.prettierrc.json`, `npm run format:check` проверяет форматирование (это же делает CI).
- `node scripts/check-format-equivalence.js origin/main` доказывает, что изменённые JS- и CSS-файлы компилируются в тот же код, что и в `main`. Запускайте её для PR, где должно меняться только форматирование.
- `cd server && DATABASE_URL=… npm test` запускает все серверные тесты на **пустой** тестовой базе, последним идёт smoke-тест: настоящий сервер поднимается, а страницы и основные API отвечают.
- `cd extension-tests && npm install && npm test` запускает тесты парсеров расширения.
- `node scripts/find-unused-css.js` ищет CSS, который не может сработать: селекторы с классами и id, которых нет ни в одном HTML/JS, и правила, повторённые слово в слово ниже в том же файле. Только отчёт, файлы не меняет.
- `DATABASE_URL=… node scripts/screenshots.js --before-ref origin/main --out shots` снимает все страницы и вкладки кабинета для гостя, Создателя, администратора и менеджера, на компьютере и телефоне, для `origin/main` и для текущих файлов, и сравнивает снимки попиксельно. Итог в `shots/report.html`. Обе версии работают на копиях одной базы с тестовыми данными и с остановленными часами, поэтому любое расхождение идёт от кода. Без `--before-ref` скрипт просто снимает текущую версию. Нужен Playwright с Chromium: `npm install --no-save playwright && npx playwright install chromium`.

## Деплой

Изменения попадают в `main` только через pull request. В PR GitHub Actions прогоняет проверку синтаксиса и все серверные тесты на PostgreSQL. После мержа в `main` релиз автоматически выкладывается на VPS: скрипт `/opt/tourboard/deploy.sh` копирует папки `server/` и `extension/`, не трогая `.env`, `data.json` и `node_modules`, и перезапускает сервис.
