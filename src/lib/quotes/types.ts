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
