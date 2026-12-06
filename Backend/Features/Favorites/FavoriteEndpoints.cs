using System.Data;
using System.Security.Claims;
using System.Text.Json;
using Dapper;

namespace Backend.Features.Favorites;

public record FavoriteProductDto(
    Guid Id,
    Guid SellerId,
    string SellerName,
    string SellerLocation,
    string Title,
    string Description,
    long Price,
    string[] ImageUrls,
    string Status,
    DateTime CreatedAt,
    DateTime UpdatedAt,
    string Category,
    string Condition,
    DateTime FavoritedAt
);

public sealed record PagedFavoritesResponse(
    List<FavoriteProductDto> Items,
    int Page,
    int PageSize,
    int TotalCount,
    bool HasMore
);

public static class FavoriteEndpoints
{
    public static void MapFavoriteEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/favorites").WithTags("Favorites");

        // 1. Lightweight list of favorited product IDs for current user
        group.MapGet("/ids", async (ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!TryGetUserId(user, out var userId))
                return Results.Unauthorized();

            var ids = (await db.QueryAsync<Guid>(
                @"SELECT f.product_id
                  FROM ProductFavorites f
                  JOIN Products p ON p.id = f.product_id
                  WHERE f.user_id = @UserId
                    AND p.status NOT IN ('HIDDEN', 'REJECTED')
                  ORDER BY f.created_at DESC",
                new { UserId = userId })).ToList();

            return Results.Ok(ids);
        })
        .RequireAuthorization();

        // 2. Paginated list of favorited products for current user
        group.MapGet("/", async (int? page, int? pageSize, ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!TryGetUserId(user, out var userId))
                return Results.Unauthorized();

            var resolvedPage = Math.Max(1, page ?? 1);
            var resolvedPageSize = Math.Clamp(pageSize ?? 24, 1, 60);
            var offset = (resolvedPage - 1) * resolvedPageSize;

            var totalCount = await db.ExecuteScalarAsync<int>(
                @"SELECT COUNT(1)
                  FROM ProductFavorites f
                  JOIN Products p ON p.id = f.product_id
                  WHERE f.user_id = @UserId
                    AND p.status NOT IN ('HIDDEN', 'REJECTED')",
                new { UserId = userId });

            var sql = @"
                SELECT
                    p.id AS Id,
                    p.seller_id AS SellerId,
                    u.full_name AS SellerName,
                    p.location AS SellerLocation,
                    p.title AS Title,
                    p.description AS Description,
                    p.price AS Price,
                    p.image_urls::text AS ImageUrlsJson,
                    p.status AS Status,
                    p.created_at AS CreatedAt,
                    p.updated_at AS UpdatedAt,
                    COALESCE(p.category, 'tech') AS Category,
                    COALESCE(p.condition, 'good') AS Condition,
                    f.created_at AS FavoritedAt
                FROM ProductFavorites f
                JOIN Products p ON p.id = f.product_id
                JOIN Users u ON u.id = p.seller_id
                WHERE f.user_id = @UserId
                  AND p.status NOT IN ('HIDDEN', 'REJECTED')
                ORDER BY f.created_at DESC
                LIMIT @Limit OFFSET @Offset";

            var rows = await db.QueryAsync<dynamic>(sql, new
            {
                UserId = userId,
                Limit = resolvedPageSize,
                Offset = offset
            });

            var items = rows.Select(MapFavoriteProductDto).ToList();
            return Results.Ok(new PagedFavoritesResponse(
                items,
                resolvedPage,
                resolvedPageSize,
                totalCount,
                offset + items.Count < totalCount));
        })
        .RequireAuthorization();

        // 3. Add product to favorites (idempotent)
        group.MapPost("/{productId:guid}", async (Guid productId, ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!TryGetUserId(user, out var userId))
                return Results.Unauthorized();

            var exists = await db.ExecuteScalarAsync<int>(
                @"SELECT COUNT(1)
                  FROM Products
                  WHERE id = @ProductId
                    AND status NOT IN ('HIDDEN', 'REJECTED')",
                new { ProductId = productId });

            if (exists == 0)
                return Results.NotFound(new { error = "Không tìm thấy sản phẩm." });

            await db.ExecuteAsync(
                @"INSERT INTO ProductFavorites (user_id, product_id)
                  VALUES (@UserId, @ProductId)
                  ON CONFLICT (user_id, product_id) DO NOTHING",
                new { UserId = userId, ProductId = productId });

            return Results.Ok(new { productId, favorited = true });
        })
        .RequireAuthorization()
        .RequireRateLimiting("write");

        // 4. Remove product from favorites (idempotent)
        group.MapDelete("/{productId:guid}", async (Guid productId, ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!TryGetUserId(user, out var userId))
                return Results.Unauthorized();

            await db.ExecuteAsync(
                @"DELETE FROM ProductFavorites
                  WHERE user_id = @UserId AND product_id = @ProductId",
                new { UserId = userId, ProductId = productId });

            return Results.Ok(new { productId, favorited = false });
        })
        .RequireAuthorization()
        .RequireRateLimiting("write");
    }

    private static bool TryGetUserId(ClaimsPrincipal user, out Guid userId)
    {
        var raw = user.FindFirstValue(ClaimTypes.NameIdentifier) ?? user.FindFirstValue("sub");
        return Guid.TryParse(raw, out userId);
    }

    private static FavoriteProductDto MapFavoriteProductDto(dynamic row)
    {
        string[] imageUrls = Array.Empty<string>();
        string? rawJson = row.imageurlsjson;
        if (!string.IsNullOrWhiteSpace(rawJson))
        {
            try
            {
                imageUrls = JsonSerializer.Deserialize<string[]>(rawJson) ?? Array.Empty<string>();
            }
            catch
            {
                imageUrls = Array.Empty<string>();
            }
        }

        return new FavoriteProductDto(
            Id: (Guid)row.id,
            SellerId: (Guid)row.sellerid,
            SellerName: (string)(row.sellername ?? "Thành viên GudMarket"),
            SellerLocation: (string)(row.sellerlocation ?? "Toàn quốc"),
            Title: (string)row.title,
            Description: (string)row.description,
            Price: (long)row.price,
            ImageUrls: imageUrls,
            Status: (string)row.status,
            CreatedAt: (DateTime)row.createdat,
            UpdatedAt: (DateTime)row.updatedat,
            Category: (string)(row.category ?? "tech"),
            Condition: (string)(row.condition ?? "good"),
            FavoritedAt: (DateTime)row.favoritedat
        );
    }
}
