-- AlterTable
ALTER TABLE "Route" ADD COLUMN     "estimatePerPerson" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "searchText" VARCHAR(400) NOT NULL DEFAULT '';

-- CreateIndex
CREATE INDEX "Route_estimatePerPerson_idx" ON "Route"("estimatePerPerson");
