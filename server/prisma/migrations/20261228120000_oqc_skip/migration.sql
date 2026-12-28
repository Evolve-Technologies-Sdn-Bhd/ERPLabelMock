-- Skip OQC (user request 2026-12-28): finished output released for shipping labels without an inspection.
ALTER TABLE `qc_inspections` MODIFY `status` ENUM('IN_INSPECTION', 'PASSED', 'PENDING_DISPOSITION', 'ACCEPTED', 'REJECTED', 'REWORK', 'RETURNED', 'SKIPPED') NOT NULL DEFAULT 'IN_INSPECTION';
