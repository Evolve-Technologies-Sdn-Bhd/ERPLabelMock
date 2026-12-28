-- The MRS is made with the draft Production Job Order; its Job Order is filled in at release.
ALTER TABLE `material_requisitions` MODIFY `work_order_id` CHAR(36) NULL, ADD COLUMN `pjo_id` CHAR(36) NULL;
CREATE INDEX `material_requisitions_pjo_id_idx` ON `material_requisitions`(`pjo_id`);
ALTER TABLE `material_requisitions` ADD CONSTRAINT `material_requisitions_pjo_id_fkey` FOREIGN KEY (`pjo_id`) REFERENCES `production_job_orders`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
-- Start date chosen at release: no plan starts the order before it.
ALTER TABLE `production_job_orders` ADD COLUMN `start_date` DATE NULL;
