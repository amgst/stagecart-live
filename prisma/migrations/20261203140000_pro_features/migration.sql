-- AlterTable
ALTER TABLE "Show" ADD COLUMN     "buttonText" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "coverUrl" TEXT,
ADD COLUMN     "position" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "publishAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ShowProduct" ADD COLUMN     "showAt" INTEGER;

-- CreateTable
CREATE TABLE "Playlist" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Playlist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlaylistShow" (
    "playlistId" TEXT NOT NULL,
    "showId" TEXT NOT NULL,

    CONSTRAINT "PlaylistShow_pkey" PRIMARY KEY ("playlistId","showId")
);

-- CreateTable
CREATE TABLE "HiddenFile" (
    "shop" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,

    CONSTRAINT "HiddenFile_pkey" PRIMARY KEY ("shop","fileId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Playlist_shop_handle_key" ON "Playlist"("shop", "handle");

-- CreateIndex
CREATE INDEX "PlaylistShow_showId_idx" ON "PlaylistShow"("showId");

-- AddForeignKey
ALTER TABLE "PlaylistShow" ADD CONSTRAINT "PlaylistShow_playlistId_fkey" FOREIGN KEY ("playlistId") REFERENCES "Playlist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlaylistShow" ADD CONSTRAINT "PlaylistShow_showId_fkey" FOREIGN KEY ("showId") REFERENCES "Show"("id") ON DELETE CASCADE ON UPDATE CASCADE;

