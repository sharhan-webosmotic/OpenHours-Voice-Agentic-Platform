-- CreateEnum
CREATE TYPE "call_routing" AS ENUM ('RECEPTION', 'AI_HOURS', 'ALWAYS_AI');

-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "call_routing" "call_routing" NOT NULL DEFAULT 'AI_HOURS',
ADD COLUMN     "call_routing_updated_at" TIMESTAMPTZ(6);
