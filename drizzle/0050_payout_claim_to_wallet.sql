-- 0050: Liquidaciones garantizadas reclamables a la wallet (fase 3).
--
-- Las liquidaciones garantizadas (95% del proveedor) viven en el
-- ledger de payouts, NO en el saldo de la wallet: sin esto, un
-- profesional con $3,325 garantizados tendría saldo $0 y ningún
-- retiro posible. A partir de aquí el proveedor RECLAMA sus
-- liquidaciones garantizadas a su wallet (acción claimPayoutsToWallet)
-- y desde ahí las retira a su banco (tabla withdrawals, 0048):
--   * payouts.claimed_at: cuándo esa liquidación pasó a la wallet.
--     NULL = aún en el ledger, no reclamada. Una liquidación solo
--     se reclama una vez (el filtro es claimed_at IS NULL).
--   * payouts.withdrawal_id: el retiro que terminó sacando ese
--     dinero de la wallet, si lo hubo (NULL mientras sigue en la
--     wallet). Es auditoría, no un bloqueo: el saldo de la wallet
--     es el que impide retirar dos veces lo mismo.
-- El IVA no cambia: la liquidación ya era sobre la base (0046).
ALTER TABLE `payouts` ADD COLUMN `claimed_at` integer;
--> statement-breakpoint
ALTER TABLE `payouts` ADD COLUMN `withdrawal_id` integer;
