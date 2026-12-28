#!/usr/bin/env bash
# Deixa o banco espelho igual ao último backup verificado da produção.
#
#   mirror.sh preserve <pasta>   se o espelho ainda tem dados próprios, gera
#                                <pasta>/mirror-before.dump.gpg com eles
#   mirror.sh apply    <pasta>   substitui o espelho pelo backup de <pasta>
#
# Variáveis: MIRROR_DATABASE_URL, BACKUP_PASSPHRASE
set -euo pipefail
umask 077

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/common.sh"
WORK="${2:?informe a pasta de trabalho}"

# O espelho nunca pode ser o próprio banco de produção. Os provedores precisam
# ser diferentes, que também é o que faz o espelho servir se um deles cair.
node "$HERE/check.mjs" distinct "$WORK/manifest.json" "$MIRROR_DATABASE_URL"

fingerprint() {
  echo "chronos-mirror $(count_tables "$MIRROR_DATABASE_URL" | sha256sum | cut -c1-16)"
}

# Verdadeiro se ninguém gravou no espelho desde a última atualização. Se ele foi
# usado como produção numa emergência, as contagens mudam e os dados são
# copiados de novo antes de qualquer troca.
is_untouched() {
  local mark
  [ "$(count_tables "$MIRROR_DATABASE_URL")" = "{}" ] && return 0
  mark="$(psql "$MIRROR_DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 \
    -c "select obj_description(to_regnamespace('public'), 'pg_namespace')")"
  [ "$mark" = "$(fingerprint)" ]
}

case "$1" in
  preserve)
    if is_untouched; then exit 0; fi
    pg_dump "$MIRROR_DATABASE_URL" --format=custom --schema=public --no-owner --no-privileges \
      --file="$WORK/mirror-before.dump"
    gpg_with_passphrase --symmetric --cipher-algo AES256 \
      --output "$WORK/mirror-before.dump.gpg" "$WORK/mirror-before.dump"
    rm "$WORK/mirror-before.dump"
    echo "O espelho tinha dados próprios; eles foram copiados antes da troca."
    ;;
  apply)
    if [ ! -s "$WORK/mirror-before.dump.gpg" ] && ! is_untouched; then
      echo "::error::O espelho tem dados que não foram copiados. Nada foi alterado."
      exit 1
    fi
    "$HERE/restore.sh" "$WORK/chronos-backup.tar.gpg" "$WORK/mirror" \
      --database-url "$MIRROR_DATABASE_URL" --overwrite
    psql "$MIRROR_DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -c "comment on schema public is '$(fingerprint)'"
    rm -rf "$WORK/mirror"
    ;;
  *) echo "Use preserve ou apply." >&2; exit 2 ;;
esac
