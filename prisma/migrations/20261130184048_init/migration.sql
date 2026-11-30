-- CreateEnum
CREATE TYPE "Difficulty" AS ENUM ('easy', 'medium', 'hard');

-- CreateEnum
CREATE TYPE "Stay" AS ENUM ('tent', 'hut', 'hotel');

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('user', 'admin');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('pending', 'published', 'rejected');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('new', 'in_progress', 'done', 'cancelled');

-- CreateTable
CREATE TABLE "Region" (
    "id" VARCHAR(40) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "longName" VARCHAR(100),
    "tagline" VARCHAR(160) NOT NULL,
    "short" VARCHAR(160) NOT NULL,
    "peak" VARCHAR(60) NOT NULL,
    "peakShort" VARCHAR(60) NOT NULL,
    "difficultyLabel" VARCHAR(40) NOT NULL,
    "season" VARCHAR(40) NOT NULL,
    "start" VARCHAR(100) NOT NULL,
    "image" VARCHAR(200) NOT NULL,
    "monthFrom" SMALLINT NOT NULL,
    "monthTo" SMALLINT NOT NULL,
    "access" TEXT[],
    "centerLat" DOUBLE PRECISION NOT NULL,
    "centerLng" DOUBLE PRECISION NOT NULL,
    "outline" JSONB NOT NULL,
    "sortOrder" SMALLINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Region_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Route" (
    "id" VARCHAR(60) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "regionId" VARCHAR(40) NOT NULL,
    "difficulty" "Difficulty" NOT NULL,
    "days" SMALLINT NOT NULL,
    "distanceKm" DOUBLE PRECISION NOT NULL,
    "gainM" INTEGER NOT NULL,
    "peakM" INTEGER NOT NULL,
    "start" VARCHAR(100) NOT NULL,
    "popularity" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT NOT NULL,
    "highlights" TEXT[],
    "image" VARCHAR(200) NOT NULL,
    "subtitle" VARCHAR(160),
    "hero" VARCHAR(200),
    "access" TEXT[],
    "tips" TEXT[],
    "gallery" JSONB,
    "startLat" DOUBLE PRECISION NOT NULL,
    "startLng" DOUBLE PRECISION NOT NULL,
    "peakLat" DOUBLE PRECISION NOT NULL,
    "peakLng" DOUBLE PRECISION NOT NULL,
    "peakName" VARCHAR(60),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Route_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" SERIAL NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "passwordHash" VARCHAR(255) NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'user',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Review" (
    "id" SERIAL NOT NULL,
    "routeId" VARCHAR(60) NOT NULL,
    "userId" INTEGER,
    "authorName" VARCHAR(50) NOT NULL,
    "rating" SMALLINT NOT NULL,
    "text" VARCHAR(1000) NOT NULL,
    "status" "ReviewStatus" NOT NULL DEFAULT 'pending',
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SavedTrip" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "title" VARCHAR(80),
    "regionId" VARCHAR(40),
    "routeId" VARCHAR(60),
    "days" SMALLINT NOT NULL,
    "people" SMALLINT NOT NULL,
    "difficulty" "Difficulty" NOT NULL,
    "stay" "Stay" NOT NULL,
    "guide" BOOLEAN NOT NULL DEFAULT false,
    "rent" BOOLEAN NOT NULL DEFAULT false,
    "transfer" BOOLEAN NOT NULL DEFAULT false,
    "total" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedTrip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripRequest" (
    "id" SERIAL NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'new',
    "userId" INTEGER,
    "name" VARCHAR(50) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "phone" VARCHAR(13),
    "comment" VARCHAR(1000),
    "regionId" VARCHAR(40),
    "days" SMALLINT NOT NULL,
    "people" SMALLINT NOT NULL,
    "difficulty" "Difficulty" NOT NULL,
    "stay" "Stay" NOT NULL,
    "guide" BOOLEAN NOT NULL DEFAULT false,
    "rent" BOOLEAN NOT NULL DEFAULT false,
    "transfer" BOOLEAN NOT NULL DEFAULT false,
    "total" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TripRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactMessage" (
    "id" SERIAL NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'new',
    "name" VARCHAR(50) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "phone" VARCHAR(13),
    "message" VARCHAR(1000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Route_regionId_idx" ON "Route"("regionId");

-- CreateIndex
CREATE INDEX "Route_difficulty_days_idx" ON "Route"("difficulty", "days");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Review_routeId_status_idx" ON "Review"("routeId", "status");

-- CreateIndex
CREATE INDEX "SavedTrip_userId_idx" ON "SavedTrip"("userId");

-- CreateIndex
CREATE INDEX "TripRequest_status_createdAt_idx" ON "TripRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ContactMessage_status_createdAt_idx" ON "ContactMessage"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "Route" ADD CONSTRAINT "Route_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedTrip" ADD CONSTRAINT "SavedTrip_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedTrip" ADD CONSTRAINT "SavedTrip_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripRequest" ADD CONSTRAINT "TripRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
