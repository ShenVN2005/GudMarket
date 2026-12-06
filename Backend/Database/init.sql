-- GudMarket PostgreSQL 16 Minimal 5-Table Schema
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. USERS (Tích hợp số dư ví)
CREATE TABLE IF NOT EXISTS Users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    role VARCHAR(16) NOT NULL DEFAULT 'USER' CHECK (role IN ('USER', 'ADMIN')),
    balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
    locked_balance BIGINT NOT NULL DEFAULT 0 CHECK (locked_balance >= 0),
    failed_login_attempts INT NOT NULL DEFAULT 0,
    lockout_until TIMESTAMPTZ NULL,
    last_failed_login_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE Users ADD COLUMN IF NOT EXISTS failed_login_attempts INT NOT NULL DEFAULT 0;
ALTER TABLE Users ADD COLUMN IF NOT EXISTS lockout_until TIMESTAMPTZ NULL;
ALTER TABLE Users ADD COLUMN IF NOT EXISTS last_failed_login_at TIMESTAMPTZ NULL;

CREATE TABLE IF NOT EXISTS RefreshTokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON RefreshTokens(user_id) WHERE revoked_at IS NULL;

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
CREATE INDEX IF NOT EXISTS idx_products_title_trgm ON Products USING GIN (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_products_catalog_filter ON Products(status, category, location, price, created_at DESC);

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
CREATE INDEX IF NOT EXISTS idx_orders_buyer_pending ON Orders(buyer_id, status, deadline_at);
CREATE INDEX IF NOT EXISTS idx_orders_seller_created ON Orders(seller_id, created_at DESC);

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

CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_tx_single_payos_in ON WalletTransactions(order_id)
WHERE type = 'PAYOS_ESCROW_IN' AND order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_wallet_tx_user ON WalletTransactions(user_id, created_at DESC);

-- 8. REALTIME CHAT (Hội thoại 1-1 theo sản phẩm & Tin nhắn)
CREATE TABLE IF NOT EXISTS Conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES Products(id) ON DELETE CASCADE,
    buyer_id UUID NOT NULL REFERENCES Users(id),
    seller_id UUID NOT NULL REFERENCES Users(id),
    last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_conversations_product_buyer UNIQUE (product_id, buyer_id),
    CONSTRAINT chk_chat_buyer_not_seller CHECK (buyer_id <> seller_id)
);
CREATE INDEX IF NOT EXISTS idx_conversations_buyer ON Conversations(buyer_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_seller ON Conversations(seller_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS Messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES Conversations(id) ON DELETE CASCADE,
    sender_id UUID NOT NULL REFERENCES Users(id),
    content TEXT NOT NULL DEFAULT '',
    image_url TEXT,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_message_has_body CHECK (length(trim(content)) > 0 OR image_url IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON Messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_unread ON Messages(conversation_id, sender_id) WHERE read_at IS NULL;

-- SEED DATA (Mật khẩu mặc định: '123456')
-- BCrypt hash của '123456': $2a$11$N.vX7n0R9y7jB2L2b.zOeeJ5z0LdGv6h.vW7I0A4d.mZgCq1l2K2a
INSERT INTO Users (id, email, password_hash, full_name, role, balance, locked_balance)
VALUES
    ('a0000000-0000-0000-0000-000000000001', 'admin@admin.com', '$2a$11$N.vX7n0R9y7jB2L2b.zOeeJ5z0LdGv6h.vW7I0A4d.mZgCq1l2K2a', 'Admin', 'ADMIN', 10000000, 0),
    ('b0000000-0000-0000-0000-000000000002', 'nguyenvanan@gmail.com', '$2a$11$N.vX7n0R9y7jB2L2b.zOeeJ5z0LdGv6h.vW7I0A4d.mZgCq1l2K2a', 'Nguyễn Văn An', 'USER', 2500000, 0),
    ('c0000000-0000-0000-0000-000000000003', 'tranminh@gmail.com', '$2a$11$N.vX7n0R9y7jB2L2b.zOeeJ5z0LdGv6h.vW7I0A4d.mZgCq1l2K2a', 'Trần Minh', 'USER', 5000000, 0)
ON CONFLICT (id) DO NOTHING;

INSERT INTO Products (id, seller_id, title, description, price, location, category, condition, image_urls, status)
VALUES
    ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'MacBook Air M1 2020 (8GB/256GB) Chính Hãng', 'Đẹp 98% • Pin 91% • Đầy đủ hộp và sạc zin theo máy.', 11500000, 'Hà Nội', 'tech', 'like_new', '["https://images.unsplash.com/photo-1517336714731-489689fd1ca8?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000003', 'Sofa Văng Nỉ Xanh Rêu 1m8 Khung Gỗ Sồi', 'Dùng 8 tháng • Còn mới • Khung gỗ sồi chắc chắn.', 2450000, 'TP. Hồ Chí Minh', 'furniture', 'good', '["https://images.unsplash.com/photo-1555041469-a586c61ea9bc?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000002', 'Máy ảnh Sony A6400 + Lens Kit 16-50mm', '6.000 shot • Hoạt động hoàn hảo • Đà Nẵng.', 14200000, 'Đà Nẵng', 'camera', 'like_new', '["https://images.unsplash.com/photo-1516035069371-29a1b244cc32?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000003', 'Bàn phím cơ Keychron K2 Pro Bluetooth Hot-swap', 'Switch Gateron Brown • Fullbox còn bảo hành 6 tháng.', 1650000, 'Hà Nội', 'tech', 'like_new', '["https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000002', 'Tai nghe chống ồn Sony WH-1000XM4 Fullbox', 'Đệm tai nguyên zin, pin còn hơn 25 giờ nghe liên tục.', 3450000, 'TP. Hồ Chí Minh', 'tech', 'like_new', '["https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000006', 'c0000000-0000-0000-0000-000000000003', 'Màn hình Dell UltraSharp U2422H 24 inch FHD', 'Không điểm chết, chân đế xoay dọc đầy đủ cáp Type-C.', 3890000, 'Hà Nội', 'tech', 'good', '["https://images.unsplash.com/photo-1527443224154-c4a3942d3acf?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    -- 10 sản phẩm dưới 1.000.000 đ (đủ 5 danh mục)
    ('d0000000-0000-0000-0000-000000000007', 'c0000000-0000-0000-0000-000000000003', 'Chuột không dây Logitech MX Anywhere 3S', 'Còn mới 98%, kết nối Bluetooth 3 thiết bị, pin sạc Type-C dùng cả tháng.', 890000, 'Hà Nội', 'tech', 'like_new', '["https://images.unsplash.com/photo-1527864550417-7fd91fc51a46?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1615663245857-ac93bb7c39e7?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000008', 'b0000000-0000-0000-0000-000000000002', 'Loa Bluetooth JBL Go 4 Chống Nước IP67', 'Âm bass chắc, pin nghe 6-7 tiếng, ít dùng nên ngoại hình như mới.', 650000, 'Đà Nẵng', 'tech', 'like_new', '["https://images.unsplash.com/photo-1608043152269-423dbba4e7e1?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1545454675-3531b543be5d?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000009', 'c0000000-0000-0000-0000-000000000003', 'Kệ sách gỗ 4 tầng lắp ghép gọn phòng', 'Gỗ công nghiệp phủ melamine chống ẩm, không cong vênh, tháo lắp dễ dàng.', 420000, 'TP. Hồ Chí Minh', 'furniture', 'good', '["https://images.unsplash.com/photo-1594620302200-9a762244a156?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1507842217343-583bb7270b66?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000001', 'Đèn bàn học chống cận Xiaomi Mi Smart LED 1S', 'Chỉnh nhiệt độ màu qua app Mi Home, ánh sáng dịu không nhấp nháy.', 580000, 'Hà Nội', 'furniture', 'like_new', '["https://images.unsplash.com/photo-1507473885765-e6ed057f782c?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1513506003901-1e6a229e2d15?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000011', 'b0000000-0000-0000-0000-000000000002', 'Nồi chiên không dầu Lock&Lock 3.5L lồng thép', 'Hoạt động ổn định, chống dính còn nguyên, đã vệ sinh sạch sẽ.', 790000, 'TP. Hồ Chí Minh', 'kitchen', 'good', '["https://images.unsplash.com/photo-1585515320310-259814833e62?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1556910103-1c02745aae4d?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000012', 'a0000000-0000-0000-0000-000000000001', 'Máy xay sinh tố Philips HR2221 cối thủy tinh 2L', 'Công suất 700W xay đá tốt, lưỡi dao 4 cánh sắc bén, đủ cối phụ.', 620000, 'Hải Phòng', 'kitchen', 'like_new', '["https://images.unsplash.com/photo-1570222094114-d054a817e56b?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1585515320310-259814833e62?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000013', 'b0000000-0000-0000-0000-000000000002', 'Áo khoác gió Uniqlo UV Protection Size L màu Navy', 'Mặc 2 lần, khóa kéo mượt, vải nhẹ thoáng chống nắng tốt.', 390000, 'Hà Nội', 'fashion', 'like_new', '["https://images.unsplash.com/photo-1591047139829-d91aecb6caea?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1551028719-00167b16eac5?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000014', 'c0000000-0000-0000-0000-000000000003', 'Balo Laptop chống sốc Tomtoc 15.6 inch chống nước', 'Đệm đáy CornerArmor bảo vệ máy cực tốt, dây kéo YKK mượt mà.', 750000, 'TP. Hồ Chí Minh', 'fashion', 'like_new', '["https://images.unsplash.com/photo-1553062407-98eeb64c6a62?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1581605405669-fcdf81165afa?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000015', 'b0000000-0000-0000-0000-000000000002', 'Chân máy ảnh Tripod nhôm Benro T880EX kèm túi', 'Chiều cao tối đa 1m45, khớp khóa chắc chắn, đủ plate gắn máy.', 320000, 'Đà Nẵng', 'camera', 'good', '["https://images.unsplash.com/photo-1516035069371-29a1b244cc32?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1502920917128-1aa500764cbd?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000016', 'a0000000-0000-0000-0000-000000000001', 'Túi máy ảnh đeo chéo Peak Design Everyday Sling 3L', 'Chứa vừa 1 body mirrorless + 1 lens, vách chia FlexFold nguyên zin.', 950000, 'Hà Nội', 'camera', 'like_new', '["https://images.unsplash.com/photo-1526170375885-4d8ecf77b99f?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1542038784456-1ea8e935640e?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    -- 5 sản phẩm dưới 2.000.000 đ (đủ 5 danh mục)
    ('d0000000-0000-0000-0000-000000000017', 'c0000000-0000-0000-0000-000000000003', 'Tai nghe Apple AirPods 3 sạc Lightning chính hãng', 'Pin tai còn 5 tiếng, hộp sạch không móp méo, âm thanh không gian rõ.', 1850000, 'TP. Hồ Chí Minh', 'tech', 'like_new', '["https://images.unsplash.com/photo-1606220588913-b3aacb4d2f46?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1588423771073-b8903fbb85b5?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000018', 'a0000000-0000-0000-0000-000000000001', 'Ghế công thái học lưới lưng cao có tựa đầu', 'Ngả lưng 135 độ, piston nâng hạ êm, đệm ngồi thoáng khí không xẹp lún.', 1690000, 'Hà Nội', 'furniture', 'like_new', '["https://images.unsplash.com/photo-1580480055273-228ff5388ef8?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1505843490538-5133c6c7d0e1?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000019', 'b0000000-0000-0000-0000-000000000002', 'Máy pha cà phê Espresso Tiross TS621 có vòi đánh sữa', 'Áp suất 15 bar tạo crema dày, kèm tay cầm lọc đơn/đôi và tamper.', 1250000, 'Đà Nẵng', 'kitchen', 'good', '["https://images.unsplash.com/photo-1517668808822-9ebb02f2a0e6?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000020', 'c0000000-0000-0000-0000-000000000003', 'Giày chạy bộ Nike Pegasus 40 Size 42 đi lướt', 'Chạy mới khoảng 20km, đế React còn nguyên gai, kèm hộp gốc.', 1550000, 'TP. Hồ Chí Minh', 'fashion', 'like_new', '["https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1460353581641-37baddab0fa2?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE'),
    ('d0000000-0000-0000-0000-000000000021', 'b0000000-0000-0000-0000-000000000002', 'Máy ảnh phim Point & Shoot Olympus Mju Zoom 105', 'Viewfinder trong, flash đánh tốt, zoom mượt, đo sáng chuẩn.', 1890000, 'Cần Thơ', 'camera', 'good', '["https://images.unsplash.com/photo-1510127034890-ba27508e9f1c?auto=format&fit=crop&w=600&q=80","https://images.unsplash.com/photo-1452780212940-6f5c0d14d848?auto=format&fit=crop&w=600&q=80"]'::jsonb, 'AVAILABLE')
ON CONFLICT (id) DO UPDATE SET
    category = EXCLUDED.category,
    condition = EXCLUDED.condition,
    location = EXCLUDED.location,
    image_urls = EXCLUDED.image_urls;

INSERT INTO WalletTransactions (id, user_id, provider_tx_id, type, amount, locked_delta, balance_after, locked_balance_after, description)
VALUES
    ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'SEED_PAYIN_ADMIN', 'PAYOS_ESCROW_IN', 10000000, 0, 10000000, 0, 'Nạp tiền ban đầu vào ví Quản trị viên'),
    ('e0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'SEED_PAYIN_AN', 'PAYOS_ESCROW_IN', 2500000, 0, 2500000, 0, 'Nạp tiền ban đầu vào ví Nguyễn Văn An'),
    ('e0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000003', 'SEED_PAYIN_MINH', 'PAYOS_ESCROW_IN', 5000000, 0, 5000000, 0, 'Nạp tiền ban đầu vào ví Trần Minh')
ON CONFLICT (id) DO NOTHING;

-- 7. Product Favorites (Danh sách yêu thích sản phẩm)
CREATE TABLE IF NOT EXISTS ProductFavorites (
    user_id UUID NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES Products(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_product_favorites_user_created
    ON ProductFavorites (user_id, created_at DESC);

-- 8. Seller Reviews (Nhận xét của người mua về người bán trên đơn hàng đã hoàn tất)
CREATE TABLE IF NOT EXISTS SellerReviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL UNIQUE REFERENCES Orders(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES Products(id) ON DELETE CASCADE,
    reviewer_id UUID NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    seller_id UUID NOT NULL REFERENCES Users(id) ON DELETE CASCADE,
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_seller_review_not_self CHECK (reviewer_id <> seller_id)
);
CREATE INDEX IF NOT EXISTS idx_seller_reviews_seller_created
    ON SellerReviews (seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seller_reviews_reviewer_created
    ON SellerReviews (reviewer_id, created_at DESC);

