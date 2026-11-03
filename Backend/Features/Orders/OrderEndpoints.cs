using System.Data;
using System.Security.Claims;
using System.Text.Json;
using Dapper;

namespace Backend.Features.Orders;

public record CreateOrderRequest(
    string? ProductId,
    string? RecipientName = null,
    string? RecipientPhone = null,
    string? ShippingAddress = null
);
public record ShippingCodeRequest(string TrackingCode);
public record MarkDeliveredRequest(List<string>? EvidenceUrls = null);

public record OrderDto(
    Guid Id,
    long OrderCode,
    Guid ProductId,
    string ProductTitle,
    string? ProductImageUrl,
    Guid BuyerId,
    Guid SellerId,
    string SellerName,
    long Amount,
    long PlatformFee,
    long SellerNetAmount,
    string Status,
    DateTime? DeadlineAt,
    string? ShippingTrackingCode,
    string? ReturnTrackingCode,
    string? DisputeReason,
    string[] BuyerEvidenceUrls,
    string[] SellerEvidenceUrls,
    string? ReturnDisputeReason,
    string[] ReturnSellerEvidenceUrls,
    string? AdminResolutionNote,
    Guid? ResolvedBy,
    DateTime? DeliveredAt,
    DateTime? CompletedAt,
    DateTime CreatedAt,
    DateTime UpdatedAt,
    string? RecipientName = null,
    string? RecipientPhone = null,
    string? ShippingAddress = null
);

public static class OrderEndpoints
{
    public static void MapOrderEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/orders").WithTags("Orders").RequireAuthorization();

        // 1. Create Order with Atomic Product Reservation
        group.MapPost("/", async (CreateOrderRequest req, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var buyerId))
                return Results.Unauthorized();

            if (string.IsNullOrWhiteSpace(req?.ProductId))
                return Results.BadRequest(new { message = "Vui lòng cung cấp mã sản phẩm (productId)" });

            Guid prodGuid;
            var rawId = req.ProductId.Trim();
            if (rawId == "prod-macbook-m1")
                prodGuid = Guid.Parse("d0000000-0000-0000-0000-000000000001");
            else if (rawId == "prod-sofa-felt")
                prodGuid = Guid.Parse("d0000000-0000-0000-0000-000000000002");
            else if (rawId == "prod-sony-a6400")
                prodGuid = Guid.Parse("d0000000-0000-0000-0000-000000000003");
            else if (!Guid.TryParse(rawId, out prodGuid))
                return Results.BadRequest(new { message = "Mã sản phẩm không đúng định dạng UUID. Ví dụ hợp lệ: d0000000-0000-0000-0000-000000000001" });

            // Atomic CTE: Lock & reserve product (prevents race conditions)
            var sql = @"
                WITH reserved_prod AS (
                    UPDATE Products
                    SET status = 'RESERVED', updated_at = NOW()
                    WHERE id = @ProductId
                      AND status = 'AVAILABLE'
                      AND seller_id <> @BuyerId
                    RETURNING id, price, seller_id
                )
                INSERT INTO Orders (
                    product_id, buyer_id, seller_id, amount,
                    platform_fee, seller_net_amount, status, deadline_at,
                    recipient_name, recipient_phone, shipping_address
                )
                SELECT
                    id,
                    @BuyerId,
                    seller_id,
                    price,
                    (price * 500) / 10000, -- 5% sàn giữ tiền
                    price - ((price * 500) / 10000),
                    'PENDING_PAYMENT',
                    NOW() + INTERVAL '15 minutes',
                    @RecipientName,
                    @RecipientPhone,
                    @ShippingAddress
                FROM reserved_prod
                RETURNING id, order_code;";

            var created = await db.QuerySingleOrDefaultAsync<dynamic>(sql, new
            {
                ProductId = prodGuid,
                BuyerId = buyerId,
                RecipientName = string.IsNullOrWhiteSpace(req.RecipientName) ? null : req.RecipientName.Trim(),
                RecipientPhone = string.IsNullOrWhiteSpace(req.RecipientPhone) ? null : req.RecipientPhone.Trim(),
                ShippingAddress = string.IsNullOrWhiteSpace(req.ShippingAddress) ? null : req.ShippingAddress.Trim()
            });

            if (created == null)
                return Results.BadRequest(new { message = "Sản phẩm không còn khả dụng hoặc bạn không thể tự mua đồ của mình" });

            return Results.Ok(new
            {
                id = (Guid)created.id,
                orderCode = (long)created.order_code,
                message = "Tạo đơn hàng giữ chỗ thành công. Vui lòng thanh toán trong 15 phút."
            });
        });

        // 2. Get Orders (with filters for Buyer / Seller)
        group.MapGet("/", async (string? role, string? status, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var currentUserId))
                return Results.Unauthorized();

            var userRole = user.FindFirstValue(ClaimTypes.Role);

            var sql = @"
                SELECT
                    o.id,
                    o.order_code AS OrderCode,
                    o.product_id AS ProductId,
                    p.title AS ProductTitle,
                    p.image_urls::text AS ProductImageUrlsJson,
                    o.buyer_id AS BuyerId,
                    o.seller_id AS SellerId,
                    u_seller.full_name AS SellerName,
                    o.amount AS Amount,
                    o.platform_fee AS PlatformFee,
                    o.seller_net_amount AS SellerNetAmount,
                    o.status AS Status,
                    o.deadline_at AS DeadlineAt,
                    o.shipping_tracking_code AS ShippingTrackingCode,
                    o.return_tracking_code AS ReturnTrackingCode,
                    o.dispute_reason AS DisputeReason,
                    o.buyer_evidence_urls::text AS BuyerEvidenceJson,
                    o.seller_evidence_urls::text AS SellerEvidenceJson,
                    o.return_dispute_reason AS ReturnDisputeReason,
                    o.return_seller_evidence_urls::text AS ReturnSellerEvidenceJson,
                    o.admin_resolution_note AS AdminResolutionNote,
                    o.resolved_by AS ResolvedBy,
                    o.delivered_at AS DeliveredAt,
                    o.completed_at AS CompletedAt,
                    o.created_at AS CreatedAt,
                    o.updated_at AS UpdatedAt,
                    o.recipient_name AS RecipientName,
                    o.recipient_phone AS RecipientPhone,
                    o.shipping_address AS ShippingAddress
                FROM Orders o
                JOIN Products p ON o.product_id = p.id
                JOIN Users u_seller ON o.seller_id = u_seller.id
                WHERE (
                    (@IsAdmin = TRUE)
                    OR (@Role = 'BUY' AND o.buyer_id = @UserId)
                    OR (@Role = 'SELL' AND o.seller_id = @UserId)
                    OR (@Role IS NULL AND (o.buyer_id = @UserId OR o.seller_id = @UserId))
                )
                AND (@Status IS NULL OR @Status = 'ALL' OR o.status = @Status)
                ORDER BY o.created_at DESC;";

            var rows = await db.QueryAsync<dynamic>(sql, new
            {
                UserId = currentUserId,
                IsAdmin = userRole == "ADMIN",
                Role = role?.ToUpperInvariant(),
                Status = status?.ToUpperInvariant()
            });

            var result = rows.Select(r =>
            {
                var pImages = string.IsNullOrEmpty((string)r.productimageurlsjson)
                    ? Array.Empty<string>()
                    : JsonSerializer.Deserialize<string[]>((string)r.productimageurlsjson);

                return new OrderDto(
                    (Guid)r.id,
                    (long)r.ordercode,
                    (Guid)r.productid,
                    (string)r.producttitle,
                    pImages?.FirstOrDefault(),
                    (Guid)r.buyerid,
                    (Guid)r.sellerid,
                    (string)r.sellername,
                    (long)r.amount,
                    (long)r.platformfee,
                    (long)r.sellernetamount,
                    (string)r.status,
                    r.deadlineat != null ? (DateTime?)r.deadlineat : null,
                    r.shippingtrackingcode != null ? (string?)r.shippingtrackingcode : null,
                    r.returntrackingcode != null ? (string?)r.returntrackingcode : null,
                    r.disputereason != null ? (string?)r.disputereason : null,
                    string.IsNullOrEmpty((string)r.buyerevidencejson) ? Array.Empty<string>() : JsonSerializer.Deserialize<string[]>((string)r.buyerevidencejson) ?? Array.Empty<string>(),
                    string.IsNullOrEmpty((string)r.sellerevidencejson) ? Array.Empty<string>() : JsonSerializer.Deserialize<string[]>((string)r.sellerevidencejson) ?? Array.Empty<string>(),
                    r.returndisputereason != null ? (string?)r.returndisputereason : null,
                    string.IsNullOrEmpty((string)r.returnsellerevidencejson) ? Array.Empty<string>() : JsonSerializer.Deserialize<string[]>((string)r.returnsellerevidencejson) ?? Array.Empty<string>(),
                    r.adminresolutionnote != null ? (string?)r.adminresolutionnote : null,
                    r.resolvedby != null ? (Guid?)r.resolvedby : null,
                    r.deliveredat != null ? (DateTime?)r.deliveredat : null,
                    r.completedat != null ? (DateTime?)r.completedat : null,
                    (DateTime)r.createdat,
                    (DateTime)r.updatedat,
                    r.recipientname != null ? (string?)r.recipientname : null,
                    r.recipientphone != null ? (string?)r.recipientphone : null,
                    r.shippingaddress != null ? (string?)r.shippingaddress : null
                );
            });

            return Results.Ok(result);
        });

        // 3. Pay Order with Internal Wallet Balance (Atomic CTE)
        group.MapPost("/{id:guid}/pay-with-wallet", async (Guid id, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var buyerId))
                return Results.Unauthorized();

            var sql = @"
                WITH locked_order AS (
                    SELECT o.id, o.amount, o.order_code
                    FROM Orders o
                    WHERE o.id = @Id
                      AND o.buyer_id = @BuyerId
                      AND o.status = 'PENDING_PAYMENT'
                      AND (o.deadline_at IS NULL OR NOW() < o.deadline_at)
                    FOR UPDATE
                ),
                deducted_user AS (
                    UPDATE Users u
                    SET balance = u.balance - lo.amount,
                        updated_at = NOW()
                    FROM locked_order lo
                    WHERE u.id = @BuyerId
                      AND u.balance >= lo.amount
                    RETURNING u.id, u.balance, u.locked_balance, lo.amount, lo.order_code
                ),
                updated_order AS (
                    UPDATE Orders o
                    SET status = 'ESCROW_HOLDING',
                        deadline_at = NOW() + INTERVAL '72 hours',
                        updated_at = NOW()
                    FROM deducted_user du
                    WHERE o.id = @Id
                    RETURNING o.id
                )
                INSERT INTO WalletTransactions (
                    user_id, order_id, type, amount, balance_after,
                    locked_balance_after, description
                )
                SELECT
                    du.id,
                    @Id,
                    'ORDER_PAYMENT',
                    -du.amount,
                    du.balance,
                    du.locked_balance,
                    'Thanh toán đơn hàng GM' || du.order_code || ' bằng số dư ví'
                FROM deducted_user du
                WHERE EXISTS (SELECT 1 FROM updated_order)
                RETURNING id;";

            var txId = await db.QuerySingleOrDefaultAsync<Guid?>(sql, new { Id = id, BuyerId = buyerId });

            if (!txId.HasValue)
                return Results.BadRequest(new { message = "Số dư ví không đủ hoặc đơn hàng đã quá hạn thanh toán" });

            return Results.Ok(new { message = "Thanh toán thành công! Tiền đang được GudMarket giữ hộ an toàn." });
        });

        // 4. Seller Submits Shipping Tracking Code
        var handleShippingCode = async (Guid id, ShippingCodeRequest req, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var sellerId))
                return Results.Unauthorized();

            if (string.IsNullOrWhiteSpace(req.TrackingCode))
                return Results.BadRequest(new { message = "Vui lòng nhập mã vận đơn hợp lệ" });

            var affected = await db.ExecuteAsync(@"
                UPDATE Orders
                SET status = 'SHIPPING',
                    shipping_tracking_code = @TrackingCode,
                    deadline_at = NOW() + INTERVAL '7 days', -- Tối đa 7 ngày vận chuyển
                    updated_at = NOW()
                WHERE id = @Id
                  AND seller_id = @SellerId
                  AND status = 'ESCROW_HOLDING'",
                new { Id = id, SellerId = sellerId, TrackingCode = req.TrackingCode.Trim() }
            );

            if (affected == 0)
                return Results.BadRequest(new { message = "Đơn hàng không ở trạng thái chờ gửi hàng hoặc bạn không phải người bán" });

            return Results.Ok(new { message = "Đã cập nhật mã vận đơn! Đơn hàng đang trên đường giao." });
        };
        group.MapPost("/{id:guid}/shipping-code", handleShippingCode);
        group.MapPost("/{id:guid}/ship", handleShippingCode);

        // 5. Shipper / Buyer / Seller marks item as Delivered (Starts 48h Inspection Timer)
        // If triggered by Seller, Proof of Delivery (POD) evidence image is required
        group.MapPost("/{id:guid}/confirm-delivered", async (
            Guid id,
            MarkDeliveredRequest? req,
            ClaimsPrincipal user,
            IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            Guid? currentUserId = Guid.TryParse(userIdStr, out var parsedId) ? parsedId : null;

            var order = await db.QuerySingleOrDefaultAsync<dynamic>(
                "SELECT id, buyer_id, seller_id, status FROM Orders WHERE id = @Id",
                new { Id = id }
            );

            if (order == null)
                return Results.NotFound(new { message = "Không tìm thấy đơn hàng" });

            if ((string)order.status != "SHIPPING")
                return Results.BadRequest(new { message = "Đơn hàng không ở trạng thái đang giao" });

            var isSeller = currentUserId.HasValue && (Guid)order.seller_id == currentUserId.Value;

            // Seller MUST provide POD evidence URLs
            if (isSeller && (req?.EvidenceUrls == null || req.EvidenceUrls.Count == 0))
            {
                return Results.BadRequest(new { message = "Người bán cần đính kèm ảnh bằng chứng phát hàng (POD / Tra cứu vận đơn) để xác nhận giao thành công" });
            }

            var evidenceJson = req?.EvidenceUrls != null && req.EvidenceUrls.Count > 0
                ? JsonSerializer.Serialize(req.EvidenceUrls)
                : null;

            if (evidenceJson != null)
            {
                await db.ExecuteAsync(@"
                    UPDATE Orders
                    SET status = 'DELIVERED',
                        delivered_at = NOW(),
                        deadline_at = NOW() + INTERVAL '48 hours', -- 48h kiểm tra hàng
                        seller_evidence_urls = @EvidenceJson::jsonb,
                        updated_at = NOW()
                    WHERE id = @Id",
                    new { Id = id, EvidenceJson = evidenceJson }
                );
            }
            else
            {
                await db.ExecuteAsync(@"
                    UPDATE Orders
                    SET status = 'DELIVERED',
                        delivered_at = NOW(),
                        deadline_at = NOW() + INTERVAL '48 hours',
                        updated_at = NOW()
                    WHERE id = @Id",
                    new { Id = id }
                );
            }

            var updated = await GetOrderDtoAsync(id, db);
            return Results.Ok(updated);
        });

        // 6. Buyer Confirms Item Received & Releases Escrow to Seller (Atomic CTE)
        var handleConfirmReceived = async (Guid id, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var buyerId))
                return Results.Unauthorized();

            // Atomic CTE: Release funds to seller, update product to SOLD, insert ledger tx
            var sql = @"
                WITH claimed_order AS (
                    UPDATE Orders
                    SET status = 'COMPLETED',
                        deadline_at = NULL,
                        completed_at = NOW(),
                        updated_at = NOW()
                    WHERE id = @Id
                      AND buyer_id = @BuyerId
                      AND status = 'DELIVERED'
                    RETURNING id, product_id, seller_id, seller_net_amount, order_code
                ),
                updated_prod AS (
                    UPDATE Products p
                    SET status = 'SOLD', updated_at = NOW()
                    FROM claimed_order co
                    WHERE p.id = co.product_id
                ),
                updated_seller AS (
                    UPDATE Users u
                    SET balance = u.balance + co.seller_net_amount,
                        updated_at = NOW()
                    FROM claimed_order co
                    WHERE u.id = co.seller_id
                    RETURNING u.id, u.balance, u.locked_balance, co.seller_net_amount, co.order_code
                )
                INSERT INTO WalletTransactions (
                    user_id, order_id, type, amount, balance_after,
                    locked_balance_after, description
                )
                SELECT
                    us.id,
                    @Id,
                    'ESCROW_RELEASE',
                    us.seller_net_amount,
                    us.balance,
                    us.locked_balance,
                    'Tiền bán hàng đơn GM' || us.order_code || ' đã hoàn tất'
                FROM updated_seller us
                RETURNING id;";

            var txId = await db.QuerySingleOrDefaultAsync<Guid?>(sql, new { Id = id, BuyerId = buyerId });

            if (!txId.HasValue)
                return Results.BadRequest(new { message = "Đơn hàng không ở trạng thái 48h kiểm tra hoặc bạn không phải người mua" });

            return Results.Ok(new { message = "Giao dịch hoàn tất! Tiền đã được chuyển vào số dư ví của người bán." });
        };
        group.MapPost("/{id:guid}/confirm-received", handleConfirmReceived);
        group.MapPost("/{id:guid}/confirm", handleConfirmReceived);

        // 7. Sync Payment (Confirmed by VietQR payment polling or manual sync)
        // Directly verifies with payOS API if client credentials exist
        var handleSyncPayment = async (Guid id, IDbConnection db, IConfiguration config) =>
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
                var currentDto = await GetOrderDtoAsync(id, db);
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

            var providerTxId = $"SYNC_TX_{order.order_code}_{DateTime.UtcNow.Ticks}";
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

            var updated = await GetOrderDtoAsync(id, db);
            return Results.Ok(updated);
        };

        group.MapPost("/{id:guid}/sync-payment", handleSyncPayment);
    }

    public static async Task<OrderDto?> GetOrderDtoAsync(Guid orderId, IDbConnection db)
    {
        var sql = @"
            SELECT
                o.id,
                o.order_code AS OrderCode,
                o.product_id AS ProductId,
                p.title AS ProductTitle,
                p.image_urls::text AS ProductImageUrlsJson,
                o.buyer_id AS BuyerId,
                o.seller_id AS SellerId,
                u_seller.full_name AS SellerName,
                o.amount AS Amount,
                o.platform_fee AS PlatformFee,
                o.seller_net_amount AS SellerNetAmount,
                o.status AS Status,
                o.deadline_at AS DeadlineAt,
                o.shipping_tracking_code AS ShippingTrackingCode,
                o.return_tracking_code AS ReturnTrackingCode,
                o.dispute_reason AS DisputeReason,
                o.buyer_evidence_urls::text AS BuyerEvidenceJson,
                o.seller_evidence_urls::text AS SellerEvidenceJson,
                o.return_dispute_reason AS ReturnDisputeReason,
                o.return_seller_evidence_urls::text AS ReturnSellerEvidenceJson,
                o.admin_resolution_note AS AdminResolutionNote,
                o.resolved_by AS ResolvedBy,
                o.delivered_at AS DeliveredAt,
                o.completed_at AS CompletedAt,
                o.created_at AS CreatedAt,
                o.updated_at AS UpdatedAt,
                o.recipient_name AS RecipientName,
                o.recipient_phone AS RecipientPhone,
                o.shipping_address AS ShippingAddress
            FROM Orders o
            JOIN Products p ON o.product_id = p.id
            JOIN Users u_seller ON o.seller_id = u_seller.id
            WHERE o.id = @Id;";

        var r = await db.QuerySingleOrDefaultAsync<dynamic>(sql, new { Id = orderId });
        if (r == null) return null;

        var pImages = string.IsNullOrEmpty((string)r.productimageurlsjson)
            ? Array.Empty<string>()
            : System.Text.Json.JsonSerializer.Deserialize<string[]>((string)r.productimageurlsjson);

        return new OrderDto(
            (Guid)r.id,
            (long)r.ordercode,
            (Guid)r.productid,
            (string)r.producttitle,
            pImages?.FirstOrDefault(),
            (Guid)r.buyerid,
            (Guid)r.sellerid,
            (string)r.sellername,
            (long)r.amount,
            (long)r.platformfee,
            (long)r.sellernetamount,
            (string)r.status,
            r.deadlineat != null ? (DateTime?)r.deadlineat : null,
            r.shippingtrackingcode != null ? (string?)r.shippingtrackingcode : null,
            r.returntrackingcode != null ? (string?)r.returntrackingcode : null,
            r.disputereason != null ? (string?)r.disputereason : null,
            string.IsNullOrEmpty((string)r.buyerevidencejson) ? Array.Empty<string>() : System.Text.Json.JsonSerializer.Deserialize<string[]>((string)r.buyerevidencejson) ?? Array.Empty<string>(),
            string.IsNullOrEmpty((string)r.sellerevidencejson) ? Array.Empty<string>() : System.Text.Json.JsonSerializer.Deserialize<string[]>((string)r.sellerevidencejson) ?? Array.Empty<string>(),
            r.returndisputereason != null ? (string?)r.returndisputereason : null,
            string.IsNullOrEmpty((string)r.returnsellerevidencejson) ? Array.Empty<string>() : System.Text.Json.JsonSerializer.Deserialize<string[]>((string)r.returnsellerevidencejson) ?? Array.Empty<string>(),
            r.adminresolutionnote != null ? (string?)r.adminresolutionnote : null,
            r.resolvedby != null ? (Guid?)r.resolvedby : null,
            r.deliveredat != null ? (DateTime?)r.deliveredat : null,
            r.completedat != null ? (DateTime?)r.completedat : null,
            (DateTime)r.createdat,
            (DateTime)r.updatedat,
            r.recipientname != null ? (string?)r.recipientname : null,
            r.recipientphone != null ? (string?)r.recipientphone : null,
            r.shippingaddress != null ? (string?)r.shippingaddress : null
        );
    }
}

