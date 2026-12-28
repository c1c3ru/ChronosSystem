#!/usr/bin/env bash
# Gera um backup verificado e criptografado do banco e do app.
#
# Entrada (em <pasta>): database-url e, se houver, extra-database-url (segundo
#                       banco a preservar), site-database-url (banco em que o
#                       site grava, se for outro) e env-production.json
# Saída   (em <pasta>): chronos-backup.tar.gpg e manifest.json (só contagens)
#                       e, com outros bancos, extra-manifest.json e site-manifest.json
#
# Variáveis: BACKUP_PASSPHRASE   senha do arquivo (mínimo de 20 caracteres)
#            VERIFY_DATABASE_URL PostgreSQL descartável, para o teste de restauração
set -euo pipefail
umask 077

WORK="${1:?informe a pasta de trabalho}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/common.sh"

: "${VERIFY_DATABASE_URL:?defina VERIFY_DATABASE_URL}"
if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then
  echo "::error::BACKUP_PASSPHRASE precisa ter pelo menos 20 caracteres."
  exit 1
fi

PACKAGE="$WORK/package"
mkdir -p "$PACKAGE"

# Copia um banco, restaura a cópia num banco descartável novo e confere tudo.
backup_database() {
  local name="$1" url verify="verify_$1"
  url="$(cat "$2")"
  echo "Banco $name: copiando"
  count_tables "$url" > "$WORK/$name.before.json"
  pg_dump "$url" --format=custom --schema=public --no-owner --no-privileges \
    --file="$PACKAGE/$name.dump"
  count_tables "$url" > "$WORK/$name.after.json"

  echo "Banco $name: restaurando em teste e conferindo as contagens"
  PGOPTIONS="-c client_min_messages=warning" psql "$VERIFY_DATABASE_URL" -X -q -v ON_ERROR_STOP=1 \
    -c "drop database if exists $verify" -c "create database $verify"
  verify="$(node -e 'const u=new URL(process.argv[1]);u.pathname=process.argv[2];console.log(u.href)' \
    "$VERIFY_DATABASE_URL" "$verify")"
  ensure_supabase_roles "$verify"
  restore_dump "$verify" "$PACKAGE/$name.dump"
  count_tables "$verify" > "$WORK/$name.restored.json"
  if ! node "$HERE/check.mjs" restore \
    "$WORK/$name.before.json" "$WORK/$name.after.json" "$WORK/$name.restored.json" > "$WORK/mismatch"; then
    echo "::error::Banco $name: a restauração de teste não bateu com o original. Tabelas: $(cut -d: -f1 "$WORK/mismatch" | paste -sd, -)"
    exit 1
  fi
}

backup_database production "$WORK/database-url"
node "$HERE/check.mjs" manifest "$WORK/database-url" "$WORK/production.restored.json" "$WORK/manifest.json"
for NAME in extra site; do
  [ -f "$WORK/$NAME-database-url" ] || continue
  backup_database "$NAME" "$WORK/$NAME-database-url"
  node "$HERE/check.mjs" manifest "$WORK/$NAME-database-url" "$WORK/$NAME.restored.json" "$WORK/$NAME-manifest.json"
done

echo "Juntando o código e a configuração do app"
git -C "$HERE/../.." archive --format=tar.gz --output="$PACKAGE/app.tar.gz" HEAD
cp "$WORK"/*manifest.json "$PACKAGE/"
if [ -f "$WORK/env-production.json" ]; then cp "$WORK/env-production.json" "$PACKAGE/"; fi

echo "Criptografando"
tar -C "$PACKAGE" -cf - . | gpg_with_passphrase --symmetric --cipher-algo AES256 \
  --s2k-digest-algo SHA512 --s2k-count 65011712 --output "$WORK/chronos-backup.tar.gpg"
# Prova que a senha abre o arquivo antes de confiar nele.
gpg_with_passphrase --decrypt "$WORK/chronos-backup.tar.gpg" | tar -tf - > /dev/null
rm -rf "$PACKAGE" "$WORK"/*database-url "$WORK/env-production.json"
echo "Backup verificado."
