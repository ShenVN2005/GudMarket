using System.Data;
using System.Security.Claims;
using System.Text.Json;
using Dapper;
using Npgsql;

namespace Backend.Features.Reviews;

public record CreateReviewRequest(Guid OrderId, int Rating, string? Comment);

public record PendingReviewOrderDto(
    Guid OrderId,
    long OrderCode,
    Guid ProductId,
    string ProductTitle,
    string? ProductImageUrl,
    long Amount,
    Guid SellerId,
    string SellerName,
    DateTime CompletedAt
);

public record SellerReviewDto(
    Guid Id,
    Guid OrderId,
    long OrderCode,
    Guid ProductId,
    string ProductTitle,
    string? ProductImageUrl,
    Guid SellerId,
    string SellerName,
    Guid ReviewerId,
    string ReviewerName,
    int Rating,
    string Comment,
    DateTime CreatedAt
);

public sealed record MyReviewsResponse(
    List<PendingReviewOrderDto> PendingOrders,
    List<SellerReviewDto> WrittenReviews
);

public sealed record SellerReviewsResponse(
    Guid SellerId,
    double AverageRating,
    int ReviewCount,
    List<SellerReviewDto> Items,
    int Page,
    int PageSize,
    int TotalCount,
    bool HasMore
);

public static class ReviewEndpoints
{
    public static void MapReviewEndpoints(this IEndpointRouteBuilder app)
    {
        var reviewsGroup = app.MapGroup("/api/reviews").WithTags("Reviews");

        // 1. Create a seller review for a completed purchased order
        reviewsGroup.MapPost("/", async (CreateReviewRequest req, ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!TryGetUserId(user, out var userId))
                return Results.Unauthorized();

            if (req.Rating < 1 || req.Rating > 5)
                return Results.BadRequest(new { error = "Số sao đánh giá phải từ 1 đến 5." });

            var trimmedComment = (req.Comment ?? "").Trim();
            if (trimmedComment.Length > 1000)
                return Results.BadRequest(new { error = "Nhận xét không được vượt quá 1000 ký tự." });

            var order = await db.QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT o.id AS Id, o.order_code AS OrderCode, o.product_id AS ProductId,
                         o.buyer_id AS BuyerId, o.seller_id AS SellerId, o.status AS Status,
                         p.title AS ProductTitle, p.image_urls::text AS ProductImageUrlsJson,
                         su.full_name AS SellerName, bu.full_name AS ReviewerName
                  FROM Orders o
                  JOIN Products p ON p.id = o.product_id
                  JOIN Users su ON su.id = o.seller_id
                  JOIN Users bu ON bu.id = o.buyer_id
                  WHERE o.id = @OrderId",
                new { req.OrderId });

            if (order == null)
                return Results.NotFound(new { error = "Không tìm thấy đơn hàng." });

            Guid buyerId = order.buyerid;
            Guid sellerId = order.sellerid;
            string status = order.status;

            if (buyerId != userId)
                return Results.Json(new { error = "Bạn chỉ có thể đánh giá đơn hàng do chính mình mua." }, statusCode: 403);

            if (!string.Equals(status, "COMPLETED", StringComparison.Ordinal))
                return Results.BadRequest(new { error = "Chỉ có thể đánh giá người bán sau khi đơn hàng đã hoàn tất." });

            if (buyerId == sellerId)
                return Results.BadRequest(new { error = "Không thể tự đánh giá chính mình." });

            try
            {
                var inserted = await db.QuerySingleAsync<dynamic>(
                    @"INSERT INTO SellerReviews (order_id, product_id, reviewer_id, seller_id, rating, comment)
                      VALUES (@OrderId, @ProductId, @ReviewerId, @SellerId, @Rating, @Comment)
                      RETURNING id AS Id, created_at AS CreatedAt",
                    new
                    {
                        OrderId = req.OrderId,
                        ProductId = (Guid)order.productid,
                        ReviewerId = userId,
                        SellerId = sellerId,
                        Rating = (short)req.Rating,
                        Comment = trimmedComment
                    });

                var dto = new SellerReviewDto(
                    Id: (Guid)inserted.id,
                    OrderId: req.OrderId,
                    OrderCode: (long)order.ordercode,
                    ProductId: (Guid)order.productid,
                    ProductTitle: (string)order.producttitle,
                    ProductImageUrl: ExtractFirstImageUrl((string?)order.productimageurlsjson),
                    SellerId: sellerId,
                    SellerName: (string)(order.sellername ?? "Thành viên GudMarket"),
                    ReviewerId: userId,
                    ReviewerName: (string)(order.reviewername ?? "Người mua"),
                    Rating: req.Rating,
                    Comment: trimmedComment,
                    CreatedAt: (DateTime)inserted.createdat
                );

                return Results.Created($"/api/reviews/{dto.Id}", dto);
            }
            catch (PostgresException ex) when (ex.SqlState == "23505")
            {
                return Results.Conflict(new { error = "Đơn hàng này đã được bạn đánh giá trước đó." });
            }
        })
        .RequireAuthorization()
        .RequireRateLimiting("write");

        // 2. Get current user's pending completed orders + written reviews
        reviewsGroup.MapGet("/mine", async (ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!TryGetUserId(user, out var userId))
                return Results.Unauthorized();

            var pendingRows = await db.QueryAsync<dynamic>(
                @"SELECT o.id AS OrderId, o.order_code AS OrderCode, o.product_id AS ProductId,
                         p.title AS ProductTitle, p.image_urls::text AS ProductImageUrlsJson,
                         o.amount AS Amount, o.seller_id AS SellerId, u.full_name AS SellerName,
                         COALESCE(o.completed_at, o.updated_at) AS CompletedAt
                  FROM Orders o
                  JOIN Products p ON p.id = o.product_id
                  JOIN Users u ON u.id = o.seller_id
                  LEFT JOIN SellerReviews r ON r.order_id = o.id
                  WHERE o.buyer_id = @UserId
                    AND o.status = 'COMPLETED'
                    AND r.id IS NULL
                  ORDER BY COALESCE(o.completed_at, o.updated_at) DESC",
                new { UserId = userId });

            var pendingOrders = pendingRows.Select(r => new PendingReviewOrderDto(
                OrderId: (Guid)r.orderid,
                OrderCode: (long)r.ordercode,
                ProductId: (Guid)r.productid,
                ProductTitle: (string)r.producttitle,
                ProductImageUrl: ExtractFirstImageUrl((string?)r.productimageurlsjson),
                Amount: (long)r.amount,
                SellerId: (Guid)r.sellerid,
                SellerName: (string)(r.sellername ?? "Thành viên GudMarket"),
                CompletedAt: (DateTime)r.completedat
            )).ToList();

            var writtenRows = await db.QueryAsync<dynamic>(
                @"SELECT r.id AS Id, r.order_id AS OrderId, o.order_code AS OrderCode,
                         r.product_id AS ProductId, p.title AS ProductTitle, p.image_urls::text AS ProductImageUrlsJson,
                         r.seller_id AS SellerId, u.full_name AS SellerName,
                         r.reviewer_id AS ReviewerId, ru.full_name AS ReviewerName,
                         r.rating AS Rating, r.comment AS Comment, r.created_at AS CreatedAt
                  FROM SellerReviews r
                  JOIN Orders o ON o.id = r.order_id
                  JOIN Products p ON p.id = r.product_id
                  JOIN Users u ON u.id = r.seller_id
                  JOIN Users ru ON ru.id = r.reviewer_id
                  WHERE r.reviewer_id = @UserId
                  ORDER BY r.created_at DESC",
                new { UserId = userId });

            var writtenReviews = writtenRows.Select(MapSellerReviewDto).ToList();

            return Results.Ok(new MyReviewsResponse(pendingOrders, writtenReviews));
        })
        .RequireAuthorization();

        // 3. Public endpoint: get reviews & rating summary for a seller
        app.MapGet("/api/sellers/{sellerId:guid}/reviews", async (
            Guid sellerId,
            int? page,
            int? pageSize,
            IDbConnection db) =>
        {
            var resolvedPage = Math.Max(1, page ?? 1);
            var resolvedPageSize = Math.Clamp(pageSize ?? 10, 1, 30);
            var offset = (resolvedPage - 1) * resolvedPageSize;

            var stats = await db.QuerySingleAsync<dynamic>(
                @"SELECT COUNT(*)::int AS ReviewCount,
                         COALESCE(ROUND(AVG(rating)::numeric, 1), 0)::double precision AS AverageRating
                  FROM SellerReviews
                  WHERE seller_id = @SellerId",
                new { SellerId = sellerId });

            int totalCount = (int)stats.reviewcount;
            double averageRating = (double)stats.averagerating;

            var rows = await db.QueryAsync<dynamic>(
                @"SELECT r.id AS Id, r.order_id AS OrderId, o.order_code AS OrderCode,
                         r.product_id AS ProductId, p.title AS ProductTitle, p.image_urls::text AS ProductImageUrlsJson,
                         r.seller_id AS SellerId, u.full_name AS SellerName,
                         r.reviewer_id AS ReviewerId, ru.full_name AS ReviewerName,
                         r.rating AS Rating, r.comment AS Comment, r.created_at AS CreatedAt
                  FROM SellerReviews r
                  JOIN Orders o ON o.id = r.order_id
                  JOIN Products p ON p.id = r.product_id
                  JOIN Users u ON u.id = r.seller_id
                  JOIN Users ru ON ru.id = r.reviewer_id
                  WHERE r.seller_id = @SellerId
                  ORDER BY r.created_at DESC
                  LIMIT @Limit OFFSET @Offset",
                new { SellerId = sellerId, Limit = resolvedPageSize, Offset = offset });

            var items = rows.Select(MapSellerReviewDto).ToList();

            return Results.Ok(new SellerReviewsResponse(
                SellerId: sellerId,
                AverageRating: averageRating,
                ReviewCount: totalCount,
                Items: items,
                Page: resolvedPage,
                PageSize: resolvedPageSize,
                TotalCount: totalCount,
                HasMore: offset + items.Count < totalCount
            ));
        })
        .WithTags("Reviews");
    }

    private static bool TryGetUserId(ClaimsPrincipal user, out Guid userId)
    {
        var raw = user.FindFirstValue(ClaimTypes.NameIdentifier) ?? user.FindFirstValue("sub");
        return Guid.TryParse(raw, out userId);
    }

    private static string? ExtractFirstImageUrl(string? rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson)) return null;
        try
        {
            var urls = JsonSerializer.Deserialize<string[]>(rawJson);
            return urls?.FirstOrDefault(u => !string.IsNullOrWhiteSpace(u));
        }
        catch
        {
            return null;
        }
    }

    private static SellerReviewDto MapSellerReviewDto(dynamic row)
    {
        return new SellerReviewDto(
            Id: (Guid)row.id,
            OrderId: (Guid)row.orderid,
            OrderCode: (long)row.ordercode,
            ProductId: (Guid)row.productid,
            ProductTitle: (string)row.producttitle,
            ProductImageUrl: ExtractFirstImageUrl((string?)row.productimageurlsjson),
            SellerId: (Guid)row.sellerid,
            SellerName: (string)(row.sellername ?? "Thành viên GudMarket"),
            ReviewerId: (Guid)row.reviewerid,
            ReviewerName: (string)(row.reviewername ?? "Người mua"),
            Rating: Convert.ToInt32(row.rating),
            Comment: (string)(row.comment ?? ""),
            CreatedAt: (DateTime)row.createdat
        );
    }
}
