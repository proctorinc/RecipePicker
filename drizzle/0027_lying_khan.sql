ALTER TABLE `household_recipe_extraction_attempts` ADD `recipe_id` text REFERENCES household_recipes(recipe_id);--> statement-breakpoint
ALTER TABLE `household_recipe_extractions` ADD `recipe_id` text REFERENCES household_recipes(recipe_id);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_extractions_recipe_created` ON `household_recipe_extractions` (`recipe_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `household_recipe_sources` ADD `recipe_id` text REFERENCES household_recipes(recipe_id);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_sources_recipe_fetched` ON `household_recipe_sources` (`recipe_id`,`fetched_at`);--> statement-breakpoint
ALTER TABLE `household_recipes` ADD `added_via` text;--> statement-breakpoint
ALTER TABLE `household_recipes` ADD `source_url` text;--> statement-breakpoint
ALTER TABLE `household_recipes` ADD `source_url_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_household_recipes_household_source_url_key_unique` ON `household_recipes` (`household_id`,`source_url_key`) WHERE "household_recipes"."source_url_key" IS NOT NULL;