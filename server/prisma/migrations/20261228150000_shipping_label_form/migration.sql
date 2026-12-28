-- Shipping label in the customer's own format, 100 x 100 mm; it becomes the default (user request 2026-12-28).
INSERT INTO `label_templates` (`id`, `code`, `name`, `width_mm`, `height_mm`, `type`, `fields`, `options`, `barcode`, `barcode_field`, `is_default`, `status`, `created_at`, `updated_at`)
SELECT UUID(), 'SHIP-100', 'Shipping label 100 × 100', 100, 100, 'SHIPPING',
  JSON_ARRAY('customerName', 'poSoNo', 'packedDate', 'labelDescription', 'qty', 'customerPartNo', 'deliveryAddress', 'soRemark', 'qcCheckedBy'),
  JSON_OBJECT('layout', 'FORM', 'showLogo', CAST('false' AS JSON), 'showCompany', CAST('false' AS JSON), 'title', 'CHOOEXPRESS LABEL', 'footer', NULL,
    'hideEmpty', CAST('false' AS JSON), 'barcodeText', CAST('false' AS JSON),
    'fields', JSON_OBJECT(
      'customerName', JSON_OBJECT('caption', 'CUSTOMER', 'size', 'full'),
      'poSoNo', JSON_OBJECT('caption', 'PO NO / SO NO', 'size', 'full'),
      'packedDate', JSON_OBJECT('caption', 'DATE', 'size', 'full'),
      'labelDescription', JSON_OBJECT('caption', 'PART DESC.', 'size', 'full'),
      'qty', JSON_OBJECT('caption', 'QUANTITY', 'size', 'full'),
      'customerPartNo', JSON_OBJECT('caption', 'CUSTOMER PART CODE', 'size', 'full'),
      'deliveryAddress', JSON_OBJECT('caption', 'DELIVERY ADDRESS', 'size', 'full'),
      'soRemark', JSON_OBJECT('caption', 'SO REMARK', 'size', 'half'),
      'qcCheckedBy', JSON_OBJECT('caption', 'QC CHECKED BY', 'size', 'half'))),
  'QR', 'labelNo', false, 'ACTIVE', NOW(3), NOW(3)
FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `label_templates` WHERE `code` = 'SHIP-100');

UPDATE `label_templates` SET `is_default` = (`code` = 'SHIP-100') WHERE `type` = 'SHIPPING';
