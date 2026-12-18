ALTER TABLE "frames" ADD COLUMN "demo" boolean;--> statement-breakpoint
UPDATE "frames" SET "demo" = true WHERE ("name" = 'Welcome to Dream Design' AND "updated_by" = 'Dream Design') OR "updated_by" = 'seed';
