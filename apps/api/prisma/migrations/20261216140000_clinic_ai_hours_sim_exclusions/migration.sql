-- AI hours removed from one SIM (D-041). Additive: one new table. The window itself stays in
-- clinic_ai_hours and keeps reaching the phone's other SIMs. Row-level security for it is in
-- prisma/sql/011_clinic_ai_hours_sim_exclusions_rls.sql.

-- CreateTable
CREATE TABLE "clinic_ai_hours_sim_exclusions" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "clinic_ai_hours_id" UUID NOT NULL,
    "device_sim_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clinic_ai_hours_sim_exclusions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clinic_ai_hours_sim_exclusions_organisation_id_device_sim_i_idx" ON "clinic_ai_hours_sim_exclusions"("organisation_id", "device_sim_id");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_ai_hours_sim_exclusions_clinic_ai_hours_id_device_si_key" ON "clinic_ai_hours_sim_exclusions"("clinic_ai_hours_id", "device_sim_id");

-- AddForeignKey
ALTER TABLE "clinic_ai_hours_sim_exclusions" ADD CONSTRAINT "clinic_ai_hours_sim_exclusions_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_ai_hours_sim_exclusions" ADD CONSTRAINT "clinic_ai_hours_sim_exclusions_clinic_ai_hours_id_fkey" FOREIGN KEY ("clinic_ai_hours_id") REFERENCES "clinic_ai_hours"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_ai_hours_sim_exclusions" ADD CONSTRAINT "clinic_ai_hours_sim_exclusions_device_sim_id_fkey" FOREIGN KEY ("device_sim_id") REFERENCES "device_sims"("id") ON DELETE CASCADE ON UPDATE CASCADE;
