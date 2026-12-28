# Banco de produção

O banco de produção é o **Supabase** (projeto `chronos`). As variáveis
`DATABASE_URL` e `DIRECT_URL` de Production na Vercel devem apontar para ele.

## O que aconteceu em 22/12/2026

O workflow "Rotação de Credencial do Banco (Prisma)" (PR #96) deveria apenas
trocar a senha do banco. Mas ele criava a credencial em um banco Prisma
Postgres antigo, que não era o de produção, e gravava essa conexão na Vercel.
A troca entrou no ar às 14:49 (Fortaleza) e o sistema passou a usar um banco
com 14 usuários. O histórico continuou intacto no Supabase, mas parou de
receber dados.

O erro não foi percebido porque a validação conferia só se `/api/health`
respondia 200. A resposta mostrava 14 usuários, e ninguém comparou esse número
com o do banco anterior.

O workflow foi removido: ele só sabe criar credenciais no Prisma, então toda
execução tiraria a produção do Supabase outra vez.

## Antes de mudar `DATABASE_URL` ou `DIRECT_URL`

1. Confira o host do banco atual no log de build da Vercel, na linha
   `Datasource "db": PostgreSQL database ... at "<host>"`. Para trocar só a
   senha, o host novo tem de ser igual.
2. Anote o total de usuários e de registros de ponto antes da troca.
3. Tenha uma cópia restaurável do banco.
4. Depois do deploy, compare o host e os totais. HTTP 200 em `/api/health` não
   prova que o banco é o certo.

Para trocar a senha do Supabase, use Project Settings > Database no painel e
atualize as duas variáveis na Vercel em seguida.
