-- AlterTable
ALTER TABLE "notices" ADD COLUMN     "body_hi" TEXT,
ADD COLUMN     "on_website" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "title_hi" TEXT;

-- AlterTable
ALTER TABLE "website_sites" ADD COLUMN     "academics" TEXT,
ADD COLUMN     "gallery_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "results_highlights" TEXT;

