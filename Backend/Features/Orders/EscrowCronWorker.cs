using System.Data;
using Backend.Infrastructure;
using Dapper;
using Npgsql;

namespace Backend.Features.Orders;

public class EscrowCronWorker : BackgroundService
{
    private readonly NpgsqlDataSource _dataSource;
    private readonly ProductCache _productCache;
    private readonly ILogger<EscrowCronWorker> _logger;

    public EscrowCronWorker(NpgsqlDataSource dataSource, ProductCache productCache, ILogger<EscrowCronWorker> logger)
    {
        _dataSource = dataSource;
        _productCache = productCache;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation("EscrowCronWorker background worker started.");

        // Wait 5 seconds on startup to allow database initialization to complete
        await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await ProcessExpiredOrdersAsync();
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error processing expired orders in EscrowCronWorker");
            }

            await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken);
        }
    }

    private async Task ProcessExpiredOrdersAsync()
    {
        await using var conn = await _dataSource.OpenConnectionAsync();

        // 1. Release DELIVERED orders when 48h inspection expires (NOW() >= deadline_at)
        var releaseSql = @"
            WITH claimed AS (
                SELECT id, product_id, seller_id, seller_net_amount
                FROM Orders
                WHERE status = 'DELIVERED' AND NOW() >= deadline_at
                FOR UPDATE SKIP LOCKED LIMIT 20
            ),
            updated_order AS (
                UPDATE Orders o
                SET status = 'COMPLETED', deadline_at = NULL, completed_at = NOW(), updated_at = NOW()
                FROM claimed c WHERE o.id = c.id AND o.status = 'DELIVERED'
                RETURNING o.id, o.product_id, o.seller_id, o.seller_net_amount
            ),
            updated_product AS (
                UPDATE Products p SET status = 'SOLD', updated_at = NOW()
                FROM updated_order u WHERE p.id = u.product_id
            ),
            updated_user AS (
                UPDATE Users u SET balance = u.balance + o.seller_net_amount, updated_at = NOW()
                FROM updated_order o WHERE u.id = o.seller_id
                RETURNING u.id, u.balance, u.locked_balance
            )
            INSERT INTO WalletTransactions (user_id, order_id, type, amount, balance_after, locked_balance_after, description)
            SELECT o.seller_id, o.id, 'ESCROW_RELEASE', o.seller_net_amount, u.balance, u.locked_balance, 'Tự động chuyển tiền sau 48h kiểm tra hàng'
            FROM updated_order o JOIN updated_user u ON u.id = o.seller_id;";
        var released = await conn.ExecuteAsync(releaseSql);

        // 2. Expire PENDING_PAYMENT orders (15 mins passed without payment -> free product back to AVAILABLE)
        var expireSql = @"
            WITH claimed AS (
                SELECT id, product_id
                FROM Orders
                WHERE status = 'PENDING_PAYMENT' AND NOW() >= deadline_at
                FOR UPDATE SKIP LOCKED LIMIT 20
            ),
            updated_order AS (
                UPDATE Orders o
                SET status = 'EXPIRED', deadline_at = NULL, updated_at = NOW()
                FROM claimed c WHERE o.id = c.id
                RETURNING o.product_id
            )
            UPDATE Products p
            SET status = 'AVAILABLE', updated_at = NOW()
            FROM updated_order u WHERE p.id = u.product_id;";
        var expired = await conn.ExecuteAsync(expireSql);

        // 3. Cancel ESCROW_HOLDING orders (72h passed and seller didn't ship -> refund buyer 100%)
        var cancelHoldSql = @"
            WITH claimed AS (
                SELECT id, product_id, buyer_id, amount
                FROM Orders
                WHERE status = 'ESCROW_HOLDING' AND NOW() >= deadline_at
                FOR UPDATE SKIP LOCKED LIMIT 20
            ),
            updated_order AS (
                UPDATE Orders o
                SET status = 'CLOSED_REFUNDED', deadline_at = NULL, updated_at = NOW()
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
            INSERT INTO WalletTransactions (user_id, order_id, type, amount, balance_after, locked_balance_after, description)
            SELECT o.buyer_id, o.id, 'ESCROW_REFUND', o.amount, u.balance, u.locked_balance, 'Tự động hoàn 100% tiền do người bán không gửi hàng sau 72h'
            FROM updated_order o JOIN updated_buyer u ON u.id = o.buyer_id;";
        var cancelled = await conn.ExecuteAsync(cancelHoldSql);
        if (released > 0 || expired > 0 || cancelled > 0)
        {
            await _productCache.InvalidateAsync();
        }

        // 4. Auto-transition SHIPPING orders past deadline to DELIVERED (Default 7 days shipping window passed without dispute -> start 48h inspection)
        var shipToDeliveredSql = @"
            WITH claimed AS (
                SELECT id
                FROM Orders
                WHERE status = 'SHIPPING' AND NOW() >= deadline_at
                FOR UPDATE SKIP LOCKED LIMIT 20
            )
            UPDATE Orders o
            SET status = 'DELIVERED',
                delivered_at = NOW(),
                deadline_at = NOW() + INTERVAL '48 hours',
                updated_at = NOW()
            FROM claimed c WHERE o.id = c.id;";
        await conn.ExecuteAsync(shipToDeliveredSql);
    }
}

