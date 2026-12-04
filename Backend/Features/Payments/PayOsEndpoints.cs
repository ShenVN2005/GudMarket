using System.Data;
using System.Security.Claims;
using System.Text.Json;
using Backend.Features.Orders;
using Backend.Infrastructure;
using Dapper;
using Npgsql;

namespace Backend.Features.Payments;

public static class PayOsEndpoints
{
    private static readonly HashSet<string> AlreadyPaidStatuses = new(StringComparer.Ordinal)
    {
        "ESCROW_HOLDING", "SHIPPING", "DELIVERED", "COMPLETED",
        "DISPUTED", "RETURN_PENDING", "RETURNING", "RETURN_DELIVERED", "RETURN_DISPUTED"
    };

    public static void MapPayOsEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/payments").WithTags("Payments");

        // 1. Create VietQR Payment Information (Auth + Ownership required)
        group.MapPost("/orders/{id:guid}/create-payment-link", async (
            Guid id,
            ClaimsPrincipal user,
            IDbConnection db,
            PayOsClient payOsClient) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var callerId))
                return Results.Unauthorized();

            var order = await db.QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT id, order_code, amount, status, buyer_id, seller_id FROM Orders WHERE id = @Id",
                new { Id = id }
            );

            if (order == null)
                return Results.NotFound(new { message = "Không tìm thấy đơn hàng" });

            var buyerId = (Guid)order.buyer_id;
            var sellerId = (Guid)order.seller_id;
            if (callerId != buyerId && callerId != sellerId && !user.IsInRole("ADMIN"))
                return Results.Forbid();

            long orderCode = (long)order.order_code;
            long amount = (long)order.amount;
            var addInfo = $"GM{orderCode}";

            var link = await payOsClient.CreatePaymentLinkAsync(orderCode, amount, addInfo);

            return Results.Ok(new
            {
                orderId = (Guid)order.id,
                orderCode,
                amount,
                bankName = link.BankName,
                accountNumber = link.AccountNumber,
                accountName = link.AccountName,
                description = addInfo,
                qrUrl = link.QrUrl,
                checkoutUrl = link.CheckoutUrl
            });
        })
        .RequireAuthorization();

        // 2. PayOS Webhook Handler (Strict HMAC-SHA256 + Transaction + FOR UPDATE + Idempotency)
        group.MapPost("/webhooks/payos", async (
            JsonElement payload,
            NpgsqlDataSource dataSource,
            IConfiguration config,
            ProductCache productCache) =>
        {
            var checksumKey = config["PayOS:ChecksumKey"];
            if (string.IsNullOrWhiteSpace(checksumKey))
                return Results.Json(new { message = "PayOS webhook chưa được cấu hình" }, statusCode: StatusCodes.Status503ServiceUnavailable);

            if (payload.ValueKind != JsonValueKind.Object || !payload.TryGetProperty("data", out var dataEl) || dataEl.ValueKind != JsonValueKind.Object)
                return Results.Unauthorized();

            var signature = payload.TryGetProperty("signature", out var sigEl) && sigEl.ValueKind == JsonValueKind.String
                ? sigEl.GetString()
                : null;

            if (!PayOsClient.VerifyWebhookSignature(dataEl, signature, checksumKey))
                return Results.Unauthorized();

            if (!dataEl.TryGetProperty("orderCode", out var orderCodeEl) || !orderCodeEl.TryGetInt64(out var orderCode))
                return Results.BadRequest(new { message = "Thiếu orderCode hợp lệ" });

            if (!dataEl.TryGetProperty("amount", out var amountEl) || !amountEl.TryGetInt64(out var paidAmount))
                return Results.BadRequest(new { message = "Thiếu amount hợp lệ" });

            var rawReference = dataEl.TryGetProperty("reference", out var refEl) && refEl.ValueKind == JsonValueKind.String
                ? refEl.GetString()
                : null;
            var reference = string.IsNullOrWhiteSpace(rawReference) ? orderCode.ToString() : rawReference.Trim();
            var providerTxId = $"PAYOS_{orderCode}_{reference}";

            await using var conn = await dataSource.OpenConnectionAsync();
            await using var tx = await conn.BeginTransactionAsync();

            var order = await conn.QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT id, product_id, buyer_id, amount, status FROM Orders WHERE order_code = @OrderCode FOR UPDATE",
                new { OrderCode = orderCode },
                transaction: tx
            );

            if (order == null)
            {
                await tx.CommitAsync();
                return Results.Ok(new { message = "Order not found, ignored" });
            }

            var orderId = (Guid)order.id;
            var productId = (Guid)order.product_id;
            var buyerId = (Guid)order.buyer_id;
            var expectedAmount = (long)order.amount;
            var currentStatus = (string)order.status;

            var existingTx = await conn.QuerySingleOrDefaultAsync<Guid?>(
                "SELECT id FROM WalletTransactions WHERE provider_tx_id = @ProviderTxId",
                new { ProviderTxId = providerTxId },
                transaction: tx
            );

            if (existingTx.HasValue)
            {
                await tx.CommitAsync();
                return Results.Ok(new { message = "Transaction already processed" });
            }

            // Guard against webhook arriving after sync-payment already recorded PAYOS_ESCROW_IN
            if (AlreadyPaidStatuses.Contains(currentStatus) && paidAmount == expectedAmount)
            {
                var existingEscrowTx = await conn.QuerySingleOrDefaultAsync<Guid?>(
                    "SELECT id FROM WalletTransactions WHERE order_id = @OrderId AND type = 'PAYOS_ESCROW_IN'",
                    new { OrderId = orderId },
                    transaction: tx
                );
                if (existingEscrowTx.HasValue)
                {
                    await tx.CommitAsync();
                    return Results.Ok(new { message = "Order already paid" });
                }
            }

            // Case A: Valid on-time payment
            if (currentStatus == "PENDING_PAYMENT" && paidAmount == expectedAmount)
            {
                await conn.ExecuteAsync(@"
                    UPDATE Orders
                    SET status = 'ESCROW_HOLDING',
                        deadline_at = NOW() + INTERVAL '72 hours',
                        updated_at = NOW()
                    WHERE id = @Id;

                    UPDATE Products
                    SET status = 'RESERVED',
                        updated_at = NOW()
                    WHERE id = @ProductId;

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
                        'Thanh toán giữ hộ qua VietQR cho đơn GM' || @OrderCode
                    FROM Users u WHERE u.id = @BuyerId
                    ON CONFLICT DO NOTHING;",
                    new
                    {
                        Id = orderId,
                        ProductId = productId,
                        BuyerId = buyerId,
                        ProviderTxId = providerTxId,
                        Amount = expectedAmount,
                        OrderCode = orderCode
                    },
                    transaction: tx
                );
            }
            // Case B: Late or Overpayment (Order was already expired, cancelled, or mismatched amount)
            else
            {
                await conn.ExecuteAsync(@"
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
                    FROM Users u WHERE u.id = @BuyerId
                    ON CONFLICT (provider_tx_id) DO NOTHING;",
                    new { BuyerId = buyerId, Id = orderId, ProviderTxId = providerTxId, PaidAmount = paidAmount, OrderCode = orderCode },
                    transaction: tx
                );
            }

            await tx.CommitAsync();
            await productCache.InvalidateAsync(productId);
            return Results.Ok(new { success = true });
        });

        // 3. Unified Sync Payment Handler (mapped to both /api/payments/orders/{id}/sync-payment & /api/orders/{id}/sync-payment)
        var handleSyncPayment = async (
            Guid id,
            ClaimsPrincipal user,
            NpgsqlDataSource dataSource,
            PayOsClient payOsClient,
            ProductCache productCache) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var callerId))
                return Results.Unauthorized();

            var preCheck = await dataSource.CreateConnection().QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT id, buyer_id, seller_id, order_code, amount, status FROM Orders WHERE id = @Id",
                new { Id = id }
            );

            if (preCheck == null)
                return Results.NotFound(new { message = "Không tìm thấy đơn hàng" });

            var preBuyerId = (Guid)preCheck.buyer_id;
            var preSellerId = (Guid)preCheck.seller_id;
            if (callerId != preBuyerId && callerId != preSellerId && !user.IsInRole("ADMIN"))
                return Results.Forbid();

            var preStatus = (string)preCheck.status;
            if (preStatus != "PENDING_PAYMENT" && preStatus != "EXPIRED")
            {
                await using var readConn = await dataSource.OpenConnectionAsync();
                var currentDto = await OrderEndpoints.GetOrderDtoAsync(id, readConn);
                return Results.Ok(currentDto);
            }

            long orderCode = (long)preCheck.order_code;
            var statusResult = await payOsClient.CheckPaymentPaidAsync(orderCode);
            if (!statusResult.IsPaid)
            {
                return Results.Json(
                    new { message = statusResult.ErrorMessage ?? "Chưa xác nhận thanh toán" },
                    statusCode: statusResult.ErrorStatusCode);
            }

            await using var conn = await dataSource.OpenConnectionAsync();
            await using var tx = await conn.BeginTransactionAsync();

            var order = await conn.QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT id, product_id, buyer_id, order_code, amount, status FROM Orders WHERE id = @Id FOR UPDATE",
                new { Id = id },
                transaction: tx
            );

            if (order == null)
            {
                await tx.RollbackAsync();
                return Results.NotFound(new { message = "Không tìm thấy đơn hàng" });
            }

            var currentStatus = (string)order.status;
            if (currentStatus != "PENDING_PAYMENT" && currentStatus != "EXPIRED")
            {
                await tx.CommitAsync();
                var currentDto = await OrderEndpoints.GetOrderDtoAsync(id, conn);
                return Results.Ok(currentDto);
            }

            var orderId = (Guid)order.id;
            var productId = (Guid)order.product_id;
            var buyerId = (Guid)order.buyer_id;
            var amount = (long)order.amount;
            var providerTxId = $"PAYOS_SYNC_{orderCode}";

            if (currentStatus == "EXPIRED")
            {
                var prodStatus = await conn.QuerySingleOrDefaultAsync<string?>(
                    "SELECT status FROM Products WHERE id = @ProductId FOR UPDATE",
                    new { ProductId = productId },
                    transaction: tx
                );

                // Product was already bought/hidden by someone else -> credit buyer wallet instead of resurrecting order
                if (prodStatus != "AVAILABLE")
                {
                    var lateTxId = $"PAYOS_SYNC_LATE_{orderCode}";
                    await conn.ExecuteAsync(@"
                        UPDATE Users
                        SET balance = balance + @Amount,
                            updated_at = NOW()
                        WHERE id = @BuyerId
                          AND NOT EXISTS (SELECT 1 FROM WalletTransactions WHERE provider_tx_id = @ProviderTxId);

                        INSERT INTO WalletTransactions (
                            user_id, order_id, provider_tx_id, type, amount,
                            balance_after, locked_balance_after, description
                        )
                        SELECT
                            @BuyerId,
                            @Id,
                            @ProviderTxId,
                            'LATE_OR_OVERPAYMENT_CREDIT',
                            @Amount,
                            u.balance,
                            u.locked_balance,
                            'Hoàn tiền vào ví do đơn GM' || @OrderCode || ' đã hết hạn và sản phẩm không còn khả dụng'
                        FROM Users u WHERE u.id = @BuyerId
                        ON CONFLICT (provider_tx_id) DO NOTHING;",
                        new { BuyerId = buyerId, Id = orderId, ProviderTxId = lateTxId, Amount = amount, OrderCode = orderCode },
                        transaction: tx
                    );

                    await tx.CommitAsync();
                    var expiredDto = await OrderEndpoints.GetOrderDtoAsync(id, conn);
                    return Results.Ok(expiredDto);
                }
            }

            await conn.ExecuteAsync(@"
                UPDATE Orders
                SET status = 'ESCROW_HOLDING',
                    deadline_at = NOW() + INTERVAL '72 hours',
                    updated_at = NOW()
                WHERE id = @Id;

                UPDATE Products
                SET status = 'RESERVED',
                    updated_at = NOW()
                WHERE id = @ProductId;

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
                ON CONFLICT DO NOTHING;",
                new
                {
                    Id = orderId,
                    ProductId = productId,
                    BuyerId = buyerId,
                    ProviderTxId = providerTxId,
                    Amount = amount,
                    OrderCode = orderCode
                },
                transaction: tx
            );

            await tx.CommitAsync();
            await productCache.InvalidateAsync(productId);
            var updated = await OrderEndpoints.GetOrderDtoAsync(id, conn);
            return Results.Ok(updated);
        };

        group.MapPost("/orders/{id:guid}/sync-payment", handleSyncPayment).RequireAuthorization();
        app.MapPost("/api/orders/{id:guid}/sync-payment", handleSyncPayment).WithTags("Orders").RequireAuthorization();
    }
}
