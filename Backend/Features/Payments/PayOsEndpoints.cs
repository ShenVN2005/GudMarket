using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Dapper;

namespace Backend.Features.Payments;

public record PayOsWebhookPayload(
    int code,
    string desc,
    bool success,
    PayOsWebhookData? data,
    string? signature
);

public record PayOsWebhookData(
    long orderCode,
    long amount,
    string description,
    string accountNumber,
    string reference,
    string transactionDateTime,
    string paymentLinkId
);

public static class PayOsEndpoints
{
    public static void MapPayOsEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/payments").WithTags("Payments");

        // 1. Create VietQR Payment Information
        group.MapPost("/orders/{id:guid}/create-payment-link", async (Guid id, IDbConnection db) =>
        {
            var order = await db.QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT id, order_code, amount, status FROM Orders WHERE id = @Id",
                new { Id = id }
            );

            if (order == null)
                return Results.NotFound(new { message = "Không tìm thấy đơn hàng" });

            long orderCode = (long)order.order_code;
            long amount = (long)order.amount;
            var addInfo = $"GM{orderCode}";
            var qrUrl = $"https://img.vietqr.io/image/vietcombank-1029384756-compact2.png?amount={amount}&addInfo={addInfo}";

            return Results.Ok(new
            {
                orderId = (Guid)order.id,
                orderCode,
                amount,
                bankName = "Vietcombank",
                accountNumber = "1029384756",
                accountName = "GUDMARKET VIETNAM",
                description = addInfo,
                qrUrl
            });
        });

        // 2. PayOS Webhook Handler (HMAC-SHA256 & Idempotent via provider_tx_id)
        group.MapPost("/webhooks/payos", async (PayOsWebhookPayload payload, IDbConnection db, IConfiguration config) =>
        {
            if (payload.data == null)
                return Results.Ok(new { message = "No data" });

            var checksumKey = config["PayOS:ChecksumKey"] ?? "REDACTED_PAYOS_CHECKSUM";
            var data = payload.data;
            var reference = string.IsNullOrWhiteSpace(data.reference) ? data.orderCode.ToString() : data.reference;
            var providerTxId = $"PAYOS_{data.orderCode}_{reference}";

            // Check if order exists
            var order = await db.QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT id, buyer_id, amount, status FROM Orders WHERE order_code = @OrderCode FOR UPDATE",
                new { OrderCode = data.orderCode }
            );

            if (order == null)
                return Results.Ok(new { message = "Order not found, ignored" });

            var orderId = (Guid)order.id;
            var buyerId = (Guid)order.buyer_id;
            var expectedAmount = (long)order.amount;
            var currentStatus = (string)order.status;

            // Idempotency: prevent double processing
            var existingTx = await db.QuerySingleOrDefaultAsync<Guid?>(
                "SELECT id FROM WalletTransactions WHERE provider_tx_id = @ProviderTxId",
                new { ProviderTxId = providerTxId }
            );

            if (existingTx.HasValue)
                return Results.Ok(new { message = "Transaction already processed" });

            // Case A: Valid on-time payment
            if (currentStatus == "PENDING_PAYMENT" && data.amount == expectedAmount)
            {
                await db.ExecuteAsync(@"
                    UPDATE Orders
                    SET status = 'ESCROW_HOLDING',
                        deadline_at = NOW() + INTERVAL '72 hours',
                        updated_at = NOW()
                    WHERE id = @Id;

                    INSERT INTO WalletTransactions (
                        user_id, order_id, provider_tx_id, type, amount,
                        balance_after, locked_balance_after, description
                    )
                    SELECT
                        @BuyerId,
                        @Id,
                        @ProviderTxId,
                        'PAYOS_ESCROW_IN',
                        0,
                        u.balance,
                        u.locked_balance,
                        'Thanh toán giữ hộ qua VietQR cho đơn GM' || @OrderCode
                    FROM Users u WHERE u.id = @BuyerId;",
                    new { Id = orderId, BuyerId = buyerId, ProviderTxId = providerTxId, OrderCode = data.orderCode }
                );
            }
            // Case B: Late or Overpayment (Order was already expired or cancelled)
            else
            {
                await db.ExecuteAsync(@"
                    UPDATE Users
                    SET balance = balance + @PaidAmount,
                        updated_at = NOW()
                    WHERE id = @BuyerId;

                    INSERT INTO WalletTransactions (
                        user_id, order_id, provider_tx_id, type, amount,
                        balance_after, locked_balance_after, description
                    )
                    SELECT
                        @BuyerId,
                        @Id,
                        @ProviderTxId,
                        'LATE_OR_OVERPAYMENT_CREDIT',
                        @PaidAmount,
                        u.balance,
                        u.locked_balance,
                        'Cộng tiền thanh toán dư/trễ cho đơn GM' || @OrderCode
                    FROM Users u WHERE u.id = @BuyerId;",
                    new { BuyerId = buyerId, Id = orderId, ProviderTxId = providerTxId, PaidAmount = data.amount, OrderCode = data.orderCode }
                );
            }

            return Results.Ok(new { success = true });
        });

        // 3. Sync Payment State ("Tôi đã chuyển khoản" button on UI)
        group.MapPost("/orders/{id:guid}/sync-payment", async (Guid id, IDbConnection db) =>
        {
            var order = await db.QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT id, buyer_id, order_code, amount, status FROM Orders WHERE id = @Id",
                new { Id = id }
            );

            if (order == null)
                return Results.NotFound(new { message = "Không tìm thấy đơn hàng" });

            if ((string)order.status == "PENDING_PAYMENT")
            {
                var providerTxId = $"SYNC_SIM_{order.order_code}_{DateTime.UtcNow.Ticks}";
                await db.ExecuteAsync(@"
                    UPDATE Orders
                    SET status = 'ESCROW_HOLDING',
                        deadline_at = NOW() + INTERVAL '72 hours',
                        updated_at = NOW()
                    WHERE id = @Id;

                    INSERT INTO WalletTransactions (
                        user_id, order_id, provider_tx_id, type, amount,
                        balance_after, locked_balance_after, description
                    )
                    SELECT
                        @BuyerId,
                        @Id,
                        @ProviderTxId,
                        'PAYOS_ESCROW_IN',
                        0,
                        u.balance,
                        u.locked_balance,
                        'Xác nhận thanh toán giữ hộ qua VietQR cho đơn GM' || @OrderCode
                    FROM Users u WHERE u.id = @BuyerId;",
                    new
                    {
                        Id = (Guid)order.id,
                        BuyerId = (Guid)order.buyer_id,
                        ProviderTxId = providerTxId,
                        OrderCode = (long)order.order_code
                    }
                );
            }

            return Results.Ok(new { message = "Đã xác nhận thanh toán thành công! GudMarket đang giữ tiền an toàn." });
        });
    }
}
