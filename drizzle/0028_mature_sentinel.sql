PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_household_recipe_extraction_attempts` (
	`attempt_id` text PRIMARY KEY NOT NULL,
	`extraction_id` text NOT NULL,
	`household_id` text NOT NULL,
	`recipe_id` text,
	`pin_id` text,
	`source_id` text,
	`status` text NOT NULL,
	`method` text,
	`fetch_strategy` text NOT NULL,
	`content_variant` text,
	`extraction_strategy` text,
	`quality_score` integer,
	`confidence` text,
	`selected` integer DEFAULT false NOT NULL,
	`failure_reason` text,
	`warnings_json` text,
	`quality_signals_json` text,
	`payload_json` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`extraction_id`) REFERENCES `household_recipe_extractions`(`extraction_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`household_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recipe_id`) REFERENCES `household_recipes`(`recipe_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pin_id`) REFERENCES `household_pins`(`pin_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `household_recipe_sources`(`source_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_household_recipe_extraction_attempts`("attempt_id", "extraction_id", "household_id", "recipe_id", "pin_id", "source_id", "status", "method", "fetch_strategy", "content_variant", "extraction_strategy", "quality_score", "confidence", "selected", "failure_reason", "warnings_json", "quality_signals_json", "payload_json", "created_at") SELECT "attempt_id", "extraction_id", "household_id", "recipe_id", "pin_id", "source_id", "status", "method", "fetch_strategy", "content_variant", "extraction_strategy", "quality_score", "confidence", "selected", "failure_reason", "warnings_json", "quality_signals_json", "payload_json", "created_at" FROM `household_recipe_extraction_attempts`;--> statement-breakpoint
DROP TABLE `household_recipe_extraction_attempts`;--> statement-breakpoint
ALTER TABLE `__new_household_recipe_extraction_attempts` RENAME TO `household_recipe_extraction_attempts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `idx_household_recipe_extraction_attempts_extraction_id` ON `household_recipe_extraction_attempts` (`extraction_id`);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_extraction_attempts_pin_id` ON `household_recipe_extraction_attempts` (`pin_id`);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_extraction_attempts_selected` ON `household_recipe_extraction_attempts` (`selected`);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_extraction_attempts_created_at` ON `household_recipe_extraction_attempts` (`created_at`);--> statement-breakpoint
CREATE TABLE `__new_household_recipe_extractions` (
	`extraction_id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`recipe_id` text,
	`pin_id` text,
	`source_id` text,
	`status` text NOT NULL,
	`method` text,
	`fetch_strategy` text,
	`content_variant` text,
	`extraction_strategy` text,
	`quality_score` integer,
	`confidence` text,
	`selected` integer DEFAULT false NOT NULL,
	`low_confidence` integer DEFAULT false NOT NULL,
	`failure_reason` text,
	`warnings_json` text,
	`quality_signals_json` text,
	`candidate_count` integer NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`household_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recipe_id`) REFERENCES `household_recipes`(`recipe_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pin_id`) REFERENCES `household_pins`(`pin_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `household_recipe_sources`(`source_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_household_recipe_extractions`("extraction_id", "household_id", "recipe_id", "pin_id", "source_id", "status", "method", "fetch_strategy", "content_variant", "extraction_strategy", "quality_score", "confidence", "selected", "low_confidence", "failure_reason", "warnings_json", "quality_signals_json", "candidate_count", "payload_json", "created_at") SELECT "extraction_id", "household_id", "recipe_id", "pin_id", "source_id", "status", "method", "fetch_strategy", "content_variant", "extraction_strategy", "quality_score", "confidence", "selected", "low_confidence", "failure_reason", "warnings_json", "quality_signals_json", "candidate_count", "payload_json", "created_at" FROM `household_recipe_extractions`;--> statement-breakpoint
DROP TABLE `household_recipe_extractions`;--> statement-breakpoint
ALTER TABLE `__new_household_recipe_extractions` RENAME TO `household_recipe_extractions`;--> statement-breakpoint
CREATE INDEX `idx_household_recipe_extractions_recipe_created` ON `household_recipe_extractions` (`recipe_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_extractions_pin_id` ON `household_recipe_extractions` (`pin_id`);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_extractions_pin_created` ON `household_recipe_extractions` (`pin_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_extractions_status` ON `household_recipe_extractions` (`status`);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_extractions_created_at` ON `household_recipe_extractions` (`created_at`);--> statement-breakpoint
CREATE TABLE `__new_household_recipe_sources` (
	`source_id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`recipe_id` text,
	`pin_id` text,
	`original_url` text NOT NULL,
	`final_url` text,
	`fetch_status` text NOT NULL,
	`content_type` text,
	`page_preview_data_url` text,
	`fetched_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`household_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recipe_id`) REFERENCES `household_recipes`(`recipe_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pin_id`) REFERENCES `household_pins`(`pin_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_household_recipe_sources`("source_id", "household_id", "recipe_id", "pin_id", "original_url", "final_url", "fetch_status", "content_type", "page_preview_data_url", "fetched_at") SELECT "source_id", "household_id", "recipe_id", "pin_id", "original_url", "final_url", "fetch_status", "content_type", "page_preview_data_url", "fetched_at" FROM `household_recipe_sources`;--> statement-breakpoint
DROP TABLE `household_recipe_sources`;--> statement-breakpoint
ALTER TABLE `__new_household_recipe_sources` RENAME TO `household_recipe_sources`;--> statement-breakpoint
CREATE INDEX `idx_household_recipe_sources_recipe_fetched` ON `household_recipe_sources` (`recipe_id`,`fetched_at`);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_sources_pin_id` ON `household_recipe_sources` (`pin_id`);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_sources_pin_fetched` ON `household_recipe_sources` (`pin_id`,`fetched_at`);--> statement-breakpoint
CREATE INDEX `idx_household_recipe_sources_fetched_at` ON `household_recipe_sources` (`fetched_at`);--> statement-breakpoint
CREATE TABLE `__new_household_recipes` (
	`recipe_id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`pin_id` text,
	`added_via` text,
	`source_url` text,
	`source_url_key` text,
	`title` text,
	`description` text,
	`image_url` text,
	`is_flagged` integer DEFAULT false NOT NULL,
	`title_overridden` integer DEFAULT false NOT NULL,
	`description_overridden` integer DEFAULT false NOT NULL,
	`image_url_overridden` integer DEFAULT false NOT NULL,
	`removed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`household_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pin_id`) REFERENCES `household_pins`(`pin_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_household_recipes`("recipe_id", "household_id", "pin_id", "added_via", "source_url", "source_url_key", "title", "description", "image_url", "is_flagged", "title_overridden", "description_overridden", "image_url_overridden", "removed_at", "created_at", "updated_at") SELECT "recipe_id", "household_id", "pin_id", "added_via", "source_url", "source_url_key", "title", "description", "image_url", "is_flagged", "title_overridden", "description_overridden", "image_url_overridden", "removed_at", "created_at", "updated_at" FROM `household_recipes`;--> statement-breakpoint
DROP TABLE `household_recipes`;--> statement-breakpoint
ALTER TABLE `__new_household_recipes` RENAME TO `household_recipes`;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_household_recipes_pin_id_unique` ON `household_recipes` (`pin_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_household_recipes_household_source_url_key_unique` ON `household_recipes` (`household_id`,`source_url_key`) WHERE "household_recipes"."source_url_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_household_recipes_household_id` ON `household_recipes` (`household_id`);--> statement-breakpoint
CREATE INDEX `idx_household_recipes_household_updated` ON `household_recipes` (`household_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_household_recipes_household_flagged_updated` ON `household_recipes` (`household_id`,`is_flagged`,`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_household_recipes_household_removed` ON `household_recipes` (`household_id`,`removed_at`);