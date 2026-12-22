export interface Product {
  id: string;
  account_id: string;
  name: string;
  sku: string | null;
  description: string | null;
  unit_price: number;
  currency: string;
  unit: string;
  image_url: string | null;
  is_active: boolean;
  sort_order: number;
  repurchase_days: number | null;
  created_at: string;
  updated_at: string;
}

export type QuoteStatus = 'draft' | 'issued' | 'sent' | 'accepted' | 'voided';
export type QuoteDisplayStatus = QuoteStatus | 'expired';
export type QuoteFormat = 'image' | 'pdf';
export type DiscountType = 'none' | 'percent' | 'amount';
export type ValidityUnit = 'days' | 'hours';

export interface QuoteLine {
  id: string;
  quote_id: string;
  position: number;
  product_id: string | null;
  name: string;
  sku: string | null;
  description: string | null;
  unit: string;
  quantity: number;
  list_price: number | null;
  unit_price: number;
  line_total: number;
}

/** Una columna de datos de pago del pie del documento. */
// Alias y no interfaz: así cabe en una columna jsonb.
export type PaymentBlock = {
  title: string;
  body: string;
};

export type DocHeader = 'dark' | 'light';

export interface QuoteDocSettings {
  business_name?: string;
  business_details?: string | null;
  footer_text?: string | null;
  logo_url?: string | null;
  theme?: string;
  number_prefix?: string;
  locale?: string;
  seller_name?: string | null;
  seller_label?: string | null;
  payment_title?: string | null;
  payment_blocks?: PaymentBlock[];
  doc_header?: DocHeader;
  doc_accent?: string | null;
  validity_unit?: ValidityUnit;
  /** 'AAAA-MM-DDTHH:MM' en la hora de la empresa, escritos por prepare_quote. */
  issued_local?: string;
  valid_until_local?: string;
}

export interface Quote {
  id: string;
  account_id: string;
  number: number | null;
  status: QuoteStatus;
  revision: number;
  contact_id: string | null;
  conversation_id: string | null;
  deal_id: string | null;
  created_by: string | null;
  currency: string;
  customer_name: string | null;
  note: string | null;
  discount_type: DiscountType;
  discount_value: number;
  subtotal: number;
  discount_total: number;
  total: number;
  tax_mode: 'hidden' | 'included';
  tax_label: string;
  tax_rate: number;
  tax_amount: number;
  validity_unit: ValidityUnit;
  validity_amount: number;
  valid_until: string | null;
  doc_settings: QuoteDocSettings;
  /** Escritos en el cotizador; null: los de por defecto. */
  customer_name_input?: string | null;
  seller_name?: string | null;
  file_path: string | null;
  file_format: QuoteFormat | null;
  file_bytes: number | null;
  file_pages: number | null;
  issued_at: string | null;
  sent_at: string | null;
  sent_by: string | null;
  last_sent_at: string | null;
  send_count: number;
  last_message_id: string | null;
  accepted_at: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface QuoteSettings {
  format: QuoteFormat;
  validity_unit: ValidityUnit;
  validity_amount: number;
  number_prefix: string;
  business_name: string | null;
  business_details: string | null;
  footer_text: string | null;
  show_logo: boolean;
  tax_mode: 'hidden' | 'included';
  tax_label: string;
  tax_rate: number;
  price_edit_min_role: 'agent' | 'supervisor' | 'admin' | 'owner';
  max_discount_percent: number;
  caption_template: string | null;
  seller_label: string | null;
  payment_title: string | null;
  payment_blocks: PaymentBlock[];
  doc_header: DocHeader;
  doc_accent: string | null;
}

/** Los mismos valores por defecto que las columnas de `quote_settings`. */
export const DEFAULT_QUOTE_SETTINGS: QuoteSettings = {
  format: 'image',
  validity_unit: 'hours',
  validity_amount: 24,
  number_prefix: '',
  business_name: null,
  business_details: null,
  footer_text: null,
  show_logo: true,
  tax_mode: 'hidden',
  tax_label: '',
  tax_rate: 0,
  price_edit_min_role: 'supervisor',
  max_discount_percent: 0,
  caption_template: null,
  seller_label: null,
  payment_title: null,
  payment_blocks: [],
  doc_header: 'dark',
  doc_accent: null,
};
