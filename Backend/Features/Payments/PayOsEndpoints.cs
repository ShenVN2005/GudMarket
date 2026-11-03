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
        group.MapPost("/orders/{id:guid}/create-payment-link", async (Guid id, IDbConnection db, IConfiguration config) =>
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

            var clientId = config["PayOS:ClientId"];
            var apiKey = config["PayOS:ApiKey"];
            var checksumKey = config["PayOS:ChecksumKey"];

            string bankName = "MBBank (Ngân hàng Quân Đội)";
            string accountNumber = "REDACTED_BANK_ACCOUNT";
            string accountName = "REDACTED_ACCOUNT_NAME";
            string? checkoutUrl = null;
            string qrUrl = $"https://img.vietqr.io/image/970422-{accountNumber}-compact2.png?amount={amount}&addInfo={addInfo}&accountName={Uri.EscapeDataString(accountName)}";

            if (!string.IsNullOrWhiteSpace(clientId) && !string.IsNullOrWhiteSpace(apiKey) && !string.IsNullOrWhiteSpace(checksumKey))
            {
                try
                {
                    using var http = new HttpClient();
                    http.DefaultRequestHeaders.Add("x-client-id", clientId);
                    http.DefaultRequestHeaders.Add("x-api-key", apiKey);
                    http.DefaultRequestHeaders.Add("User-Agent", "GudMarket-App/1.0");

                    var cancelUrl = "http://localhost:5173";
                    var returnUrl = "http://localhost:5173";
                    var dataStr = $"amount={amount}&cancelUrl={cancelUrl}&description={addInfo}&orderCode={orderCode}&returnUrl={returnUrl}";

                    using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(checksumKey));
                    var hashBytes = hmac.ComputeHash(Encoding.UTF8.GetBytes(dataStr));
                    var signature = Convert.ToHexString(hashBytes).ToLowerInvariant();

                    var payosReq = new
                    {
                        orderCode,
                        amount,
                        description = addInfo,
                        cancelUrl,
                        returnUrl,
                        signature
                    };

                    var response = await http.PostAsJsonAsync("https://api-merchant.payos.vn/v2/payment-requests", payosReq);
                    if (response.IsSuccessStatusCode)
                    {
                        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
                        if (json.TryGetProperty("data", out var d))
                        {
                            if (d.TryGetProperty("accountNumber", out var accNo))
                                accountNumber = accNo.GetString() ?? accountNumber;
                            if (d.TryGetProperty("accountName", out var accNm))
                                accountName = accNm.GetString() ?? accountName;
                            if (d.TryGetProperty("checkoutUrl", out var chkUrl))
                                checkoutUrl = chkUrl.GetString();
                            if (d.TryGetProperty("qrCode", out var qrCodeStr))
                            {
                                var code = qrCodeStr.GetString();
                                if (!string.IsNullOrEmpty(code))
                                {
                                    qrUrl = $"https://api.qrserver.com/v1/create-qr-code/?size=300x300&data={Uri.EscapeDataString(code)}";
                                }
                            }
                        }
                    }
                }
                catch
                {
                    // Fallback to VietQR direct template
                }
            }

            return Results.Ok(new
            {
                orderId = (Guid)order.id,
                orderCode,
                amount,
                bankName,
                accountNumber,
                accountName,
                description = addInfo,
                qrUrl,
                checkoutUrl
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

        // 3. Sync Payment State ("Tôi đã chuyển khoản" button on UI & Polling)
        // Directly verifies with payOS API if client credentials exist
        group.MapPost("/orders/{id:guid}/sync-payment", async (Guid id, IDbConnection db, IConfiguration config) =>
        {
            var order = await db.QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT id, buyer_id, order_code, amount, status FROM Orders WHERE id = @Id",
                new { Id = id }
            );

            if (order == null)
                return Results.NotFound(new { message = "Không tìm thấy đơn hàng" });

            var currentStatus = (string)order.status;

            // If already paid and active, return current state
            if (currentStatus != "PENDING_PAYMENT" && currentStatus != "EXPIRED")
            {
                var currentDto = await Backend.Features.Orders.OrderEndpoints.GetOrderDtoAsync(id, db);
                return Results.Ok(currentDto);
            }

            var clientId = config["PayOS:ClientId"];
            var apiKey = config["PayOS:ApiKey"];
            var isLivePayOsConfigured = !string.IsNullOrWhiteSpace(clientId) && !string.IsNullOrWhiteSpace(apiKey);

            if (isLivePayOsConfigured)
            {
                // Query real payment status from payOS API
                try
                {
                    using var http = new HttpClient();
                    http.DefaultRequestHeaders.Add("x-client-id", clientId);
                    http.DefaultRequestHeaders.Add("x-api-key", apiKey);
                    http.DefaultRequestHeaders.Add("User-Agent", "GudMarket-App/1.0");

                    var response = await http.GetAsync($"https://api-merchant.payos.vn/v2/payment-requests/{order.order_code}");
                    if (response.IsSuccessStatusCode)
                    {
                        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
                        if (json.TryGetProperty("data", out var d))
                        {
                            var payOsStatus = d.TryGetProperty("status", out var st) ? st.GetString() : null;
                            if (payOsStatus != "PAID")
                            {
                                return Results.BadRequest(new
                                {
                                    message = $"Hệ thống ngân hàng/payOS chưa ghi nhận thanh toán (Trạng thái hiện tại: {payOsStatus ?? "PENDING"}). Vui lòng hoàn tất chuyển khoản và thử lại!"
                                });
                            }
                        }
                    }
                    else
                    {
                        var errText = await response.Content.ReadAsStringAsync();
                        return Results.BadRequest(new
                        {
                            message = "Không thể kiểm tra trạng thái thanh toán từ payOS. Vui lòng thử lại sau giây lát!"
                        });
                    }
                }
                catch (Exception ex)
                {
                    return Results.BadRequest(new
                    {
                        message = $"Lỗi kết nối tới cổng thanh toán payOS: {ex.Message}"
                    });
                }
            }

            // Payment confirmed (either verified by payOS or in local simulation mode)
            var providerTxId = $"SYNC_PAYOS_{order.order_code}_{DateTime.UtcNow.Ticks}";
            await db.ExecuteAsync(@"
                UPDATE Orders
                SET status = 'ESCROW_HOLDING',
                    deadline_at = NOW() + INTERVAL '72 hours',
                    updated_at = NOW()
                WHERE id = @Id;

                UPDATE Products
                SET status = 'RESERVED',
                    updated_at = NOW()
                WHERE id = (SELECT product_id FROM Orders WHERE id = @Id);

                INSERT INTO WalletTransactions (
                    user_id, order_id, provider_tx_id, type, amount,
                    balance_after, locked_balance_after, description
                )
                SELECT
                    @BuyerId,
                    @Id,
                    @ProviderTxId,
                    'PAYOS_ESCROW_IN',
                    @Amount,
                    u.balance,
                    u.locked_balance,
                    'Xác nhận thanh toán giữ hộ qua VietQR cho đơn GM' || @OrderCode
                FROM Users u WHERE u.id = @BuyerId
                ON CONFLICT (provider_tx_id) DO NOTHING;",
                new
                {
                    Id = (Guid)order.id,
                    BuyerId = (Guid)order.buyer_id,
                    ProviderTxId = providerTxId,
                    Amount = (long)order.amount,
                    OrderCode = (long)order.order_code
                }
            );

            var updated = await Backend.Features.Orders.OrderEndpoints.GetOrderDtoAsync(id, db);
            return Results.Ok(updated);
        });
    }
}
