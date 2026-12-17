CREATE OR REPLACE FUNCTION public.pos_perms(_role text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE _role
    WHEN 'admin' THEN ARRAY['view_pos','create_sale','quick_pos','edit_sale','return_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_customers','manage_suppliers','manage_expenses','manage_purchases','manage_printers','manage_users','settings',
      'view_accounting','create_journal','post_journal','view_ledger','view_trial_balance','view_pnl','view_balance_sheet','view_ar_ap','manage_accounts','close_period','manufacture','mfg_settings']
    WHEN 'manager' THEN ARRAY['view_pos','create_sale','quick_pos','edit_sale','return_sale','edit_price','apply_discount','cancel_invoice','view_reports','view_profit','edit_stock','edit_products','view_balances','manage_customers','manage_suppliers','manage_expenses','manage_purchases','manage_printers',
      'view_accounting','create_journal','view_ledger','view_trial_balance','view_pnl','view_balance_sheet','view_ar_ap']
    WHEN 'salesman' THEN ARRAY['view_pos','create_sale','quick_pos','return_sale','apply_discount','view_balances','manage_customers']
    WHEN 'cashier' THEN ARRAY['view_pos','create_sale','quick_pos','return_sale','view_balances','manage_expenses','manage_customers']
    ELSE ARRAY['view_pos','create_sale','quick_pos'] END
$function$;