-- DropForeignKey
ALTER TABLE `task_attachments` DROP FOREIGN KEY `task_attachments_uploaded_by_fkey`;

-- DropForeignKey
ALTER TABLE `task_reports` DROP FOREIGN KEY `task_reports_user_id_fkey`;

-- DropForeignKey
ALTER TABLE `task_reviews` DROP FOREIGN KEY `task_reviews_reviewer_id_fkey`;

-- DropForeignKey
ALTER TABLE `tasks` DROP FOREIGN KEY `tasks_assigned_by_fkey`;

-- DropForeignKey
ALTER TABLE `tasks` DROP FOREIGN KEY `tasks_assigned_to_fkey`;

-- DropIndex
DROP INDEX `task_attachments_uploaded_by_fkey` ON `task_attachments`;

-- DropIndex
DROP INDEX `task_reports_user_id_fkey` ON `task_reports`;

-- DropIndex
DROP INDEX `task_reviews_reviewer_id_fkey` ON `task_reviews`;

-- DropIndex
DROP INDEX `tasks_assigned_by_fkey` ON `tasks`;

-- DropIndex
DROP INDEX `tasks_assigned_to_fkey` ON `tasks`;

-- AlterTable
ALTER TABLE `task_attachments` MODIFY `uploaded_by` INTEGER NULL;

-- AlterTable
ALTER TABLE `task_reports` MODIFY `user_id` INTEGER NULL;

-- AlterTable
ALTER TABLE `task_reviews` MODIFY `reviewer_id` INTEGER NULL;

-- AlterTable
ALTER TABLE `tasks` MODIFY `assigned_by` INTEGER NULL,
    MODIFY `assigned_to` INTEGER NULL;

-- AddForeignKey
ALTER TABLE `tasks` ADD CONSTRAINT `tasks_assigned_by_fkey` FOREIGN KEY (`assigned_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tasks` ADD CONSTRAINT `tasks_assigned_to_fkey` FOREIGN KEY (`assigned_to`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `task_reports` ADD CONSTRAINT `task_reports_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `task_attachments` ADD CONSTRAINT `task_attachments_uploaded_by_fkey` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `task_reviews` ADD CONSTRAINT `task_reviews_reviewer_id_fkey` FOREIGN KEY (`reviewer_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
