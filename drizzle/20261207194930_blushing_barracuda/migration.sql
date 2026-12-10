CREATE INDEX `chapterNovelUnreadIndex` ON `Chapter` (`novelId`,`unread`);--> statement-breakpoint
CREATE INDEX `chapterNovelReadTimeIndex` ON `Chapter` (`novelId`,`readTime`) WHERE "readTime" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `chapterNovelUpdatedTimeIndex` ON `Chapter` (`novelId`,`updatedTime`) WHERE "updatedTime" IS NOT NULL;