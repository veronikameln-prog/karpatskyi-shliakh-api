-- CreateTable
CREATE TABLE "Plan" (
    "id" VARCHAR(8) NOT NULL,
    "input" JSONB NOT NULL,
    "total" INTEGER NOT NULL,
    "perPerson" INTEGER NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Plan_pkey" PRIMARY KEY ("id")
);
