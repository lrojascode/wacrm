/** Límites del catálogo y del cotizador. Una sola fuente para SQL, rutas e interfaz. */

export const MAX_PRODUCTS_PER_ACCOUNT = 2000;
export const MAX_IMPORT_ROWS_PER_REQUEST = 200;
export const MAX_IMPORT_ROWS_PER_FILE = 2000;
export const MAX_IMPORT_FILE_BYTES = 1_048_576;

export const MAX_QUOTE_LINES = 60;
export const MAX_IMAGE_LINES = 15;
/** Hasta el PR 4 el cotizador no deja pasar de 15 líneas (solo hay imagen). */
export const MAX_BUILDER_LINES = 15;

export const MAX_NAME = 120;
export const MAX_SKU = 40;
export const MAX_DESCRIPTION = 300;
export const MAX_UNIT = 20;
export const MAX_NOTE = 500;

export const MAX_VALIDITY_DAYS = 365;
export const MAX_VALIDITY_HOURS = 720;
export const MAX_SELLER_LABEL = 20;

export const MAX_PRICE = '9999999999.99';
export const MAX_QUANTITY = '999999.999';
export const MAX_CAPTION = 1024;

/** Margen bajo los 5 MB que admite Meta para una imagen. */
export const MAX_IMAGE_BYTES = 5_242_880 - 262_144;
export const MAX_PDF_BYTES = 10_485_760;

export const IMAGE_WIDTH = 1080;
/** A4 a 150 ppp. */
export const PDF_PAGE_PX = { width: 1240, height: 1754 } as const;
export const PDF_PAGE_PT = { width: 595.28, height: 841.89 } as const;

export const MAX_REPURCHASE_DAYS = 730;
