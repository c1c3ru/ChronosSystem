-- Corrige drift de schema: colunas/tabela que existem em prisma/schema.prisma
-- e no SQL da migration `init`, mas nunca foram de fato criadas em produção
-- (indício de que o arquivo da migration `init` foi editado depois de já
-- aplicada, em vez de uma migration nova ter sido criada).
--
-- Idempotente de propósito: em bancos que já têm essas estruturas (o Supabase
-- de produção e qualquer banco criado do zero a partir da `init`), a versão
-- sem IF NOT EXISTS falhava com 42701 e bloqueava o deploy.

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Justification" ADD COLUMN IF NOT EXISTS "category" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "push_subscriptions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "push_subscriptions_userId_idx" ON "push_subscriptions"("userId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'push_subscriptions_userId_fkey'
          AND conrelid = '"push_subscriptions"'::regclass
    ) THEN
        ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
