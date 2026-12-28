#!/usr/bin/env bash
# Abre um backup e, se pedido, restaura o banco.
#
#   restore.sh chronos-backup.tar.gpg pasta-de-saida
#   restore.sh chronos-backup.tar.gpg pasta-de-saida --database-url "postgresql://..."
#
# --source extra (segundo banco) ou --source site (banco em que o site gravava,
# se era outro) restaura esse banco do pacote em vez do de produção.
# Por segurança só restaura num banco VAZIO. --overwrite permite substituir um
# banco com dados: tudo o que está nele é apagado.
set -euo pipefail
umask 077

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/common.sh"

usage() { sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2; }
[ $# -ge 2 ] || usage
FILE="$1"; OUT="$2"; shift 2
TARGET=""; OVERWRITE=false; SOURCE=production
while [ $# -gt 0 ]; do
  case "$1" in
    --database-url) TARGET="${2:?informe a conexão}"; shift 2 ;;
    --source) SOURCE="${2:?informe production, extra ou site}"; shift 2 ;;
    --overwrite) OVERWRITE=true; shift ;;
    *) usage ;;
  esac
done

if [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  read -r -s -p "Senha do backup: " BACKUP_PASSPHRASE
  echo
fi

mkdir -p "$OUT"
gpg_with_passphrase --decrypt "$FILE" | tar -C "$OUT" -xf -
echo "Backup aberto em $OUT"
[ -n "$TARGET" ] || exit 0

case "$SOURCE" in
  production) MANIFEST="$OUT/manifest.json" ;;
  extra | site) MANIFEST="$OUT/$SOURCE-manifest.json" ;;
  *) usage ;;
esac
if [ ! -f "$OUT/$SOURCE.dump" ]; then
  echo "Este backup não tem o banco '$SOURCE'." >&2
  exit 1
fi

TARGET="$(node --input-type=module -e \
  'const { toLibpqUrl } = await import(process.argv[1]); console.log(toLibpqUrl(process.argv[2]))' \
  "$HERE/lib.mjs" "$TARGET")"
if [ "$(count_tables "$TARGET")" != "{}" ] && [ "$OVERWRITE" != true ]; then
  echo "O banco de destino já tem tabelas. Nada foi alterado." >&2
  echo "Use um banco vazio, ou --overwrite para apagar o que está nele." >&2
  exit 1
fi
ensure_supabase_roles "$TARGET"
restore_dump "$TARGET" "$OUT/$SOURCE.dump"
count_tables "$TARGET" > "$OUT/restored.json"
EXPECTED="$OUT/expected.json"
node -e 'const fs=require("fs");const[a,b]=process.argv.slice(1);fs.writeFileSync(b,JSON.stringify(JSON.parse(fs.readFileSync(a)).counts))' \
  "$MANIFEST" "$EXPECTED"
node "$HERE/check.mjs" restore "$EXPECTED" "$EXPECTED" "$OUT/restored.json"
echo "Banco restaurado e conferido com as contagens do backup."
