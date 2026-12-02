CREATE TABLE `artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`message_id` text NOT NULL,
	`type` text NOT NULL,
	`title` text,
	`content` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`metadata` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `artifacts_conversation_id_idx` ON `artifacts` (`conversation_id`);--> statement-breakpoint
CREATE INDEX `artifacts_message_id_idx` ON `artifacts` (`message_id`);--> statement-breakpoint
CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`title` text,
	`metadata` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `conversations_user_id_idx` ON `conversations` (`user_id`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`metadata` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `messages_conversation_id_idx` ON `messages` (`conversation_id`);--> statement-breakpoint
CREATE TABLE `retrieval_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text,
	`message_id` text,
	`query` text NOT NULL,
	`fragment_ids` text DEFAULT '[]' NOT NULL,
	`scores` text DEFAULT '{}' NOT NULL,
	`context` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `retrieval_logs_conversation_id_idx` ON `retrieval_logs` (`conversation_id`);--> statement-breakpoint
CREATE INDEX `retrieval_logs_message_id_idx` ON `retrieval_logs` (`message_id`);--> statement-breakpoint
CREATE TABLE `source_fragments` (
	`row_id` integer PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`source_id` text NOT NULL,
	`locator` text NOT NULL,
	`heading` text,
	`content` text NOT NULL,
	`embedding` text,
	`metadata` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_fragments_id_unique` ON `source_fragments` (`id`);--> statement-breakpoint
CREATE INDEX `source_fragments_source_id_idx` ON `source_fragments` (`source_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `source_fragments_source_locator_idx` ON `source_fragments` (`source_id`,`locator`);--> statement-breakpoint
CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`source_kind` text NOT NULL,
	`category` text DEFAULT 'tech' NOT NULL,
	`uri` text NOT NULL,
	`title` text,
	`body` text NOT NULL,
	`content_hash` text NOT NULL,
	`metadata` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_indexed_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sources_uri_idx` ON `sources` (`uri`);--> statement-breakpoint
CREATE INDEX `sources_source_kind_idx` ON `sources` (`source_kind`);--> statement-breakpoint
CREATE INDEX `sources_source_kind_category_idx` ON `sources` (`source_kind`,`category`);--> statement-breakpoint
CREATE INDEX `sources_content_hash_idx` ON `sources` (`content_hash`);--> statement-breakpoint
CREATE TABLE `user_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`system_context` text DEFAULT '' NOT NULL,
	`instruction_locale` text DEFAULT 'ja-JP' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);

--> statement-breakpoint
CREATE VIRTUAL TABLE source_fragments_fts USING fts5(
	title,
	heading,
	content,
	metadata,
	tokenize = 'unicode61'
);
--> statement-breakpoint
CREATE TRIGGER source_fragments_fts_insert AFTER INSERT ON source_fragments BEGIN
	INSERT INTO source_fragments_fts(rowid, title, heading, content, metadata)
	SELECT new.row_id, title, new.heading, new.content, new.metadata
	FROM sources WHERE id = new.source_id;
END;
--> statement-breakpoint
CREATE TRIGGER source_fragments_fts_delete AFTER DELETE ON source_fragments BEGIN
	DELETE FROM source_fragments_fts WHERE rowid = old.row_id;
END;
--> statement-breakpoint
CREATE TRIGGER source_fragments_fts_update
AFTER UPDATE OF source_id, heading, content, metadata ON source_fragments BEGIN
	UPDATE source_fragments_fts
	SET title = (SELECT title FROM sources WHERE id = new.source_id),
		heading = new.heading, content = new.content, metadata = new.metadata
	WHERE rowid = new.row_id;
END;
--> statement-breakpoint
CREATE TRIGGER source_fragments_fts_title_update AFTER UPDATE OF title ON sources
WHEN old.title IS NOT new.title BEGIN
	UPDATE source_fragments_fts SET title = new.title
	WHERE rowid IN (SELECT row_id FROM source_fragments WHERE source_id = new.id);
END;
