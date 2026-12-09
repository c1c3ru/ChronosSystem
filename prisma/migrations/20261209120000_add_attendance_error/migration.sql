-- Falhas ao registrar ponto, exibidas no painel "Erros de Ponto" do admin.
CREATE TABLE IF NOT EXISTS "AttendanceError" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "code" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "httpStatus" INTEGER,
    "machineId" TEXT,
    "userAgent" TEXT,
    "details" TEXT,

    CONSTRAINT "AttendanceError_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AttendanceError_createdAt_idx" ON "AttendanceError"("createdAt" DESC);
CREATE INDEX IF NOT EXISTS "AttendanceError_category_createdAt_idx" ON "AttendanceError"("category", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "AttendanceError_userId_code_createdAt_idx" ON "AttendanceError"("userId", "code", "createdAt" DESC);

DO $$ BEGIN
  ALTER TABLE "AttendanceError" ADD CONSTRAINT "AttendanceError_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
