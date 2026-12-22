# Rotação automática da credencial do banco (Prisma + Vercel)

Workflow: `.github/workflows/prisma-db-credential-rotation.yml`.

Gera uma credencial nova para o banco Prisma Postgres, atualiza
`DATABASE_URL`/`DIRECT_URL` em Production no Vercel, redeploya produção,
confere `/api/health` com a credencial nova e só então apaga a credencial
antiga. Roda sozinho, duas vezes por ano (1º de janeiro e 1º de julho, 06:00
UTC) — aproximação de "a cada 6 meses" no cron do GitHub Actions, que não tem
uma unidade de "mês" nativa.

## Status: validado em produção (22/dez/2026)

Ciclo completo rodou de ponta a ponta sem intervenção manual, incluindo o
apagamento automático da credencial antiga ao final (run
`51155155544`). `/api/health` confirmou banco conectado, com os mesmos dados
de antes (14 usuários, 3 máquinas) — nenhuma perda de dados em nenhum momento.

Dois problemas reais, pré-existentes e sem relação com a rotação em si, foram
encontrados e corrigidos durante essa validação:

1. **Drift de migrations entre o banco de produção e o `main` atual.** O
   banco tinha 3 migrations aplicadas (`add_holidays_and_monthly_balances`,
   `add_machine_coordinates`, `add_notifications`) que não existem mais na
   pasta `prisma/migrations` do repositório — sobra de um histórico de commits
   reescrito/squashado em algum momento antes de dez/2026. Seus efeitos já
   estavam absorvidos na migration `init` atual, então a correção foi só de
   bookkeeping: apagar as 3 entradas órfãs de `_prisma_migrations`, resolver
   um registro de falha que tinha ficado de uma tentativa de deploy anterior
   (`npx prisma migrate resolve --applied 20260825173351_init`) e aplicar as 4
   migrations pendentes de verdade com `npx prisma migrate deploy`. Nenhuma
   tabela ou dado foi apagado nesse processo.
2. **`/api/health` nunca tinha sido liberado como rota pública** em
   `lib/auth-policy.ts` — o middleware (`proxy.ts`) redirecionava qualquer
   chamada sem sessão pra `/auth/signin` (307), inclusive a checagem de saúde
   do próprio workflow. Corrigido adicionando `/api/health` em
   `PUBLIC_PREFIXES` (commit `67e0377`).

Com esses dois problemas fora do caminho, o workflow passou a funcionar
exatamente como projetado.

## Pendência manual: credencial original (pré-rotação)

A credencial que estava em `DATABASE_URL`/`DIRECT_URL` **antes** de qualquer
execução deste workflow nunca foi criada pela Management API do Prisma (ver
"Achado real" abaixo) — ela não foi, e não pode ser, apagada automaticamente.
Se ainda não foi feito: abra o Prisma Console, vá em Connection strings do
banco do chronos-system e revogue manualmente a credencial mais antiga (a que
não tem nome `github-actions-...`). A aplicação já não depende mais dela desde
a primeira execução bem-sucedida.

## Achado real (dez/2026): a credencial original não era rastreada pela API

Antes de configurar este workflow, `GET /v1/connections?databaseId=...` para o
banco do chronos-system voltou `"data": []` — zero conexões conhecidas pela
Management API, mesmo com o banco em uso normal. Ou seja: a credencial que
estava em `DATABASE_URL`/`DIRECT_URL` antes da primeira execução não foi
criada por esta API e essa API não conseguia apagá-la. Isso só afetou a
primeira execução — a partir da segunda (confirmado em produção), existe
sempre exatamente 1 credencial rastreada, e o apagamento automático funciona
sozinho, para sempre.

## Por que a credencial antiga só é apagada no final (quando já rastreada)

A API de rotação do Prisma (`POST /v1/connections/{id}/rotate`) existe, mas a
documentação do Prisma avisa que a revogação da senha antiga nesse endpoint é
**best-effort** — pode falhar em silêncio e a senha antiga continuar válida.
Por isso o workflow não usa esse endpoint: ele cria uma conexão nova
(`POST /v1/databases/{id}/connections`) e só apaga a antiga de forma explícita
(`DELETE /v1/connections/{id}`, que a documentação já descreve como revogação
confiável) depois de confirmar que a aplicação está respondendo com a
credencial nova.

Se o deploy ou o `/api/health` falharem, a credencial antiga **não é apagada**
— a aplicação continua no ar com ela. O workflow falha e abre uma Issue no
repositório com o link dos logs.

## Ressalva sobre o esquema da API do Prisma

Ao escrever este workflow (dez/2026), a Management API do Prisma não tinha
uma referência OpenAPI utilizável: a spec interativa em
`https://api.prisma.io/v1/swagger-editor` carregava vazia, e as páginas de
cada endpoint em `prisma.io/docs/rest-api/endpoints/...` traziam só uma frase
de descrição, sem o formato de request/response. Confirmamos por chamada real
que `GET /v1/connections` e `GET /v1/databases` embrulham a lista em
`{"data": [...], "pagination": {...}}`. A resposta de
`POST /v1/databases/{id}/connections` (criar uma credencial) foi validada por
4 execuções reais bem-sucedidas em 22/dez/2026 — o parse defensivo que tenta
`endpoints.pooled.connectionString` / `endpoints.direct.connectionString` /
`id` tanto na raiz quanto dentro de `.data` continua no workflow por segurança
(falha alto com `exit 1` em vez de gravar uma string vazia no Vercel), mas na
prática o formato bateu em todas as execuções testadas.

## Setup único (secrets do GitHub)

Em `https://github.com/c1c3ru/ChronosSystem/settings/secrets/actions`,
adicione (ou via `gh secret set <NOME> --repo c1c3ru/ChronosSystem`):

| Secret                 | Onde conseguir                                                                                                                 | Status                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `PRISMA_SERVICE_TOKEN` | Prisma Console (`console.prisma.io`) → workspace → Settings → Service Tokens → New Service Token.                              | ✅ configurado                                  |
| `PRISMA_DATABASE_ID`   | `GET https://api.prisma.io/v1/databases` com o Service Token acima — pegue o `id` do banco do chronos-system.                  | ✅ configurado (`db_cmhm1pq02082gyrfkx6krt7xx`) |
| `VERCEL_TOKEN`         | `vercel.com/account/tokens` → Create Token. Precisa de acesso de escrita ao projeto `chronos-system` (env vars e deployments). | ✅ configurado                                  |

`VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` e os IDs das variáveis `DATABASE_URL`/
`DIRECT_URL` já estão fixos no workflow (não são segredos — são só
identificadores, não dão acesso a nada sozinhos).

## O que fazer se a Issue de falha abrir

1. Veja o link dos logs na própria Issue.
2. O passo que falhou diz o motivo (resposta do Prisma sem os campos
   esperados, deploy que não ficou `READY`, ou `/api/health` que não voltou
   `200`).
3. A credencial antiga continua válida — não há urgência para a produção.
4. Corrija a causa (ex.: campo da API do Prisma mudou de nome) e rode de novo
   manualmente com `skip_delete=true` antes de deixar a próxima execução
   agendada apagar algo.

## Fora do escopo deste workflow

A chave antiga do Prisma Accelerate (API key, diferente da credencial do
banco) não é usada pelo código e não é tocada por este workflow — ela continua
sendo removida manualmente no Prisma Console, em API keys, quando sobrar
tempo.
