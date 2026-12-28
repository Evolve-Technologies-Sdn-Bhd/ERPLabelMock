-- Machine of each process of a Production Job Order before its release.
CREATE TABLE `pjo_machines` (
    `id` CHAR(36) NOT NULL,
    `pjo_id` CHAR(36) NOT NULL,
    `seq` INTEGER NOT NULL,
    `process_id` CHAR(36) NOT NULL,
    `machine_id` CHAR(36) NOT NULL,
    `chosen_by` CHAR(36) NULL,
    UNIQUE INDEX `pjo_machines_pjo_id_seq_key`(`pjo_id`, `seq`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `pjo_machines` ADD CONSTRAINT `pjo_machines_pjo_id_fkey` FOREIGN KEY (`pjo_id`) REFERENCES `production_job_orders`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `pjo_machines` ADD CONSTRAINT `pjo_machines_process_id_fkey` FOREIGN KEY (`process_id`) REFERENCES `processes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `pjo_machines` ADD CONSTRAINT `pjo_machines_machine_id_fkey` FOREIGN KEY (`machine_id`) REFERENCES `machines`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
