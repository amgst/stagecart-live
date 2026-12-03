-- Shoppable video (v1): poster image, and new shows start as drafts of a pre-recorded video.
ALTER TABLE "Show" ADD COLUMN "posterUrl" TEXT;
ALTER TABLE "Show" ALTER COLUMN "status" SET DEFAULT 'draft';
ALTER TABLE "Show" ALTER COLUMN "provider" SET DEFAULT 'video';
