# Backup e recuperação

Workflow: `.github/workflows/backup.yml`. Roda todo dia às 02:17 (Fortaleza) e
também manualmente em **Actions → 💾 Backup do Banco e do App → Run workflow**.

O horário é aproximado: o GitHub pode atrasar execuções agendadas. Ele também
desativa agendamentos de repositórios públicos após 60 dias sem atividade e
avisa por e-mail; se acontecer, reative na mesma tela.

## O que cada cópia contém

| Item                                    | Conteúdo                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| `production.dump`                       | Banco que o site usa naquele momento (o endereço é lido da Vercel a cada vez).       |
| `extra.dump`                            | Segundo banco, se `BACKUP_EXTRA_DATABASE_URL` estiver configurado.                   |
| `site.dump`                             | Banco em que o site grava (`DATABASE_URL`), só quando não é o mesmo do `DIRECT_URL`. |
| `app.tar.gz`                            | Código da versão atual da `main`.                                                    |
| `env-production.json`                   | Variáveis de produção da Vercel e a lista das que ela não deixa ler.                 |
| `manifest.json` (fora do pacote também) | Número de linhas de cada tabela, provedor do banco e commit.                         |

O pacote é criptografado (AES-256) e guardado como release em
[`c1c3ru/chronos-backups`](https://github.com/c1c3ru/chronos-backups/releases),
que precisa continuar **privado**: o banco tem dados pessoais de alunos. São
mantidas as 30 cópias mais recentes e a primeira de cada um dos últimos 12 meses.

### Não estão na cópia

A Vercel não devolve o valor das variáveis marcadas como _sensitive_ (hoje
`QR_SECRET`, `QR_SECRET_PREVIOUS`, `NEXTAUTH_SECRET`, `CRON_SECRET` e
`KIOSK_PROVISION_SECRET`). Guarde-as num gerenciador de senhas. As duas de
`QR_SECRET` são as mais importantes: sem elas, os registros de ponto antigos não
podem mais ser conferidos.

## Verificações

- **A cópia funciona:** toda execução restaura o banco num PostgreSQL
  descartável e compara a contagem de cada tabela com o original.
- **Os dados não sumiram:** a execução falha e abre uma Issue se o banco de
  produção mudar de provedor, se `DATABASE_URL` e `DIRECT_URL` apontarem para
  bancos diferentes (os dois são copiados), ou se uma tabela importante perder mais de 10% das
  linhas em relação à cópia anterior. A cópia é guardada mesmo assim, e nenhuma
  antiga é apagada nesse dia.

## Setup (uma vez)

1. **Senha do backup.** Crie uma senha longa (mínimo de 20 caracteres) e guarde
   num gerenciador de senhas. **Sem ela, nenhuma cópia abre.**
2. **Token do repositório de backup.** Em
   [Fine-grained tokens](https://github.com/settings/personal-access-tokens/new),
   selecione só o repositório `chronos-backups` e a permissão **Contents: Read
   and write**. Anote a validade: quando vencer, o backup para e abre uma Issue.
3. Cadastre em
   [Settings → Secrets → Actions](https://github.com/c1c3ru/ChronosSystem/settings/secrets/actions):

| Segredo                     | Valor                                              |
| --------------------------- | -------------------------------------------------- |
| `BACKUP_PASSPHRASE`         | A senha do passo 1.                                |
| `BACKUP_REPO_TOKEN`         | O token do passo 2.                                |
| `BACKUP_EXTRA_DATABASE_URL` | Opcional. Conexão de um segundo banco a preservar. |
| `VERCEL_TOKEN`              | Já existe.                                         |

No Supabase, use a conexão **Session pooler** (porta 5432). A "Direct
connection" só funciona por IPv6, que os servidores do GitHub não têm.

4. Rode o workflow manualmente e confira a release criada.

## Espelho no Prisma

Com o Supabase como banco principal, o banco do Prisma Postgres fica de reserva:
depois de cada backup verificado, ele é substituído pela cópia do dia.

- **Não é em tempo real.** Se o Supabase cair, o espelho tem os dados da última
  execução; os pontos feitos depois dela não estão lá.
- **Não substitui as cópias com data.** Um registro apagado por engano some do
  espelho no dia seguinte; nas cópias, continua por 30 dias.
- Se o backup acusar perda de dados, o espelho não é atualizado.
- Usa os segredos `PRISMA_SERVICE_TOKEN` e `PRISMA_DATABASE_ID`, que já existem.
- As políticas RLS do Supabase não vão para o espelho, porque o Prisma não deixa
  criar os papéis que elas citam. O site não depende delas.
- O espelho é recusado se estiver no mesmo provedor da produção.

**Para ligar:** só depois que os pontos feitos no Prisma desde 22/12/2026
estiverem no Supabase e o site já usar o Supabase. Em
[Settings → Variables → Actions](https://github.com/c1c3ru/ChronosSystem/settings/variables/actions),
crie `BACKUP_MIRROR_ENABLED` com valor `true`. Sempre que o Prisma tiver dados
gravados por fora do espelho (como na primeira vez), eles são guardados numa
release `espelho-antes-...`, que nunca é apagada sozinha, antes da troca.

**Para usar em emergência:** desligue a variável, crie uma conexão no
[Prisma Console](https://console.prisma.io), coloque-a em `DATABASE_URL` e
`DIRECT_URL` na Vercel e faça um redeploy. Os pontos passam a ser gravados lá;
antes de voltar ao Supabase, eles precisam ser copiados de volta.

## Antes de uma mudança arriscada

Rode o workflow manualmente antes de migration, rotação de credencial ou troca
de banco, e espere terminar.

## Recuperar o banco

Precisa de `gpg`, Node 18+ e cliente do PostgreSQL 17 (`pg_restore`, `psql`).

1. Baixe `chronos-backup.tar.gpg` da release desejada.
2. Crie um banco **novo e vazio** no Supabase. Não restaure por cima do atual:
   ele pode ter dados que ainda interessam.
3. Restaure (a senha é pedida no terminal):

   ```bash
   scripts/backup/restore.sh chronos-backup.tar.gpg ./aberto \
     --database-url "postgresql://..."
   ```

   O script recusa um banco que já tenha tabelas e, ao final, confere as
   contagens. Use `--source extra` ou `--source site` para restaurar outro
   banco do pacote.

4. Na Vercel, aponte `DATABASE_URL` e `DIRECT_URL` para o banco novo e faça um
   redeploy.
5. Confira `https://chronos-system.vercel.app/api/health` e o último ponto
   registrado no painel do admin.

Sem `--database-url`, o script só abre o pacote, para consultar uma cópia.

## Recuperar o app

- **Uma atualização quebrou o site:** na Vercel, Deployments → versão anterior →
  **Instant Rollback**. Isso não desfaz mudanças no banco.
- **O projeto da Vercel ou o repositório se perdeu:** abra o pacote, publique o
  conteúdo de `app.tar.gz` num projeto novo e recadastre as variáveis de
  `env-production.json`, mais as que estão no gerenciador de senhas.
