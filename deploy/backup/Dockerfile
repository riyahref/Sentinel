# Tools for backups and restores, so nothing has to be installed on the server.
FROM alpine:3.25

RUN apk add --no-cache postgresql16-client age rclone

COPY deploy/backup/backup-database deploy/backup/restore-database /usr/local/bin/
COPY deploy/backup/counts.sql /usr/local/share/sentinel/
RUN chmod 755 /usr/local/bin/backup-database /usr/local/bin/restore-database

# rclone gets its settings from the environment.
ENV HOME=/tmp RCLONE_CONFIG=/tmp/rclone.conf

USER nobody

CMD ["backup-database"]
