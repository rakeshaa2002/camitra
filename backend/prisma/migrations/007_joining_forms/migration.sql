-- CreateTable
CREATE TABLE "joining_forms" (
    "tenant_id" UUID NOT NULL,
    "candidate_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "sent_by" UUID NOT NULL,

    CONSTRAINT "joining_forms_pkey" PRIMARY KEY ("tenant_id","candidate_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "joining_forms_token_hash_key" ON "joining_forms"("token_hash");

-- AddForeignKey
ALTER TABLE "joining_forms" ADD CONSTRAINT "joining_forms_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "joining_forms" ADD CONSTRAINT "joining_forms_sent_by_fkey" FOREIGN KEY ("sent_by") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

