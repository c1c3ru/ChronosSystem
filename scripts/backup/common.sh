# Funções compartilhadas por create.sh e restore.sh (carregar com `source`).

# Contagem exata de cada tabela do schema public, em JSON: {"User": 45, ...}
count_tables() {
  psql "$1" -X -q -A -t -v ON_ERROR_STOP=1 <<'SQL'
select coalesce(json_object_agg(
  tablename,
  (xpath('/row/n/text()', query_to_xml(
    format('select count(*) as n from public.%I', tablename), false, true, ''
  )))[1]::text::bigint
  order by tablename
), '{}')
from pg_tables where schemaname = 'public';
SQL
}

# Políticas RLS vindas do Supabase citam estes papéis; fora dele, não existem.
ensure_supabase_roles() {
  psql "$1" -X -q -v ON_ERROR_STOP=1 <<'SQL'
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end $$;
SQL
}

# Troca todo o schema public pelo do dump, numa transação só: se algo falhar, o
# banco de destino continua como estava. O SQL é gerado por inteiro antes de
# tocar no destino; num pipe, um dump corrompido apagaria o banco e não traria nada.
restore_dump() {
  local sql
  sql="$(mktemp)"
  if ! pg_restore --file="$sql" --no-owner --no-privileges "$2"; then
    rm -f "$sql"
    return 1
  fi
  local status=0
  PGOPTIONS='-c client_min_messages=warning' psql "$1" -X -q -v ON_ERROR_STOP=1 \
    --single-transaction -c 'drop schema if exists public cascade' --file="$sql" > /dev/null || status=$?
  rm -f "$sql"
  return "$status"
}

# Senha por descritor de arquivo: não aparece na lista de processos.
gpg_with_passphrase() {
  gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 "$@" \
    3<<<"$BACKUP_PASSPHRASE"
}
