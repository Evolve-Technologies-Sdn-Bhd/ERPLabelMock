-- How the production schedule is calculated: one row, used by every calculation.
CREATE TABLE `schedule_settings` (
    `id` VARCHAR(20) NOT NULL,
    `horizon_days` INTEGER NOT NULL,
    `frozen_hours` DECIMAL(5, 2) NOT NULL,
    `finish_hours` DECIMAL(6, 2) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,
    `updated_by` CHAR(36) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
