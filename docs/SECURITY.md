# Безопасность TourBoard

## Что делает сервер

- **Вход:** после 10 неудачных попыток по одному логину или 30 с одного IP за 15 минут вход закрывается на остаток окна (ответ 429, `LOGIN_RATE_LIMITED`). Удачный вход сбрасывает счётчик логина. Время ответа не зависит от того, существует ли логин.
- **Код входа Создателя:** после верного пароля Создателю на почту (его логин) приходит 6-значный код, действует 10 минут, 5 попыток; сессия выдаётся только после кода. Неверный код считается неудачной попыткой входа. В письме указан IP входа. Если почта не работает и войти нельзя, временно выключите проверку: `CREATOR_LOGIN_CODE=off` в `server/.env` и `systemctl restart tourboard`, затем верните.
- **Письма с подборками:** не больше 30 в сутки на организацию на пробном периоде и 300 на платном; не больше 40 встроенных картинок в письме. Сверх лимита — ответ 429 `EMAIL_DAILY_LIMIT`.
- **Расширение Chrome:** доступ к API с cookie пользователя (CORS и проверка Origin) есть только у расширения из Chrome Web Store `pnhhakielfikginbamegicaednabcbmi`. Для распакованной сборки при разработке добавьте её ID в `server/.env`: `TOURBOARD_EXTENSION_IDS=<id1>,<id2>`.
- **Публичные формы:** заявка «Забронировать» — 10 в час с IP и 30 в час на подборку; регистрация пробного периода — 5 в час с IP; события статистики (просмотры, клики, открытие письма) — не больше 30 за 10 минут с IP по одной ссылке, остальные молча не учитываются.
- **Заголовки:** `Strict-Transport-Security`, `Content-Security-Policy: frame-ancestors 'self'; object-src 'none'; base-uri 'self'`, `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- **Адрес клиента:** заголовок `X-Forwarded-For` учитывается, только если запрос пришёл с этой же машины (от nginx), и берётся последний адрес цепочки, который дописал nginx.

Лимиты хранятся в памяти процесса и сбрасываются при перезапуске.

## Что настроить на VPS

1. Node слушает только локальный адрес — в `server/.env`:
   ```
   HOST=127.0.0.1
   ```
   Иначе порт 8787 доступен из интернета в обход nginx. Дополнительно закройте его файрволом: `ufw deny 8787`.
2. В блоке `location` nginx, который проксирует на Node:
   ```nginx
   proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
   proxy_set_header X-Real-IP $remote_addr;
   ```
3. В блоке `http` nginx скрыть версию и добавить общий лимит на вход:
   ```nginx
   server_tokens off;
   limit_req_zone $binary_remote_addr zone=tb_auth:10m rate=10r/m;
   ```
   и в `server`:
   ```nginx
   location /api/auth/ {
       limit_req zone=tb_auth burst=10 nodelay;
       proxy_pass http://127.0.0.1:8787;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
   }
   ```
4. Права на файлы с секретами и копией базы:
   ```
   chmod 600 /opt/tourboard/server/.env /opt/tourboard/server/data.json
   ```
5. После обновления `server/package.json` выполните `npm install` в папке сервера (nodemailer обновлён до 10.x).

После изменений: `nginx -t && systemctl reload nginx`, перезапуск сервиса TourBoard.
