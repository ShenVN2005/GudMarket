-- GudMarket PostgreSQL 16 Minimal 5-Table Schema
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. USERS (Tích hợp số dư ví)
CREATE TABLE IF NOT EXISTS Users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    role VARCHAR(16) NOT NULL DEFAULT 'USER' CHECK (role IN ('USER', 'ADMIN')),
    balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
    locked_balance BIGINT NOT NULL DEFAULT 0 CHECK (locked_balance >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. PRODUCTS (Tin đăng đồ cũ C2C)
CREATE TABLE IF NOT EXISTS Products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    seller_id UUID NOT NULL REFERENCES Users(id),
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL,
    price BIGINT NOT NULL CHECK (price >= 2000),
    location VARCHAR(128) NOT NULL DEFAULT 'Toàn quốc',
    image_urls JSONB NOT NULL DEFAULT '[]',
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING_APPROVAL'
        CHECK (status IN ('PENDING_APPROVAL', 'AVAILABLE', 'RESERVED', 'SOLD', 'REJECTED', 'HIDDEN')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE Products ADD COLUMN IF NOT EXISTS location VARCHAR(128) NOT NULL DEFAULT 'Toàn quốc';
ALTER TABLE Products ADD COLUMN IF NOT EXISTS category VARCHAR(64) NOT NULL DEFAULT 'tech';
ALTER TABLE Products ADD COLUMN IF NOT EXISTS condition VARCHAR(64) NOT NULL DEFAULT 'good';
CREATE INDEX IF NOT EXISTS idx_products_status ON Products(status, created_at DESC);

-- 3. ORDERS (State machine, Vận đơn & Tranh chấp 1-1)
CREATE SEQUENCE IF NOT EXISTS order_code_seq START WITH 100001 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS Orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_code BIGINT NOT NULL UNIQUE DEFAULT nextval('order_code_seq'),
    product_id UUID NOT NULL REFERENCES Products(id),
    buyer_id UUID NOT NULL REFERENCES Users(id),
    seller_id UUID NOT NULL REFERENCES Users(id),
    amount BIGINT NOT NULL CHECK (amount >= 2000),
    platform_fee BIGINT NOT NULL CHECK (platform_fee >= 0),
    seller_net_amount BIGINT NOT NULL CHECK (seller_net_amount >= 0),
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING_PAYMENT'
        CHECK (status IN (
            'PENDING_PAYMENT', 'ESCROW_HOLDING', 'SHIPPING', 'DELIVERED',
            'COMPLETED', 'DISPUTED', 'RETURN_PENDING', 'RETURNING',
            'RETURN_DELIVERED', 'RETURN_DISPUTED', 'CLOSED_REFUNDED',
            'CANCELLED', 'EXPIRED'
        )),
    deadline_at TIMESTAMPTZ,
    shipping_tracking_code VARCHAR(128),
    return_tracking_code VARCHAR(128),
    dispute_reason TEXT,
    buyer_evidence_urls JSONB NOT NULL DEFAULT '[]',
    seller_evidence_urls JSONB NOT NULL DEFAULT '[]',
    return_dispute_reason TEXT,
    return_seller_evidence_urls JSONB NOT NULL DEFAULT '[]',
    admin_resolution_note TEXT,
    resolved_by UUID REFERENCES Users(id),
    delivered_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_buyer_not_seller CHECK (buyer_id <> seller_id),
    CONSTRAINT chk_fee_conservation CHECK (amount = platform_fee + seller_net_amount),
    CONSTRAINT chk_active_deadline CHECK (
        status NOT IN ('PENDING_PAYMENT', 'ESCROW_HOLDING', 'SHIPPING', 'DELIVERED', 'RETURN_PENDING', 'RETURNING', 'RETURN_DELIVERED')
        OR deadline_at IS NOT NULL
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_active_product ON Orders(product_id)
WHERE status NOT IN ('CANCELLED', 'EXPIRED', 'CLOSED_REFUNDED');

ALTER TABLE Orders ADD COLUMN IF NOT EXISTS recipient_name VARCHAR(255);
ALTER TABLE Orders ADD COLUMN IF NOT EXISTS recipient_phone VARCHAR(64);
ALTER TABLE Orders ADD COLUMN IF NOT EXISTS shipping_address TEXT;

CREATE INDEX IF NOT EXISTS idx_orders_cron_deadline ON Orders(status, deadline_at) WHERE deadline_at IS NOT NULL;

-- 4. WITHDRAW REQUESTS (Yêu cầu rút tiền ngân hàng)
CREATE TABLE IF NOT EXISTS WithdrawRequests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES Users(id),
    amount BIGINT NOT NULL CHECK (amount > 0),
    bank_name VARCHAR(128) NOT NULL,
    account_no VARCHAR(64) NOT NULL,
    account_name VARCHAR(255) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'COMPLETED', 'REJECTED')),
    processed_by UUID REFERENCES Users(id),
    admin_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMPTZ
);

-- 5. WALLET TRANSACTIONS (Sổ cái bất biến)
CREATE TABLE IF NOT EXISTS WalletTransactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES Users(id),
    order_id UUID REFERENCES Orders(id),
    withdraw_request_id UUID REFERENCES WithdrawRequests(id),
    provider_tx_id VARCHAR(128) UNIQUE,
    type VARCHAR(64) NOT NULL CHECK (type IN (
        'PAYOS_ESCROW_IN', 'ORDER_PAYMENT', 'ESCROW_RELEASE', 'ESCROW_REFUND',
        'LATE_OR_OVERPAYMENT_CREDIT', 'WITHDRAW_LOCK', 'WITHDRAW_COMPLETE', 'WITHDRAW_REJECT_UNLOCK'
    )),
    amount BIGINT NOT NULL,
    locked_delta BIGINT NOT NULL DEFAULT 0,
    balance_after BIGINT NOT NULL CHECK (balance_after >= 0),
    locked_balance_after BIGINT NOT NULL CHECK (locked_balance_after >= 0),
    description TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_tx_single_escrow_outcome ON WalletTransactions(order_id)
WHERE type IN ('ESCROW_RELEASE', 'ESCROW_REFUND');

CREATE INDEX IF NOT EXISTS idx_wallet_tx_user ON WalletTransactions(user_id, created_at DESC);

-- SEED DATA (Mật khẩu mặc định: '123456')
-- BCrypt hash của '123456': $2a$11$N.vX7n0R9y7jB2L2b.zOeeJ5z0LdGv6h.vW7I0A4d.mZgCq1l2K2a
INSERT INTO Users (id, email, password_hash, full_name, role, balance, locked_balance)
VALUES
    ('a0000000-0000-0000-0000-000000000001', 'admin@admin.com', '$2a$11$N.vX7n0R9y7jB2L2b.zOeeJ5z0LdGv6h.vW7I0A4d.mZgCq1l2K2a', 'Admin', 'ADMIN', 10000000, 0),
    ('b0000000-0000-0000-0000-000000000002', 'nguyenvanan@gmail.com', '$2a$11$N.vX7n0R9y7jB2L2b.zOeeJ5z0LdGv6h.vW7I0A4d.mZgCq1l2K2a', 'Nguyễn Văn An', 'USER', 2500000, 0),
    ('c0000000-0000-0000-0000-000000000003', 'tranminh@gmail.com', '$2a$11$N.vX7n0R9y7jB2L2b.zOeeJ5z0LdGv6h.vW7I0A4d.mZgCq1l2K2a', 'Trần Minh', 'USER', 5000000, 0)
ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, password_hash = EXCLUDED.password_hash, full_name = EXCLUDED.full_name, role = EXCLUDED.role;

INSERT INTO Products (id, seller_id, title, description, price, location, category, condition, image_urls, status)
VALUES
    ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'MacBook Air M1 2020 (8GB/256GB) Chính Hãng', 'Đẹp 98% • Pin 91% • Đầy đủ hộp và sạc zin theo máy.', 11500000, 'Hà Nội', 'tech', 'like_new', '["https://images.unsplash.com/photo-1517336714731-489689fd1ca8?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000003', 'Sofa Văng Nỉ Xanh Rêu 1m8 Khung Gỗ Sồi', 'Dùng 8 tháng • Còn mới • Khung gỗ sồi chắc chắn.', 2450000, 'TP. Hồ Chí Minh', 'furniture', 'good', '["https://images.unsplash.com/photo-1555041469-a586c61ea9bc?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000002', 'Máy ảnh Sony A6400 + Lens Kit 16-50mm', '6.000 shot • Hoạt động hoàn hảo • Đà Nẵng.', 14200000, 'Đà Nẵng', 'camera', 'like_new', '["https://images.unsplash.com/photo-1516035069371-29a1b244cc32?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000003', 'Bàn phím cơ Keychron K2 Pro Bluetooth Hot-swap', 'Switch Gateron Brown • Fullbox còn bảo hành 6 tháng.', 1650000, 'Hà Nội', 'tech', 'like_new', '["https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000002', 'Tai nghe chống ồn Sony WH-1000XM4 Fullbox', 'Đệm tai nguyên zin, pin còn hơn 25 giờ nghe liên tục.', 3450000, 'TP. Hồ Chí Minh', 'tech', 'like_new', '["https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000006', 'c0000000-0000-0000-0000-000000000003', 'Màn hình Dell UltraSharp U2422H 24 inch FHD', 'Không điểm chết, chân đế xoay dọc đầy đủ cáp Type-C.', 3890000, 'Hà Nội', 'tech', 'good', '["https://images.unsplash.com/photo-1527443224154-c4a3942d3acf?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE')
ON CONFLICT (id) DO UPDATE SET
    category = EXCLUDED.category,
    condition = EXCLUDED.condition,
    location = EXCLUDED.location;

INSERT INTO WalletTransactions (id, user_id, provider_tx_id, type, amount, locked_delta, balance_after, locked_balance_after, description)
VALUES
    ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'SEED_PAYIN_ADMIN', 'PAYOS_ESCROW_IN', 10000000, 0, 10000000, 0, 'Nạp tiền ban đầu vào ví Quản trị viên'),
    ('e0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'SEED_PAYIN_AN', 'PAYOS_ESCROW_IN', 2500000, 0, 2500000, 0, 'Nạp tiền ban đầu vào ví Nguyễn Văn An'),
    ('e0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000003', 'SEED_PAYIN_MINH', 'PAYOS_ESCROW_IN', 5000000, 0, 5000000, 0, 'Nạp tiền ban đầu vào ví Trần Minh')
ON CONFLICT (id) DO NOTHING;

