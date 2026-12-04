using System.Data;
using System.Security.Claims;
using System.Text.Json;
using Backend.Infrastructure;
using Dapper;

namespace Backend.Features.Disputes;

public record DisputeRequest(string Reason, List<string> EvidenceUrls);
public record ReturnShippingRequest(string ReturnTrackingCode);
public record ResolveDisputeRequest(string Decision, string? Note);
public record PresignUploadRequest(string FileName, string? ContentType, long FileSizeBytes, string? Type = "evidence");

public static class DisputeEndpoints
{
    public static void MapDisputeEndpoints(this IEndpointRouteBuilder app)
    {
        // 1. Evidence & Product File Upload Endpoint
        var handleUpload = async (IFormFile file, string? type, MediaStorageService mediaStorage) =>
        {
            var (result, error) = await mediaStorage.SaveLocalAsync(file, type);
            if (result == null)
                return Results.BadRequest(new { message = error ?? "Tải tệp lên thất bại" });

            return Results.Ok(new { url = result.Url, relativeUrl = result.RelativeUrl });
        };

        app.MapPost("/api/uploads", handleUpload).RequireAuthorization().RequireRateLimiting("upload").DisableAntiforgery().WithTags("Uploads");
        app.MapPost("/api/uploads/evidence", handleUpload).RequireAuthorization().RequireRateLimiting("upload").DisableAntiforgery().WithTags("Uploads");
        app.MapPost("/api/uploads/products", handleUpload).RequireAuthorization().RequireRateLimiting("upload").DisableAntiforgery().WithTags("Uploads");
        app.MapPost("/api/uploads/presign", (PresignUploadRequest req, MediaStorageService mediaStorage) =>
        {
            var (result, error, statusCode) = mediaStorage.TryCreatePresignedPutUrl(req.FileName, req.FileSizeBytes, req.Type);
            if (result == null)
                return Results.Json(new { message = error }, statusCode: statusCode);
            return Results.Ok(result);
        }).RequireAuthorization().RequireRateLimiting("upload").WithTags("Uploads");

        var orderGroup = app.MapGroup("/api/orders").WithTags("Orders");

        // 2. Buyer Files Dispute during 48h Inspection Window
        var handleDispute = async (Guid id, DisputeRequest req, ClaimsPrincipal user, IDbConnection db, IConfiguration config) =>
        {
            var userIdStr = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var buyerId))
                return Results.Unauthorized();

            if (!InputValidator.IsValidLength(req.Reason, 1, 2000))
                return Results.BadRequest(new { message = "Lý do khiếu nại phải từ 1 đến 2000 ký tự" });

            if (!InputValidator.ValidateMediaUrls(req.EvidenceUrls, config["Frontend:ApiPublicUrl"], out var mediaErr))
                return Results.BadRequest(new { message = mediaErr });

            var evidenceJson = JsonSerializer.Serialize(req.EvidenceUrls ?? new List<string>());

            var rows = await db.ExecuteAsync(@"
                UPDATE Orders
                SET status = 'DISPUTED',
                    deadline_at = NULL,
                    dispute_reason = @Reason,
                    buyer_evidence_urls = @EvidenceUrls::jsonb,
                    updated_at = NOW()
                WHERE id = @Id
                  AND buyer_id = @BuyerId
                  AND status = 'DELIVERED'
                  AND (deadline_at IS NULL OR NOW() < deadline_at);",
                new { Id = id, BuyerId = buyerId, Reason = req.Reason.Trim(), EvidenceUrls = evidenceJson }
            );

            if (rows == 0)
                return Results.BadRequest(new { message = "Không thể gửi khiếu nại (đơn chưa giao hoặc đã quá 48 giờ kiểm tra)" });

            return Results.Ok(new { message = "Đã gửi khiếu nại thành công. Tiền tiếp tục được giữ an toàn để GudMarket giải quyết." });
        };
        orderGroup.MapPost("/{id:guid}/disputes", handleDispute).RequireAuthorization();
        orderGroup.MapPost("/{id:guid}/dispute", handleDispute).RequireAuthorization();

        // 3. Buyer Submits Return Tracking Code
        var handleReturnShip = async (Guid id, ReturnShippingRequest req, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var buyerId))
                return Results.Unauthorized();

            if (!InputValidator.IsValidLength(req.ReturnTrackingCode, 1, 128))
                return Results.BadRequest(new { message = "Mã vận đơn trả hàng không hợp lệ (tối đa 128 ký tự)" });

            var rows = await db.ExecuteAsync(@"
                UPDATE Orders
                SET status = 'RETURNING',
                    return_tracking_code = @ReturnTrackingCode,
                    deadline_at = NOW() + INTERVAL '168 hours',
                    updated_at = NOW()
                WHERE id = @Id
                  AND buyer_id = @BuyerId
                  AND status = 'RETURN_PENDING';",
                new { Id = id, BuyerId = buyerId, ReturnTrackingCode = req.ReturnTrackingCode.Trim() }
            );

            if (rows == 0)
                return Results.BadRequest(new { message = "Đơn hàng không ở trạng thái chờ gửi trả hàng" });

            return Results.Ok(new { message = "Đã cập nhật mã vận đơn trả hàng. GudMarket sẽ theo dõi lộ trình trả kiện." });
        };
        orderGroup.MapPost("/{id:guid}/return-ship", handleReturnShip).RequireAuthorization();
        orderGroup.MapPost("/{id:guid}/return-shipping", handleReturnShip).RequireAuthorization();

        // 4. Return Package Delivered to Seller (Admin or Seller only)
        orderGroup.MapPost("/{id:guid}/return-delivered", async (Guid id, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var callerId))
                return Results.Unauthorized();

            var order = await db.QuerySingleOrDefaultAsync<dynamic>(
                "SELECT id, seller_id, status FROM Orders WHERE id = @Id;",
                new { Id = id }
            );
            if (order == null)
                return Results.NotFound(new { message = "Không tìm thấy đơn hàng" });

            if (!user.IsInRole("ADMIN") && (Guid)order.seller_id != callerId)
                return Results.Forbid();

            var rows = await db.ExecuteAsync(@"
                UPDATE Orders
                SET status = 'RETURN_DELIVERED',
                    deadline_at = NOW() + INTERVAL '48 hours',
                    updated_at = NOW()
                WHERE id = @Id AND status = 'RETURNING';",
                new { Id = id }
            );

            if (rows == 0)
                return Results.BadRequest(new { message = "Đơn không ở trạng thái đang trả hàng" });

            return Results.Ok(new { message = "Hàng trả đã đến người bán. Người bán có 48 giờ kiểm tra kiện hàng." });
        }).RequireAuthorization();

        // 5. Seller Confirms Return Received & Item OK -> 100% Refund Buyer
        orderGroup.MapPost("/{id:guid}/return-confirm", async (Guid id, ClaimsPrincipal user, IDbConnection db, ProductCache productCache) =>
        {
            var userIdStr = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var sellerId))
                return Results.Unauthorized();

            var refundSql = @"
                WITH claimed AS (
                    SELECT id, product_id, buyer_id, amount
                    FROM Orders
                    WHERE id = @Id AND seller_id = @SellerId AND status = 'RETURN_DELIVERED'
                    FOR UPDATE
                ),
                updated_order AS (
                    UPDATE Orders o
                    SET status = 'CLOSED_REFUNDED', deadline_at = NULL, completed_at = NOW(), updated_at = NOW()
                    FROM claimed c WHERE o.id = c.id
                    RETURNING o.id, o.product_id, o.buyer_id, o.amount
                ),
                updated_product AS (
                    UPDATE Products p
                    SET status = 'AVAILABLE', updated_at = NOW()
                    FROM updated_order u WHERE p.id = u.product_id
                ),
                updated_buyer AS (
                    UPDATE Users u
                    SET balance = u.balance + o.amount, updated_at = NOW()
                    FROM updated_order o WHERE u.id = o.buyer_id
                    RETURNING u.id, u.balance, u.locked_balance
                )
                INSERT INTO WalletTransactions (
                    user_id, order_id, type, amount, balance_after, locked_balance_after, description
                )
                SELECT
                    o.buyer_id, o.id, 'ESCROW_REFUND', o.amount, u.balance, u.locked_balance,
                    'Hoàn tiền 100% sau khi người bán nhận lại hàng trả thành công'
                FROM updated_order o JOIN updated_buyer u ON u.id = o.buyer_id;";

            var affected = await db.ExecuteAsync(refundSql, new { Id = id, SellerId = sellerId });
            if (affected == 0)
                return Results.BadRequest(new { message = "Không thể xác nhận (đơn không ở trạng thái hàng trả đã giao hoặc bạn không phải người bán)" });

            await productCache.InvalidateAsync();
            return Results.Ok(new { message = "Đã xác nhận nhận lại hàng. Tiền đã được hoàn lại 100% vào ví người mua." });
        }).RequireAuthorization();

        // 6. Seller Disputes Returned Item (Damaged/Swapped)
        orderGroup.MapPost("/{id:guid}/return-dispute", async (Guid id, DisputeRequest req, ClaimsPrincipal user, IDbConnection db, IConfiguration config) =>
        {
            var userIdStr = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var sellerId))
                return Results.Unauthorized();

            if (!InputValidator.IsValidLength(req.Reason, 1, 2000))
                return Results.BadRequest(new { message = "Lý do khiếu nại hàng trả phải từ 1 đến 2000 ký tự" });

            if (!InputValidator.ValidateMediaUrls(req.EvidenceUrls, config["Frontend:ApiPublicUrl"], out var mediaErr))
                return Results.BadRequest(new { message = mediaErr });

            var evidenceJson = JsonSerializer.Serialize(req.EvidenceUrls ?? new List<string>());

            var rows = await db.ExecuteAsync(@"
                UPDATE Orders
                SET status = 'RETURN_DISPUTED',
                    deadline_at = NULL,
                    return_dispute_reason = @Reason,
                    return_seller_evidence_urls = @EvidenceUrls::jsonb,
                    updated_at = NOW()
                WHERE id = @Id
                  AND seller_id = @SellerId
                  AND status = 'RETURN_DELIVERED'
                  AND (deadline_at IS NULL OR NOW() < deadline_at);",
                new { Id = id, SellerId = sellerId, Reason = req.Reason.Trim(), EvidenceUrls = evidenceJson }
            );

            if (rows == 0)
                return Results.BadRequest(new { message = "Không thể khiếu nại hàng trả (đơn chưa giao trả hoặc đã hết 48h kiểm tra)" });

            return Results.Ok(new { message = "Đã ghi nhận khiếu nại hàng trả. Ban quản trị GudMarket sẽ can thiệp phân xử." });
        }).RequireAuthorization();

        // 7. Admin Dispute Resolution (3 Rulings)
        var handleResolve = async (Guid id, ResolveDisputeRequest req, ClaimsPrincipal user, IDbConnection db, ProductCache productCache) =>
        {
            if (!user.IsInRole("ADMIN"))
                return Results.Forbid();

            var adminIdStr = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            var adminId = Guid.TryParse(adminIdStr, out var aId) ? aId : (Guid?)null;

            var decision = req.Decision?.ToUpperInvariant();
            if (decision == "PAY_SELLER") decision = "RELEASE_SELLER";

            if (!InputValidator.IsValidLength(req.Note, 0, 2000))
                return Results.BadRequest(new { message = "Ghi chú phán quyết tối đa 2000 ký tự" });

            if (decision != "RELEASE_SELLER" && decision != "REFUND_BUYER" && decision != "REQUIRE_RETURN")
                return Results.BadRequest(new { message = "Quyết định không hợp lệ (RELEASE_SELLER/PAY_SELLER, REFUND_BUYER, REQUIRE_RETURN)" });

            if (decision == "RELEASE_SELLER")
            {
                var sql = @"
                    WITH claimed AS (
                        SELECT id, product_id, seller_id, seller_net_amount
                        FROM Orders
                        WHERE id = @Id AND status IN ('DISPUTED', 'RETURN_DISPUTED')
                        FOR UPDATE
                    ),
                    updated_order AS (
                        UPDATE Orders o
                        SET status = 'COMPLETED', deadline_at = NULL, completed_at = NOW(),
                            admin_resolution_note = @Note, resolved_by = @AdminId, updated_at = NOW()
                        FROM claimed c WHERE o.id = c.id
                        RETURNING o.id, o.product_id, o.seller_id, o.seller_net_amount
                    ),
                    updated_product AS (
                        UPDATE Products p
                        SET status = 'SOLD', updated_at = NOW()
                        FROM updated_order u WHERE p.id = u.product_id
                    ),
                    updated_seller AS (
                        UPDATE Users u
                        SET balance = u.balance + o.seller_net_amount, updated_at = NOW()
                        FROM updated_order o WHERE u.id = o.seller_id
                        RETURNING u.id, u.balance, u.locked_balance
                    )
                    INSERT INTO WalletTransactions (
                        user_id, order_id, type, amount, balance_after, locked_balance_after, description
                    )
                    SELECT
                        o.seller_id, o.id, 'ESCROW_RELEASE', o.seller_net_amount, u.balance, u.locked_balance,
                        'Phán quyết Admin: Chuyển tiền cho người bán'
                    FROM updated_order o JOIN updated_seller u ON u.id = o.seller_id;";

                var affected = await db.ExecuteAsync(sql, new { Id = id, req.Note, AdminId = adminId });
                if (affected == 0)
                    return Results.BadRequest(new { message = "Đơn không ở trạng thái tranh chấp hợp lệ" });

                await productCache.InvalidateAsync();
                return Results.Ok(new { message = "Đã phán quyết: Chuyển tiền thành công vào ví người bán." });
            }
            else if (decision == "REFUND_BUYER")
            {
                var sql = @"
                    WITH claimed AS (
                        SELECT id, product_id, buyer_id, amount
                        FROM Orders
                        WHERE id = @Id AND status IN ('DISPUTED', 'RETURN_DISPUTED')
                        FOR UPDATE
                    ),
                    updated_order AS (
                        UPDATE Orders o
                        SET status = 'CLOSED_REFUNDED', deadline_at = NULL, completed_at = NOW(),
                            admin_resolution_note = @Note, resolved_by = @AdminId, updated_at = NOW()
                        FROM claimed c WHERE o.id = c.id
                        RETURNING o.id, o.product_id, o.buyer_id, o.amount
                    ),
                    updated_product AS (
                        UPDATE Products p
                        SET status = 'AVAILABLE', updated_at = NOW()
                        FROM updated_order u WHERE p.id = u.product_id
                    ),
                    updated_buyer AS (
                        UPDATE Users u
                        SET balance = u.balance + o.amount, updated_at = NOW()
                        FROM updated_order o WHERE u.id = o.buyer_id
                        RETURNING u.id, u.balance, u.locked_balance
                    )
                    INSERT INTO WalletTransactions (
                        user_id, order_id, type, amount, balance_after, locked_balance_after, description
                    )
                    SELECT
                        o.buyer_id, o.id, 'ESCROW_REFUND', o.amount, u.balance, u.locked_balance,
                        'Phán quyết Admin: Hoàn 100% tiền vào ví người mua'
                    FROM updated_order o JOIN updated_buyer u ON u.id = o.buyer_id;";

                var affected = await db.ExecuteAsync(sql, new { Id = id, req.Note, AdminId = adminId });
                if (affected == 0)
                    return Results.BadRequest(new { message = "Đơn không ở trạng thái tranh chấp hợp lệ" });

                await productCache.InvalidateAsync();
                return Results.Ok(new { message = "Đã phán quyết: Hoàn tiền 100% thành công vào ví người mua." });
            }
            else // REQUIRE_RETURN
            {
                var rows = await db.ExecuteAsync(@"
                    UPDATE Orders
                    SET status = 'RETURN_PENDING',
                        deadline_at = NOW() + INTERVAL '72 hours',
                        admin_resolution_note = @Note,
                        resolved_by = @AdminId,
                        updated_at = NOW()
                    WHERE id = @Id AND status = 'DISPUTED';",
                    new { Id = id, req.Note, AdminId = adminId }
                );

                if (rows == 0)
                    return Results.BadRequest(new { message = "Đơn không ở trạng thái khiếu nại" });

                return Results.Ok(new { message = "Đã phán quyết: Yêu cầu người mua gửi trả hàng trong 72 giờ." });
            }
        };

        orderGroup.MapPost("/{id:guid}/resolve-dispute", handleResolve).RequireAuthorization();
        app.MapPost("/api/admin/disputes/{id:guid}/resolve", handleResolve).RequireAuthorization().WithTags("Admin");

        // 8. Admin List Disputed Orders
        app.MapGet("/api/admin/disputes", async (ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!user.IsInRole("ADMIN"))
                return Results.Forbid();

            var disputes = await db.QueryAsync<dynamic>(@"
                SELECT
                    o.id,
                    o.order_code,
                    o.product_id,
                    p.title AS product_title,
                    p.image_urls AS product_images,
                    o.amount,
                    o.platform_fee,
                    o.seller_net_amount,
                    o.status,
                    o.buyer_id,
                    ub.full_name AS buyer_name,
                    ub.email AS buyer_email,
                    o.seller_id,
                    us.full_name AS seller_name,
                    us.email AS seller_email,
                    o.dispute_reason,
                    o.buyer_evidence_urls,
                    o.return_tracking_code,
                    o.return_dispute_reason,
                    o.return_seller_evidence_urls,
                    o.admin_resolution_note,
                    o.created_at,
                    o.updated_at
                FROM Orders o
                JOIN Products p ON p.id = o.product_id
                JOIN Users ub ON ub.id = o.buyer_id
                JOIN Users us ON us.id = o.seller_id
                WHERE o.status IN ('DISPUTED', 'RETURN_DISPUTED')
                ORDER BY o.updated_at DESC;"
            );

            return Results.Ok(disputes);
        }).RequireAuthorization().WithTags("Admin");
    }
}

