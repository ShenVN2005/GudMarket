using System.Data;
using System.Security.Claims;
using System.Text.Json;
using Backend.Infrastructure;
using Dapper;

namespace Backend.Features.Products;

public record CreateProductRequest(
    string Title,
    string Description,
    long Price,
    string? Location,
    List<string>? ImageUrls,
    string? Category = "tech",
    string? Condition = "good"
);

public record UpdateProductStatusRequest(string Status);
public sealed record PagedProductsResponse(List<ProductDto> Items, int Page, int PageSize, int TotalCount, bool HasMore);

public record ProductDto(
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
    string Category = "tech",
    string Condition = "good"
);

public static class ProductEndpoints
{
    public static void MapProductEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/products").WithTags("Products");

        // 1. Get products list with search, status, category & location filters (paginated + Redis read-through cache)
        group.MapGet("/", async (
            string? search,
            string? status,
            string? category,
            string? location,
            int? page,
            int? pageSize,
            ClaimsPrincipal user,
            IDbConnection db,
            ProductCache productCache) =>
        {
            var resolvedPage = Math.Max(1, page ?? 1);
            var resolvedPageSize = Math.Clamp(pageSize ?? 24, 1, 60);
            var offset = (resolvedPage - 1) * resolvedPageSize;

            var filterStatus = user.IsInRole("ADMIN")
                ? (string.IsNullOrWhiteSpace(status) ? "AVAILABLE" : status)
                : "AVAILABLE";

            var isPublicCacheable = filterStatus == "AVAILABLE";
            string? cacheKey = null;
            if (isPublicCacheable)
            {
                var ver = await productCache.GetCatalogVersionAsync();
                var sKey = search?.Trim().ToLowerInvariant() ?? "";
                var cKey = category?.Trim().ToLowerInvariant() ?? "all";
                var lKey = location?.Trim().ToLowerInvariant() ?? "all";
                cacheKey = $"products:list:v{ver}:p{resolvedPage}:s{resolvedPageSize}:c{cKey}:l{lKey}:q{sKey}";
                var cached = await productCache.GetAsync<PagedProductsResponse>(cacheKey);
                if (cached != null)
                    return Results.Ok(cached);
            }

            var whereClause = @"
                WHERE (@Status IS NULL OR @Status = 'all' OR p.status = @Status)
                  AND (@Search IS NULL OR p.title ILIKE @SearchPattern OR p.description ILIKE @SearchPattern)
                  AND (@Category IS NULL OR @Category = 'all' OR p.category = @Category)
                  AND (@Location IS NULL OR @Location = 'all' OR p.location ILIKE @LocationPattern)";

            var searchPattern = string.IsNullOrWhiteSpace(search) ? null : $"%{search.Trim()}%";
            var locationPattern = string.IsNullOrWhiteSpace(location) || location == "all" ? null : $"%{location.Trim()}%";

            var queryParams = new
            {
                Status = filterStatus,
                Search = search,
                SearchPattern = searchPattern,
                Category = category,
                Location = location,
                LocationPattern = locationPattern,
                Limit = resolvedPageSize,
                Offset = offset
            };

            var totalCount = await db.ExecuteScalarAsync<int>($@"
                SELECT COUNT(1)
                FROM Products p
                {whereClause}", queryParams);

            var sql = $@"
                SELECT
                    p.id,
                    p.seller_id AS SellerId,
                    u.full_name AS SellerName,
                    p.location AS SellerLocation,
                    p.title,
                    p.description,
                    p.price,
                    p.image_urls::text AS ImageUrlsJson,
                    p.status,
                    p.created_at AS CreatedAt,
                    p.updated_at AS UpdatedAt,
                    COALESCE(p.category, 'tech') AS Category,
                    COALESCE(p.condition, 'good') AS Condition
                FROM Products p
                JOIN Users u ON p.seller_id = u.id
                {whereClause}
                ORDER BY p.created_at DESC
                LIMIT @Limit OFFSET @Offset";

            var rows = await db.QueryAsync<dynamic>(sql, queryParams);
            var items = rows.Select(MapProductDto).ToList();
            var response = new PagedProductsResponse(
                items,
                resolvedPage,
                resolvedPageSize,
                totalCount,
                offset + items.Count < totalCount);

            if (isPublicCacheable && cacheKey != null)
                await productCache.SetAsync(cacheKey, response, TimeSpan.FromSeconds(45));

            return Results.Ok(response);
        });

        // 1b. Get current user's own listings (all statuses, paginated)
        group.MapGet("/mine", async (int? page, int? pageSize, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var callerId))
                return Results.Unauthorized();

            var resolvedPage = Math.Max(1, page ?? 1);
            var resolvedPageSize = Math.Clamp(pageSize ?? 24, 1, 60);
            var offset = (resolvedPage - 1) * resolvedPageSize;

            var totalCount = await db.ExecuteScalarAsync<int>(
                "SELECT COUNT(1) FROM Products WHERE seller_id = @CallerId",
                new { CallerId = callerId });

            var sql = @"
                SELECT
                    p.id,
                    p.seller_id AS SellerId,
                    u.full_name AS SellerName,
                    p.location AS SellerLocation,
                    p.title,
                    p.description,
                    p.price,
                    p.image_urls::text AS ImageUrlsJson,
                    p.status,
                    p.created_at AS CreatedAt,
                    p.updated_at AS UpdatedAt,
                    COALESCE(p.category, 'tech') AS Category,
                    COALESCE(p.condition, 'good') AS Condition
                FROM Products p
                JOIN Users u ON p.seller_id = u.id
                WHERE p.seller_id = @CallerId
                ORDER BY p.created_at DESC
                LIMIT @Limit OFFSET @Offset";

            var rows = await db.QueryAsync<dynamic>(sql, new { CallerId = callerId, Limit = resolvedPageSize, Offset = offset });
            var items = rows.Select(MapProductDto).ToList();

            return Results.Ok(new
            {
                items,
                page = resolvedPage,
                pageSize = resolvedPageSize,
                totalCount,
                hasMore = offset + items.Count < totalCount
            });
        })
        .RequireAuthorization();

        // 2. Get single product by id (read-through cache for AVAILABLE)
        group.MapGet("/{id:guid}", async (Guid id, ClaimsPrincipal user, IDbConnection db, ProductCache productCache) =>
        {
            var cached = await productCache.GetAsync<ProductDto>($"product:{id}");
            if (cached != null && cached.Status == "AVAILABLE")
                return Results.Ok(cached);

            var sql = @"
                SELECT
                    p.id,
                    p.seller_id AS SellerId,
                    u.full_name AS SellerName,
                    p.location AS SellerLocation,
                    p.title,
                    p.description,
                    p.price,
                    p.image_urls::text AS ImageUrlsJson,
                    p.status,
                    p.created_at AS CreatedAt,
                    p.updated_at AS UpdatedAt,
                    COALESCE(p.category, 'tech') AS Category,
                    COALESCE(p.condition, 'good') AS Condition
                FROM Products p
                JOIN Users u ON p.seller_id = u.id
                WHERE p.id = @Id";

            var r = await db.QuerySingleOrDefaultAsync<dynamic>(sql, new { Id = id });
            if (r == null) return Results.NotFound(new { message = "Không tìm thấy sản phẩm" });

            var product = MapProductDto(r);
            if (product.Status != "AVAILABLE")
            {
                var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
                var isOwner = Guid.TryParse(userIdStr, out var callerId) && callerId == product.SellerId;
                if (!user.IsInRole("ADMIN") && !isOwner)
                    return Results.NotFound(new { message = "Không tìm thấy sản phẩm" });
            }
            else
            {
                await productCache.SetAsync($"product:{id}", product, TimeSpan.FromSeconds(120));
            }

            return Results.Ok(product);
        });

        // 3. Create product listing
        group.MapPost("/", async (
            CreateProductRequest req,
            ClaimsPrincipal user,
            IDbConnection db,
            IConfiguration config,
            ProductCache productCache) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var sellerId))
                return Results.Unauthorized();

            if (!InputValidator.IsValidLength(req.Title, 5, 200))
                return Results.BadRequest(new { message = "Tiêu đề sản phẩm phải từ 5 đến 200 ký tự" });

            if (!InputValidator.IsValidLength(req.Description, 0, 5000))
                return Results.BadRequest(new { message = "Mô tả sản phẩm tối đa 5000 ký tự" });

            if (!InputValidator.IsValidLength(req.Location, 0, 128))
                return Results.BadRequest(new { message = "Địa điểm tối đa 128 ký tự" });

            if (req.Price < InputValidator.MinPrice || req.Price > InputValidator.MaxPrice)
                return Results.BadRequest(new { message = $"Giá bán phải từ {InputValidator.MinPrice:N0} đ đến {InputValidator.MaxPrice:N0} đ" });

            var category = string.IsNullOrWhiteSpace(req.Category) ? "tech" : req.Category.Trim();
            if (!InputValidator.AllowedCategories.Contains(category))
                return Results.BadRequest(new { message = "Danh mục sản phẩm không hợp lệ" });

            var condition = string.IsNullOrWhiteSpace(req.Condition) ? "good" : req.Condition.Trim();
            if (!InputValidator.AllowedConditions.Contains(condition))
                return Results.BadRequest(new { message = "Tình trạng sản phẩm không hợp lệ" });

            if (!InputValidator.ValidateMediaUrls(req.ImageUrls, config["Frontend:ApiPublicUrl"], out var imgErr))
                return Results.BadRequest(new { message = imgErr });

            var role = user.FindFirstValue(ClaimTypes.Role);
            var initialStatus = role == "ADMIN" ? "AVAILABLE" : "PENDING_APPROVAL";

            var productId = Guid.NewGuid();
            var now = DateTime.UtcNow;
            var location = string.IsNullOrWhiteSpace(req.Location) ? "Toàn quốc" : req.Location.Trim();
            var imagesJson = JsonSerializer.Serialize(req.ImageUrls ?? new List<string>());

            await db.ExecuteAsync(@"
                INSERT INTO Products (id, seller_id, title, description, price, location, category, condition, image_urls, status, created_at, updated_at)
                VALUES (@Id, @SellerId, @Title, @Description, @Price, @Location, @Category, @Condition, @ImagesJson::jsonb, @Status, @Now, @Now)",
                new
                {
                    Id = productId,
                    SellerId = sellerId,
                    Title = req.Title.Trim(),
                    Description = req.Description?.Trim() ?? "",
                    req.Price,
                    Location = location,
                    Category = category,
                    Condition = condition,
                    ImagesJson = imagesJson,
                    Status = initialStatus,
                    Now = now
                }
            );

            var sellerName = user.FindFirstValue(ClaimTypes.Name) ?? "Người bán";
            var createdProduct = new ProductDto(
                productId,
                sellerId,
                sellerName,
                location,
                req.Title.Trim(),
                req.Description?.Trim() ?? "",
                req.Price,
                req.ImageUrls?.ToArray() ?? Array.Empty<string>(),
                initialStatus,
                now,
                now,
                category,
                condition
            );

            await productCache.InvalidateAsync(productId);
            return Results.Created($"/api/products/{productId}", createdProduct);
        })
        .RequireAuthorization()
        .RequireRateLimiting("write");

        // 4. Update status (Approve/Reject by Admin, Hide/Unhide by Seller)
        group.MapPatch("/{id:guid}/status", async (
            Guid id,
            UpdateProductStatusRequest req,
            ClaimsPrincipal user,
            IDbConnection db,
            ProductCache productCache) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var callerId))
                return Results.Unauthorized();

            var role = user.FindFirstValue(ClaimTypes.Role);

            var existing = await db.QuerySingleOrDefaultAsync<dynamic>(
                "SELECT id, seller_id, status FROM Products WHERE id = @Id",
                new { Id = id }
            );

            if (existing == null)
                return Results.NotFound(new { message = "Không tìm thấy sản phẩm" });

            var sellerId = (Guid)existing.seller_id;
            var currentStatus = (string)existing.status;
            var newStatus = req.Status.ToUpperInvariant();

            // Seller controls: can toggle only between AVAILABLE and HIDDEN
            if (role != "ADMIN" && callerId == sellerId)
            {
                if (currentStatus != "AVAILABLE" && currentStatus != "HIDDEN")
                    return Results.BadRequest(new { message = "Chỉ có thể đổi trạng thái khi tin đang bán hoặc đang ẩn" });

                if (newStatus != "AVAILABLE" && newStatus != "HIDDEN")
                    return Results.BadRequest(new { message = "Người bán chỉ có thể chuyển đổi giữa Đang bán và Đang ẩn" });
            }
            // Admin controls: approve or reject
            else if (role == "ADMIN")
            {
                if (newStatus != "AVAILABLE" && newStatus != "REJECTED" && newStatus != "HIDDEN")
                    return Results.BadRequest(new { message = "Trạng thái không hợp lệ cho Admin" });
            }
            else
            {
                return Results.Forbid();
            }

            var now = DateTime.UtcNow;
            await db.ExecuteAsync(
                "UPDATE Products SET status = @Status, updated_at = @Now WHERE id = @Id",
                new { Status = newStatus, Now = now, Id = id }
            );

            await productCache.InvalidateAsync(id);
            return Results.Ok(new { id, status = newStatus, message = "Cập nhật trạng thái thành công" });
        })
        .RequireAuthorization()
        .RequireRateLimiting("write");
    }

    private static ProductDto MapProductDto(dynamic r) => new(
        (Guid)r.id,
        (Guid)r.sellerid,
        (string)r.sellername,
        (string)r.sellerlocation,
        (string)r.title,
        (string)r.description,
        (long)r.price,
        string.IsNullOrEmpty((string)r.imageurlsjson)
            ? Array.Empty<string>()
            : JsonSerializer.Deserialize<string[]>((string)r.imageurlsjson) ?? Array.Empty<string>(),
        (string)r.status,
        (DateTime)r.createdat,
        (DateTime)r.updatedat,
        r.category != null ? (string)r.category : "tech",
        r.condition != null ? (string)r.condition : "good"
    );
}

