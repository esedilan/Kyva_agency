-- 0047: Referencias externas de Stripe/PayPal en el ledger (fase 3, pagos en pruebas).
--
-- Hasta ahora el ledger registraba el reparto pero no guardaba NINGUNA
-- referencia al procesador: un cobro de Stripe no dejaba su
-- PaymentIntent, una liquidación no dejaba su transferencia y un
-- proveedor no tenía dónde guardar su email de PayPal. A partir de
-- aquí cada fila del ledger mapea 1:1 con su objeto externo:
--   * payments.stripe_payment_intent_id: el PaymentIntent de Stripe
--     (pi_...) que cobró ese pago; vacío en SPEI/OXXO/MP y en los
--     pagos simulados sin llave (que usan pi_test_...).
--   * payouts.stripe_transfer_id: la transferencia de Stripe Connect
--     (tr_...) que liquidó esa liquidación; la rellena el webhook
--     payout.paid / la aprobación del retiro, nunca se inventa.
--   * profiles.paypal_email: el email de PayPal del proveedor para
--     retiros por Payouts API (sandbox). Solo el email: KYVA nunca
--     guarda contraseñas ni datos bancarios de PayPal.
--   * profiles.stripe_onboarding_completed_at: cuándo Stripe confirmó
--     (webhook account.updated con payouts_enabled) que el onboarding
--     Express quedó completo.
-- Ninguna columna cambia montos ni el IVA de la 0046: solo referencias.
ALTER TABLE `payments` ADD COLUMN `stripe_payment_intent_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `payouts` ADD COLUMN `stripe_transfer_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `profiles` ADD COLUMN `paypal_email` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `profiles` ADD COLUMN `stripe_onboarding_completed_at` integer;
