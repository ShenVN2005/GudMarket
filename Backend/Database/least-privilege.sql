-- Least-privilege PostgreSQL role for GudMarket runtime (run as superuser during provisioning)
-- Replace CHANGE_ME_BEFORE_RUN with a strong random password before executing.

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gudmarket_app') THEN
        CREATE ROLE gudmarket_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD 'CHANGE_ME_BEFORE_RUN';
    END IF;
END
$$;

GRANT CONNECT ON DATABASE gudmarket_db TO gudmarket_app;
GRANT USAGE ON SCHEMA public TO gudmarket_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
    Users,
    Products,
    Orders,
    WithdrawRequests,
    WalletTransactions,
    RefreshTokens,
    ProductFavorites,
    SellerReviews
TO gudmarket_app;

GRANT USAGE, SELECT ON SEQUENCE order_code_seq TO gudmarket_app;
