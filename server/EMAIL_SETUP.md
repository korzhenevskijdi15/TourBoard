# Подключение отправки Email в TourBoard

## 1. Установить библиотеку на сервере

После обновления файлов проекта выполните в SSH:

```bash
cd /opt/tourboard/server
npm install
```

В `package.json` добавлена зависимость Nodemailer. Она нужна серверу для отправки сообщений по SMTP.

## 2. Настроить SMTP

Создайте конфигурационный файл, если его ещё нет:

```bash
cd /opt/tourboard/server
cp .env.example .env
nano .env
```

Укажите отдельные SMTP-учётные данные для каждого ящика. Оба канала используют SMTP SpaceWeb, но авторизуются независимо:

```env
SMTP_HOST=smtp.spaceweb.ru
SMTP_PORT=465
SMTP_SECURE=true
SMTP_OFFERS_USER=offers@tourboard.online
SMTP_OFFERS_PASS=ПАРОЛЬ_ЯЩИКА_OFFERS
SMTP_OFFERS_FROM=TourBoard <offers@tourboard.online>

SMTP_INFO_USER=info@tourboard.online
SMTP_INFO_PASS=ПАРОЛЬ_ЯЩИКА_INFO
SMTP_INFO_FROM=TourBoard <info@tourboard.online>
```

Сохраните файл: Ctrl+O, Enter, Ctrl+X. Не публикуйте `.env` и не вставляйте пароль в браузер или расширение. Сервер автоматически читает этот файл при запуске.

## 3. Перезапустить сервер

Перезапустите TourBoard тем же способом, которым он сейчас запущен (systemd/PM2/ручной запуск). Если сервер работает через systemd, сначала найдите имя службы:

```bash
systemctl list-units --type=service | grep -i tour
```

Затем перезапустите найденную службу, например:

```bash
systemctl restart ИМЯ_СЛУЖБЫ
```

## 4. Отправить письмо

1. Войдите в TourBoard под аккаунтом администратора или менеджера.
2. Откройте нужную подборку.
3. Нажмите «Отправить по Email».
4. Проверьте адрес, тему и содержимое письма (в том числе HTML-код, если редактировали его).
5. Нажмите «Отправить».

Успешная отправка отобразится в статусе окна. Ошибки SMTP будут показаны в этом же окне.

## Как настроена отправка

- Подборки и запросы на бронирование: `TourBoard <offers@tourboard.online>`.\n- Системные письма: `TourBoard <info@tourboard.online>`.\n- Для обратной совместимости старые `SMTP_USER`, `SMTP_PASS` и `SMTP_FROM` используются только для канала `offers`.
- Reply-To: Email организации из настроек админ-панели.
- BCC: Email организации, если включён флажок «Отправлять скрытые копии подборок на указанную почту».
- SMTP-пароль хранится только на сервере.
- При вставке изображения из файла редактор превращает его в MIME-вложение, чтобы изображение отображалось в письме.
