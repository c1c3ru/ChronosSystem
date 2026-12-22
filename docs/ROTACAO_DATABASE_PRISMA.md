# Rotação automática da credencial do banco (Prisma + Vercel)

Workflow: `.github/workflows/prisma-db-credential-rotation.yml`.

Gera uma credencial nova para o banco Prisma Postgres, atualiza
`DATABASE_URL`/`DIRECT_URL` em Production no Vercel, redeploya produção,
confere `/api/health` com a credencial nova e só então apaga a credencial
antiga. Roda sozinho, duas vezes por ano (1º de janeiro e 1º de julho, 06:00
UTC) — aproximação de "a cada 6 meses" no cron do GitHub Actions, que não tem
uma unidade de "mês" nativa.

## Por que a credencial antiga só é apagada no final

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
repositório (sem label fixa, para não depender de uma label existir) com o
link dos logs.

## Ressalva importante sobre a API do Prisma

Ao escrever este workflow (dez/2026), a Management API do Prisma não tinha
uma referência OpenAPI utilizável: a spec interativa em
`https://api.prisma.io/v1/swagger-editor` carregava vazia, e as páginas de
cada endpoint em `prisma.io/docs/rest-api/endpoints/...` traziam só uma frase
de descrição, sem o formato de request/response. Os campos usados aqui —
`name` no corpo do `POST .../connections`, e `endpoints.pooled.connectionString`
/ `endpoints.direct.connectionString` na resposta — vêm do guia "Connecting to
your database" do Prisma, não de uma referência formal.

**Por isso: rode o workflow manualmente pelo menos uma vez antes de confiar na
primeira execução agendada.** Vá em Actions → este workflow → "Run workflow" →
marque `skip_delete` como `true` na primeira vez, para confirmar que a criação
da credencial, a atualização do Vercel e o `/api/health` funcionam, sem correr
o risco de apagar a credencial em produção caso algum campo da resposta do
Prisma tenha um nome diferente do esperado (o passo de criação falha alto —
`exit 1` — se `pooled`, `direct` ou `id` vierem vazios, então um esquema errado
não grava uma string vazia no Vercel).

## Setup único (secrets do GitHub)

Em `https://github.com/c1c3ru/ChronosSystem/settings/secrets/actions`,
adicione:

| Secret                 | Onde conseguir                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `PRISMA_SERVICE_TOKEN`  | Prisma Console (`console.prisma.io`) → workspace → Settings → Service Tokens → New Service Token.                   |
| `PRISMA_DATABASE_ID`    | `GET https://api.prisma.io/v1/databases` com o Service Token acima (`Authorization: Bearer ...`) — pegue o `id` do banco do chronos-system. |
| `VERCEL_TOKEN`          | `vercel.com/account/tokens` → Create Token. Precisa de acesso de escrita ao projeto `chronos-system` (env vars e deployments). |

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
