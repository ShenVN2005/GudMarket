using System.Data;
using System.Security.Claims;
using System.Text.Json;
using Backend.Infrastructure;
using Dapper;
using Microsoft.AspNetCore.SignalR;

namespace Backend.Features.Chat;

public record StartConversationRequest(Guid ProductId);
public record SendMessageRequest(string? Content, string? ImageUrl);

public record ConversationDto(
    Guid Id,
    Guid ProductId,
    string ProductTitle,
    long ProductPrice,
    string? ProductImageUrl,
    string ProductStatus,
    Guid BuyerId,
    string BuyerName,
    Guid SellerId,
    string SellerName,
    Guid OtherUserId,
    string OtherUserName,
    string? LastMessagePreview,
    DateTime LastMessageAt,
    int UnreadCount,
    Guid? ActiveOrderId,
    string? ActiveOrderStatus
);

public record ChatMessageDto(
    Guid Id,
    Guid ConversationId,
    Guid SenderId,
    string Content,
    string? ImageUrl,
    DateTime? ReadAt,
    DateTime CreatedAt
);

public static class ChatEndpoints
{
    public static void MapChatEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/chat").WithTags("Chat").RequireAuthorization();

        // 1. Start or get existing 1-1 conversation for a product (Buyer <-> Seller)
        group.MapPost("/conversations", async (StartConversationRequest req, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (!Guid.TryParse(userIdStr, out var callerId))
                return Results.Unauthorized();

            if (req.ProductId == Guid.Empty)
                return Results.BadRequest(new { message = "Mã sản phẩm không hợp lệ" });

            var product = await db.QuerySingleOrDefaultAsync<dynamic>(
                "SELECT id, seller_id, status FROM Products WHERE id = @Id",
                new { Id = req.ProductId });

            if (product == null)
                return Results.NotFound(new { message = "Không tìm thấy sản phẩm" });

            var sellerId = (Guid)product.seller_id;
            if (sellerId == callerId)
                return Results.BadRequest(new { message = "Bạn không thể tự nhắn tin cho tin đăng của chính mình" });

            await db.ExecuteAsync(@"
                INSERT INTO Conversations (product_id, buyer_id, seller_id)
                VALUES (@ProductId, @BuyerId, @SellerId)
                ON CONFLICT (product_id, buyer_id) DO NOTHING;",
                new { ProductId = req.ProductId, BuyerId = callerId, SellerId = sellerId });

            var conv = await GetConversationByProductAndBuyerAsync(req.ProductId, callerId, callerId, db);
            return conv == null
                ? Results.NotFound(new { message = "Không thể khởi tạo cuộc trò chuyện" })
                : Results.Ok(conv);
        }).RequireRateLimiting("write");

        // 2. List caller's conversations ordered by latest activity
        group.MapGet("/conversations", async (ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (!Guid.TryParse(userIdStr, out var callerId))
                return Results.Unauthorized();

            var rows = await db.QueryAsync<dynamic>(
                ConversationSelectSql + @"
                WHERE c.buyer_id = @CallerId OR c.seller_id = @CallerId
                ORDER BY c.last_message_at DESC
                LIMIT 100;",
                new { CallerId = callerId });

            return Results.Ok(rows.Select(r => MapConversation(r, callerId)).ToList());
        });

        // 3. Get messages in a conversation (newest window ordered ascending for display)
        group.MapGet("/conversations/{id:guid}/messages", async (
            Guid id,
            DateTime? before,
            int? limit,
            ClaimsPrincipal user,
            IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (!Guid.TryParse(userIdStr, out var callerId))
                return Results.Unauthorized();

            var conv = await db.QuerySingleOrDefaultAsync<ConversationMembers>(
                "SELECT buyer_id, seller_id FROM Conversations WHERE id = @Id",
                new { Id = id });

            if (conv == null)
                return Results.NotFound(new { message = "Không tìm thấy cuộc trò chuyện" });

            if (conv.BuyerId != callerId && conv.SellerId != callerId)
                return Results.Forbid();

            var pageLimit = Math.Clamp(limit ?? 50, 1, 100);
            var sql = before.HasValue
                ? @"SELECT id, conversation_id, sender_id, content, image_url, read_at, created_at
                    FROM Messages
                    WHERE conversation_id = @ConversationId AND created_at < @Before
                    ORDER BY created_at DESC
                    LIMIT @LimitPlusOne;"
                : @"SELECT id, conversation_id, sender_id, content, image_url, read_at, created_at
                    FROM Messages
                    WHERE conversation_id = @ConversationId
                    ORDER BY created_at DESC
                    LIMIT @LimitPlusOne;";
            var rows = (await db.QueryAsync<dynamic>(
                sql,
                new { ConversationId = id, Before = before, LimitPlusOne = pageLimit + 1 })).ToList();

            var hasMore = rows.Count > pageLimit;
            var items = rows
                .Take(pageLimit)
                .Reverse()
                .Select(r => new ChatMessageDto(
                    (Guid)r.id,
                    (Guid)r.conversation_id,
                    (Guid)r.sender_id,
                    (string)r.content,
                    (string?)r.image_url,
                    r.read_at != null ? (DateTime?)r.read_at : null,
                    (DateTime)r.created_at))
                .ToList();

            return Results.Ok(new { items, hasMore });
        });

        // 4. Send message (text and/or image) + broadcast realtime via SignalR
        group.MapPost("/conversations/{id:guid}/messages", async (
            Guid id,
            SendMessageRequest req,
            ClaimsPrincipal user,
            IDbConnection db,
            IConfiguration config,
            IHubContext<ChatHub> hub) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (!Guid.TryParse(userIdStr, out var callerId))
                return Results.Unauthorized();

            var conv = await db.QuerySingleOrDefaultAsync<ConversationMembers>(
                "SELECT buyer_id, seller_id FROM Conversations WHERE id = @Id",
                new { Id = id });

            if (conv == null)
                return Results.NotFound(new { message = "Không tìm thấy cuộc trò chuyện" });

            if (conv.BuyerId != callerId && conv.SellerId != callerId)
                return Results.Forbid();

            var trimmedContent = req.Content?.Trim() ?? string.Empty;
            var trimmedImage = string.IsNullOrWhiteSpace(req.ImageUrl) ? null : req.ImageUrl.Trim();

            if (trimmedContent.Length == 0 && trimmedImage == null)
                return Results.BadRequest(new { message = "Vui lòng nhập nội dung hoặc chọn ảnh để gửi" });

            if (trimmedContent.Length > 2000)
                return Results.BadRequest(new { message = "Tin nhắn tối đa 2000 ký tự" });

            if (trimmedImage != null && !InputValidator.IsValidMediaUrl(trimmedImage, config["Frontend:ApiPublicUrl"]))
                return Results.BadRequest(new { message = "URL hình ảnh không hợp lệ" });

            var messageId = Guid.NewGuid();
            var now = DateTime.UtcNow;

            await db.ExecuteAsync(@"
                INSERT INTO Messages (id, conversation_id, sender_id, content, image_url, created_at)
                VALUES (@Id, @ConversationId, @SenderId, @Content, @ImageUrl, @Now);

                UPDATE Conversations
                SET last_message_at = @Now
                WHERE id = @ConversationId;",
                new
                {
                    Id = messageId,
                    ConversationId = id,
                    SenderId = callerId,
                    Content = trimmedContent,
                    ImageUrl = trimmedImage,
                    Now = now
                });

            var dto = new ChatMessageDto(messageId, id, callerId, trimmedContent, trimmedImage, null, now);

            await hub.Clients
                .Groups(ChatHub.UserGroup(conv.BuyerId), ChatHub.UserGroup(conv.SellerId))
                .SendAsync("ReceiveMessage", dto);

            return Results.Created($"/api/chat/conversations/{id}/messages", dto);
        }).RequireRateLimiting("chat");

        // 5. Mark messages in conversation as read
        group.MapPost("/conversations/{id:guid}/read", async (
            Guid id,
            ClaimsPrincipal user,
            IDbConnection db,
            IHubContext<ChatHub> hub) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (!Guid.TryParse(userIdStr, out var callerId))
                return Results.Unauthorized();

            var conv = await db.QuerySingleOrDefaultAsync<ConversationMembers>(
                "SELECT buyer_id, seller_id FROM Conversations WHERE id = @Id",
                new { Id = id });

            if (conv == null)
                return Results.NotFound(new { message = "Không tìm thấy cuộc trò chuyện" });

            if (conv.BuyerId != callerId && conv.SellerId != callerId)
                return Results.Forbid();

            var readAt = DateTime.UtcNow;
            var markedCount = await db.ExecuteScalarAsync<int>(@"
                WITH updated AS (
                    UPDATE Messages
                    SET read_at = @ReadAt
                    WHERE conversation_id = @ConversationId
                      AND sender_id <> @CallerId
                      AND read_at IS NULL
                    RETURNING id
                )
                SELECT COUNT(*) FROM updated;",
                new { ConversationId = id, CallerId = callerId, ReadAt = readAt });

            if (markedCount > 0)
            {
                var otherUserId = conv.BuyerId == callerId ? conv.SellerId : conv.BuyerId;
                await hub.Clients.Group(ChatHub.UserGroup(otherUserId)).SendAsync("MessagesRead", new
                {
                    conversationId = id,
                    readerId = callerId,
                    readAt
                });
            }

            return Results.Ok(new { markedCount });
        });
    }

    private const string ConversationSelectSql = @"
        SELECT
            c.id,
            c.product_id AS ProductId,
            p.title AS ProductTitle,
            p.price AS ProductPrice,
            p.image_urls::text AS ProductImageUrlsJson,
            p.status AS ProductStatus,
            c.buyer_id AS BuyerId,
            ub.full_name AS BuyerName,
            c.seller_id AS SellerId,
            us.full_name AS SellerName,
            c.last_message_at AS LastMessageAt,
            lm.content AS LastMessageContent,
            lm.image_url AS LastMessageImageUrl,
            COALESCE(uc.unread_count, 0)::int AS UnreadCount,
            ao.id AS ActiveOrderId,
            ao.status AS ActiveOrderStatus
        FROM Conversations c
        JOIN Products p ON p.id = c.product_id
        JOIN Users ub ON ub.id = c.buyer_id
        JOIN Users us ON us.id = c.seller_id
        LEFT JOIN LATERAL (
            SELECT m.content, m.image_url
            FROM Messages m
            WHERE m.conversation_id = c.id
            ORDER BY m.created_at DESC
            LIMIT 1
        ) lm ON TRUE
        LEFT JOIN LATERAL (
            SELECT COUNT(*) AS unread_count
            FROM Messages m
            WHERE m.conversation_id = c.id
              AND m.sender_id <> @CallerId
              AND m.read_at IS NULL
        ) uc ON TRUE
        LEFT JOIN LATERAL (
            SELECT o.id, o.status
            FROM Orders o
            WHERE o.product_id = c.product_id
              AND o.buyer_id = c.buyer_id
              AND o.status NOT IN ('CANCELLED', 'EXPIRED')
            ORDER BY o.created_at DESC
            LIMIT 1
        ) ao ON TRUE";

    private static async Task<ConversationDto?> GetConversationByProductAndBuyerAsync(
        Guid productId,
        Guid buyerId,
        Guid callerId,
        IDbConnection db)
    {
        var row = await db.QuerySingleOrDefaultAsync<dynamic>(
            ConversationSelectSql + " WHERE c.product_id = @ProductId AND c.buyer_id = @BuyerId;",
            new { ProductId = productId, BuyerId = buyerId, CallerId = callerId });

        return row == null ? null : MapConversation(row, callerId);
    }

    private static ConversationDto MapConversation(dynamic r, Guid callerId)
    {
        var buyerId = (Guid)r.buyerid;
        var sellerId = (Guid)r.sellerid;
        var isBuyer = callerId == buyerId;

        var pImages = string.IsNullOrEmpty((string?)r.productimageurlsjson)
            ? Array.Empty<string>()
            : JsonSerializer.Deserialize<string[]>((string)r.productimageurlsjson) ?? Array.Empty<string>();

        var lastContent = (string?)r.lastmessagecontent;
        var lastImage = (string?)r.lastmessageimageurl;
        string? preview = !string.IsNullOrWhiteSpace(lastContent)
            ? lastContent
            : (!string.IsNullOrWhiteSpace(lastImage) ? "[Hình ảnh]" : null);

        return new ConversationDto(
            (Guid)r.id,
            (Guid)r.productid,
            (string)r.producttitle,
            (long)r.productprice,
            pImages.FirstOrDefault(),
            (string)r.productstatus,
            buyerId,
            (string)r.buyername,
            sellerId,
            (string)r.sellername,
            isBuyer ? sellerId : buyerId,
            isBuyer ? (string)r.sellername : (string)r.buyername,
            preview,
            (DateTime)r.lastmessageat,
            (int)r.unreadcount,
            r.activeorderid != null ? (Guid?)r.activeorderid : null,
            r.activeorderstatus != null ? (string?)r.activeorderstatus : null
        );
    }
}
