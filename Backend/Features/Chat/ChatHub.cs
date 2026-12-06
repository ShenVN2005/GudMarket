using System.Data;
using System.Security.Claims;
using Dapper;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace Backend.Features.Chat;

internal sealed record ConversationMembers(Guid BuyerId, Guid SellerId);

[Authorize]
public sealed class ChatHub : Hub
{
    private readonly IDbConnection _db;

    public ChatHub(IDbConnection db)
    {
        _db = db;
    }

    public static string UserGroup(Guid userId) => $"user:{userId}";
    public static string ConversationGroup(Guid conversationId) => $"conv:{conversationId}";

    private Guid? GetCallerId()
    {
        var raw = Context.User?.FindFirstValue(ClaimTypes.NameIdentifier);
        return Guid.TryParse(raw, out var id) ? id : null;
    }

    public override async Task OnConnectedAsync()
    {
        var userId = GetCallerId();
        if (!userId.HasValue)
        {
            Context.Abort();
            return;
        }

        await Groups.AddToGroupAsync(Context.ConnectionId, UserGroup(userId.Value));
        await base.OnConnectedAsync();
    }

    public async Task JoinConversation(Guid conversationId)
    {
        var userId = GetCallerId();
        if (!userId.HasValue) return;

        var isMember = await _db.QuerySingleOrDefaultAsync<int?>(
            @"SELECT 1 FROM Conversations WHERE id = @Id AND (buyer_id = @UserId OR seller_id = @UserId)",
            new { Id = conversationId, UserId = userId.Value });

        if (isMember.HasValue)
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, ConversationGroup(conversationId));
        }
    }

    public Task LeaveConversation(Guid conversationId) =>
        Groups.RemoveFromGroupAsync(Context.ConnectionId, ConversationGroup(conversationId));

    public async Task SendTyping(Guid conversationId, bool isTyping)
    {
        var userId = GetCallerId();
        if (!userId.HasValue) return;

        var conv = await _db.QuerySingleOrDefaultAsync<ConversationMembers>(
            @"SELECT buyer_id, seller_id FROM Conversations
              WHERE id = @Id AND (buyer_id = @UserId OR seller_id = @UserId)",
            new { Id = conversationId, UserId = userId.Value });

        if (conv == null) return;

        var otherUserId = conv.BuyerId == userId.Value ? conv.SellerId : conv.BuyerId;
        await Clients.Group(UserGroup(otherUserId)).SendAsync("UserTyping", new
        {
            conversationId,
            userId = userId.Value,
            isTyping
        });
    }

    public async Task MarkAsRead(Guid conversationId)
    {
        var userId = GetCallerId();
        if (!userId.HasValue) return;

        var conv = await _db.QuerySingleOrDefaultAsync<ConversationMembers>(
            @"SELECT buyer_id, seller_id FROM Conversations
              WHERE id = @Id AND (buyer_id = @UserId OR seller_id = @UserId)",
            new { Id = conversationId, UserId = userId.Value });

        if (conv == null) return;

        var readAt = DateTime.UtcNow;
        var updatedCount = await _db.ExecuteScalarAsync<int>(@"
            WITH updated AS (
                UPDATE Messages
                SET read_at = @ReadAt
                WHERE conversation_id = @ConversationId
                  AND sender_id <> @UserId
                  AND read_at IS NULL
                RETURNING id
            )
            SELECT COUNT(*) FROM updated;",
            new { ConversationId = conversationId, UserId = userId.Value, ReadAt = readAt });

        if (updatedCount > 0)
        {
            var otherUserId = conv.BuyerId == userId.Value ? conv.SellerId : conv.BuyerId;
            await Clients.Group(UserGroup(otherUserId)).SendAsync("MessagesRead", new
            {
                conversationId,
                readerId = userId.Value,
                readAt
            });
        }
    }
}
