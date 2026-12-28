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
# O Prisma Postgres não deixa criar papéis: lá, restore_dump deixa as políticas de fora.
ensure_supabase_roles() {
  PGOPTIONS='-c client_min_messages=warning' psql "$1" -X -q -v ON_ERROR_STOP=1 <<'SQL'
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select from pg_roles where rolname = r) then
      begin
        execute format('create role %I nologin', r);
      exception when others then
        raise notice 'papel % não criado', r;
      end;
    end if;
  end loop;
end $$;
SQL
}

# Troca todo o schema public pelo do dump, numa transação só: se algo falhar, o
# banco de destino continua como estava. O SQL é gerado por inteiro antes de
# tocar no destino; num pipe, um dump corrompido apagaria o banco e não traria nada.
restore_dump() {
  local sql toc roles
  roles="$(psql "$1" -X -q -A -t -v ON_ERROR_STOP=1 \
    -c "select count(*) from pg_roles where rolname in ('anon', 'authenticated', 'service_role')")" || return 1
  sql="$(mktemp)"
  toc="$(mktemp)"
  # Sem os papéis do Supabase, a RLS sai junto com as políticas: ligada sem
  # nenhuma política, ela esconderia as linhas de quem não é dono da tabela.
  if ! pg_restore --list "$2" > "$toc" ||
    { [ "$roles" != 3 ] && ! sed -E -i '/^[0-9]+; [0-9]+ [0-9]+ (POLICY|ROW SECURITY) /d' "$toc"; } ||
    ! pg_restore --use-list="$toc" --file="$sql" --no-owner --no-privileges "$2"; then
    rm -f "$sql" "$toc"
    return 1
  fi
  rm -f "$toc"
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
