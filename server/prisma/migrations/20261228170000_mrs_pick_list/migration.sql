-- Pick list of several MRS as a printed document with its own template (user request 2026-12-28).
ALTER TABLE `document_templates` MODIFY `doc_type` ENUM('PJO', 'JOB_ORDER', 'MRS', 'MRS_PICK_LIST', 'MASTER_CARD', 'IQC_REPORT', 'OQC_REPORT') NOT NULL;
