# TourBoard: резервное копирование PostgreSQL

Это единственная поддерживаемая схема бэкапов. Она повторяет рабочую схему VPS (локальный дамп и копия на Google Диск через `gdrive-crypt:`) и добавляет хранение на Диске 30 дней, ежедневную проверку свежести и ежемесячную проверку восстановления.

## Как устроено

| Что | Файл | Когда |
|---|---|---|
| Бэкап: `pg_dump` (custom), проверка архива, SHA-256, загрузка в `gdrive-crypt:TourBoard_PostgreSQL`, сверка размера, удаление локальных копий старше 14 дней и копий на Диске старше 30 дней | `scripts/backup-postgres.sh`, `tourboard-backup.service/.timer` | ежедневно 03:20 UTC (06:20 МСК) + до 10 мин |
| Проверка свежести: ошибка, если новой копии на Диске больше 26 часов | `scripts/check-backups.sh`, `tourboard-backup-check.service/.timer` | ежедневно 06:00 UTC |
| Проверка восстановления: скачать новейшую копию с Диска, сверить SHA-256, восстановить в новую базу `tourboard_restore_verify_*`, проверить таблицы, удалить проверочную базу | `scripts/restore-postgres.sh --latest --drop`, `tourboard-restore-check.service/.timer` | 1-го числа, 04:30 UTC |

- Локальные копии лежат в `/opt/tourboard/backups/postgresql` (root, 0700). Удаление старых копий запускается только после проверенной загрузки, поэтому при сбое загрузки старые копии не пропадут.
- Шифрование выполняет rclone crypt. Пароль и salt хранятся в `/etc/tourboard/rclone/rclone.conf`.
- Восстановление никогда не трогает рабочую базу: скрипт создаёт новую базу и отказывается работать, если `DATABASE_URL` указывает не на локальный PostgreSQL.
- Результаты смотрите в `journalctl -u <сервис>`.

## Обязательно: копия ключей шифрования вне VPS

Без пароля и salt из секции `gdrive-crypt` в `rclone.conf` копии на Google Диске невозможно расшифровать. Если VPS пропадёт, вместе с ним пропадут и бэкапы. Сохраните файл `rclone.conf` (или хотя бы секцию `gdrive-crypt`) в менеджере паролей или на другом защищённом носителе. Не кладите его в Git.

## Переход на VPS (один раз)

Выполнять от root. Ни одна команда не перезапускает приложение и не трогает рабочую базу.

1. Скачать скрипты и unit-файлы:

```bash
BASE=https://raw.githubusercontent.com/korzhenevskijdi15/TourBoard/feature/crm-foundation
install -d -o root -g root -m 0700 /opt/tourboard/scripts
for f in postgres-env.sh backup-postgres.sh check-backups.sh restore-postgres.sh; do
  curl -fsSL "$BASE/scripts/$f" -o "/opt/tourboard/scripts/$f"
done
chmod 0700 /opt/tourboard/scripts/*.sh
for u in tourboard-backup.service tourboard-backup.timer tourboard-backup-check.service tourboard-backup-check.timer tourboard-restore-check.service tourboard-restore-check.timer; do
  curl -fsSL "$BASE/deploy/systemd/$u" -o "/etc/systemd/system/$u"
done
chmod 0644 /etc/systemd/system/tourboard-backup*.{service,timer} /etc/systemd/system/tourboard-restore-check.{service,timer}
systemctl daemon-reload
```

2. Запустить новый бэкап вручную и посмотреть результат. В конце журнала должны быть строки `Remote copy verified` и `Backup completed`:

```bash
systemctl start tourboard-backup.service
journalctl -u tourboard-backup.service -n 30 --no-pager
```

3. Проверить свежесть и восстановление. Ожидаемый результат: `OK: ...` и `PASS: ...`:

```bash
systemctl start tourboard-backup-check.service; journalctl -u tourboard-backup-check.service -n 5 --no-pager
systemctl start tourboard-restore-check.service; journalctl -u tourboard-restore-check.service -n 30 --no-pager
```

4. Переключить таймеры: выключить старый, включить новые.

```bash
systemctl disable --now tourboard-postgres-backup.timer
systemctl enable --now tourboard-backup.timer tourboard-backup-check.timer tourboard-restore-check.timer
systemctl list-timers --all | grep -E "tourboard"
```

5. Удалить старые файлы. Копии на Диске и в `/opt/tourboard/backups/postgresql` не трогаются: у них то же имя `tourboard_*.dump`, и они удалятся сами по сроку хранения.

```bash
rm -f /etc/systemd/system/tourboard-postgres-backup.service /etc/systemd/system/tourboard-postgres-backup.timer
rm -rf /etc/systemd/system/tourboard-postgres-backup.service.d /opt/tourboard/ops
systemctl daemon-reload
```

## Google Drive client_id

Remote `gdrive` должен использовать собственный client_id из Google Cloud: с 1 апреля 2027 года общий client_id rclone будет сильно ограничен. Проверить можно командой `grep -A6 "^\[gdrive\]" /etc/tourboard/rclone/rclone.conf | grep -c "^client_id = ."`: результат `1` означает, что свой client_id прописан. Если его нет, создайте его по [инструкции rclone](https://rclone.org/drive/#making-your-own-client-id) и пропишите через `rclone config --config /etc/tourboard/rclone/rclone.conf`.

rclone сохраняет обновлённый OAuth-токен обратно в `rclone.conf`, поэтому в unit-файлах папка `/etc/tourboard/rclone` открыта на запись. Если закрыть её, бэкап всё равно пройдёт, но в журнале будут ошибки `Failed to save config`.

## Настройки

Значения по умолчанию меняются через `systemctl edit tourboard-backup.service` (секция `[Service]`, строки `Environment=`):

- `TOURBOARD_BACKUP_RETENTION_DAYS` — сколько дней хранить локальные копии, по умолчанию 14;
- `TOURBOARD_REMOTE_RETENTION_DAYS` — сколько дней хранить копии на Диске, по умолчанию 30, не меньше 30;
- `TOURBOARD_BACKUP_REMOTE` — папка на Диске, по умолчанию `gdrive-crypt:TourBoard_PostgreSQL`;
- `RCLONE_CONFIG` — путь к конфигу rclone, по умолчанию `/etc/tourboard/rclone/rclone.conf`.

Время запуска меняется через `systemctl edit tourboard-backup.timer`.

## Ручное восстановление в проверочную базу

```bash
/opt/tourboard/scripts/restore-postgres.sh /opt/tourboard/backups/postgresql/tourboard_YYYYMMDDTHHMMSSZ.dump
/opt/tourboard/scripts/restore-postgres.sh --latest          # новейшая копия с Диска, база остаётся для осмотра
```

Скрипт печатает команду удаления проверочной базы. Восстановление поверх рабочей базы этим скриптом не выполняется. Если когда-нибудь понадобится именно оно, сначала остановите приложение, сделайте свежий бэкап и действуйте по отдельному согласованному плану.

## Ежемесячно

- Посмотреть `journalctl -u tourboard-restore-check.service --since "-35 days"`: должна быть строка `PASS`.
- Записать дату, имя копии, время восстановления и результат.
