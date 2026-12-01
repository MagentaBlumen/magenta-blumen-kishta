ALTER TABLE "category" ADD COLUMN "home_image_url" text;--> statement-breakpoint
ALTER TABLE "category" ADD COLUMN "home_sort_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "is_featured" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "featured_sort_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "product_featured_idx" ON "product" USING btree ("featured_sort_order","name_de") WHERE "product"."is_featured" AND NOT "product"."is_archived" AND "product"."is_online_orderable";