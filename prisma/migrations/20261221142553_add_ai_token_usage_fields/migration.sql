-- AlterTable
ALTER TABLE "ai_usage_logs" ADD COLUMN     "completion_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "error_code" VARCHAR(64),
ADD COLUMN     "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "total_tokens" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "ai_usage_logs_workspace_id_user_id_created_at_idx" ON "ai_usage_logs"("workspace_id", "user_id", "created_at");
