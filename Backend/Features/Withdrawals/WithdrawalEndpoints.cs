using System.Data;
using System.Security.Claims;
using Backend.Infrastructure;
using Dapper;

namespace Backend.Features.Withdrawals;

public record CreateWithdrawalRequest(long Amount, string BankName, string AccountNo, string AccountName);
public record ProcessWithdrawalRequest(string Status, string? Note);

public static class WithdrawalEndpoints
{
    public static void MapWithdrawalEndpoints(this IEndpointRouteBuilder app, bool isDevelopment)
    {
        var group = app.MapGroup("/api/withdrawals").WithTags("Withdrawals");

        // 1. Create Withdrawal Request (Atomic Balance Lock CTE)
        group.MapPost("/", async (CreateWithdrawalRequest req, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var userId))
                return Results.Unauthorized();

            if (req.Amount < InputValidator.MinWithdraw || req.Amount > InputValidator.MaxWithdraw)
                return Results.BadRequest(new { message = $"Số tiền rút phải từ {InputValidator.MinWithdraw:N0} đ đến {InputValidator.MaxWithdraw:N0} đ" });

            if (!InputValidator.IsValidLength(req.BankName, 2, 128) || !InputValidator.IsValidLength(req.AccountName, 2, 255))
                return Results.BadRequest(new { message = "Tên ngân hàng hoặc chủ tài khoản không hợp lệ" });

            if (!InputValidator.IsValidBankAccountNo(req.AccountNo))
                return Results.BadRequest(new { message = "Số tài khoản ngân hàng chỉ gồm 6 đến 20 chữ số" });

            // Atomic CTE locking user balance and creating request
            var sql = @"
                WITH w AS (
                    UPDATE Users
                    SET balance = balance - @Amount,
                        locked_balance = locked_balance + @Amount,
                        updated_at = NOW()
                    WHERE id = @UserId AND @Amount > 0 AND balance >= @Amount
                    RETURNING id, balance, locked_balance
                ),
                r AS (
                    INSERT INTO WithdrawRequests (user_id, amount, bank_name, account_no, account_name)
                    SELECT id, @Amount, @BankName, @AccountNo, @AccountName FROM w
                    RETURNING id, user_id, amount, bank_name, account_no, account_name, status, created_at
                ),
                t AS (
                    INSERT INTO WalletTransactions (
                        user_id, withdraw_request_id, type, amount, locked_delta,
                        balance_after, locked_balance_after, description
                    )
                    SELECT
                        r.user_id, r.id, 'WITHDRAW_LOCK', -r.amount, r.amount,
                        w.balance, w.locked_balance, 'Khóa số dư ví để rút tiền về ngân hàng'
                    FROM r JOIN w ON w.id = r.user_id
                    RETURNING id
                )
                SELECT r.id, r.user_id, r.amount, r.bank_name, r.account_no, r.account_name, r.status, r.created_at
                FROM r;";

            var created = await db.QuerySingleOrDefaultAsync<dynamic>(sql, new
            {
                UserId = userId,
                req.Amount,
                BankName = req.BankName.Trim(),
                AccountNo = req.AccountNo.Trim(),
                AccountName = req.AccountName.Trim().ToUpperInvariant()
            });

            if (created == null)
                return Results.BadRequest(new { message = "Số dư khả dụng trong ví không đủ để rút tiền" });

            return Results.Ok(created);
        }).RequireAuthorization().RequireRateLimiting("write");

        // 2. Get Withdrawals List (User gets own, Admin gets all)
        group.MapGet("/", async (string? status, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var userId))
                return Results.Unauthorized();

            var isAdmin = user.IsInRole("ADMIN");

            var sql = @"
                SELECT
                    w.id,
                    w.user_id,
                    u.full_name AS user_name,
                    u.email AS user_email,
                    w.amount,
                    w.bank_name,
                    w.account_no,
                    w.account_name,
                    w.status,
                    w.admin_note,
                    w.created_at,
                    w.processed_at
                FROM WithdrawRequests w
                JOIN Users u ON u.id = w.user_id
                WHERE (@IsAdmin = TRUE OR w.user_id = @UserId)
                  AND (@Status IS NULL OR w.status = @Status)
                ORDER BY w.created_at DESC;";

            var list = await db.QueryAsync<dynamic>(sql, new { IsAdmin = isAdmin, UserId = userId, Status = status });
            return Results.Ok(list);
        }).RequireAuthorization();

        // 3. Admin Process Withdrawal Request (Approve or Reject via Single Atomic CTE)
        var handleProcess = async (Guid id, ProcessWithdrawalRequest req, ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!user.IsInRole("ADMIN"))
                return Results.Forbid();

            var adminIdStr = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            var adminId = Guid.TryParse(adminIdStr, out var aId) ? aId : (Guid?)null;

            var newStatus = req.Status?.ToUpperInvariant();
            if (newStatus != "COMPLETED" && newStatus != "REJECTED")
                return Results.BadRequest(new { message = "Trạng thái xử lý không hợp lệ (COMPLETED, REJECTED)" });

            if (!InputValidator.IsValidLength(req.Note, 0, 500))
                return Results.BadRequest(new { message = "Ghi chú xử lý tối đa 500 ký tự" });

            // Atomic CTE based on plan.md Section 4.3
            var sql = @"
                WITH r AS (
                    UPDATE WithdrawRequests
                    SET status = @NewStatus,
                        processed_by = @AdminId,
                        admin_note = @Note,
                        processed_at = NOW()
                    WHERE id = @RequestId AND status = 'PENDING'
                    RETURNING id, user_id, amount
                ),
                w AS (
                    UPDATE Users u
                    SET balance = u.balance + CASE WHEN @NewStatus = 'REJECTED' THEN r.amount ELSE 0 END,
                        locked_balance = u.locked_balance - r.amount,
                        updated_at = NOW()
                    FROM r WHERE u.id = r.user_id
                    RETURNING u.id, u.balance, u.locked_balance
                ),
                t AS (
                    INSERT INTO WalletTransactions (
                        user_id, withdraw_request_id, type, amount, locked_delta,
                        balance_after, locked_balance_after, description
                    )
                    SELECT
                        r.user_id,
                        r.id,
                        CASE WHEN @NewStatus = 'COMPLETED' THEN 'WITHDRAW_COMPLETE' ELSE 'WITHDRAW_REJECT_UNLOCK' END,
                        CASE WHEN @NewStatus = 'COMPLETED' THEN 0 ELSE r.amount END,
                        -r.amount,
                        w.balance,
                        w.locked_balance,
                        CASE WHEN @NewStatus = 'COMPLETED'
                             THEN 'Admin đã chuyển khoản thành công qua VietQR'
                             ELSE 'Từ chối rút tiền: ' || COALESCE(@Note, 'Hoàn lại số dư ví')
                        END
                    FROM r JOIN w ON w.id = r.user_id
                    RETURNING id
                )
                SELECT r.id, r.user_id, r.amount, @NewStatus AS status FROM r;";

            var result = await db.QuerySingleOrDefaultAsync<dynamic>(sql, new
            {
                RequestId = id,
                NewStatus = newStatus,
                AdminId = adminId,
                Note = req.Note
            });

            if (result == null)
                return Results.BadRequest(new { message = "Lệnh rút không tồn tại hoặc đã được xử lý từ trước" });

            var message = newStatus == "COMPLETED"
                ? "Đã duyệt lệnh rút tiền thành công."
                : "Đã từ chối lệnh rút tiền và hoàn trả số dư vào ví người dùng.";

            return Results.Ok(new { message, withdrawal = result });
        };

        group.MapPost("/{id:guid}/process", handleProcess).RequireAuthorization();
        app.MapPost("/api/admin/withdrawals/{id:guid}/process", handleProcess).RequireAuthorization().WithTags("Admin");

        // 4. Admin Fund Reconciliation Audit
        app.MapGet("/api/admin/reconciliation", async (ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!user.IsInRole("ADMIN"))
                return Results.Forbid();

            var auditSql = @"
                SELECT
                    -- 1. Total Pay-in from PayOS
                    COALESCE((
                        SELECT SUM(amount) FROM WalletTransactions
                        WHERE type IN ('PAYOS_ESCROW_IN', 'LATE_OR_OVERPAYMENT_CREDIT')
                    ), 0) AS total_payin,

                    -- 2. Total Withdrawn to bank
                    COALESCE((
                        SELECT SUM(-amount) FROM WalletTransactions
                        WHERE type = 'WITHDRAW_LOCK' AND withdraw_request_id IN (
                            SELECT id FROM WithdrawRequests WHERE status = 'COMPLETED'
                        )
                    ), 0) AS total_withdrawn,

                    -- 3. Total Escrow currently held in active orders
                    COALESCE((
                        SELECT SUM(amount) FROM Orders
                        WHERE status IN ('ESCROW_HOLDING', 'SHIPPING', 'DELIVERED', 'DISPUTED', 'RETURN_PENDING', 'RETURNING', 'RETURN_DELIVERED', 'RETURN_DISPUTED')
                    ), 0) AS total_escrow_holding,

                    -- 4. Total User Balances
                    COALESCE((SELECT SUM(balance) FROM Users), 0) AS total_user_balance,

                    -- 5. Total User Locked Balances
                    COALESCE((SELECT SUM(locked_balance) FROM Users), 0) AS total_user_locked,

                    -- 6. Total Platform Fee earned from completed orders
                    COALESCE((
                        SELECT SUM(platform_fee) FROM Orders WHERE status = 'COMPLETED'
                    ), 0) AS total_platform_fee;";

            var data = await db.QuerySingleAsync<dynamic>(auditSql);

            long totalPayin = (long)data.total_payin;
            long totalWithdrawn = (long)data.total_withdrawn;
            long totalEscrow = (long)data.total_escrow_holding;
            long totalUserBalance = (long)data.total_user_balance;
            long totalUserLocked = (long)data.total_user_locked;
            long totalPlatformFee = (long)data.total_platform_fee;

            // System Invariant: Net Funds = Escrow + User Balances + Fees
            // Discrepancy must be 0
            var netSystemFunds = totalPayin - totalWithdrawn;
            var allocatedFunds = totalEscrow + totalUserBalance + totalUserLocked + totalPlatformFee;
            var discrepancy = netSystemFunds - allocatedFunds;

            return Results.Ok(new
            {
                totalPayin,
                totalWithdrawn,
                totalEscrowHolding = totalEscrow,
                totalUserBalance,
                totalUserLocked,
                totalPlatformFee,
                netSystemFunds,
                allocatedFunds,
                discrepancy,
                isBalanced = discrepancy == 0,
                status = discrepancy == 0 ? "Khớp 100% — An toàn tuyệt đối" : "Cảnh báo lệch quỹ"
            });
        }).RequireAuthorization().WithTags("Admin");

        // 5. Simulator Endpoints (Development + ADMIN only)
        if (!isDevelopment)
            return;

        var simGroup = app.MapGroup("/api/simulator").WithTags("Simulator").RequireAuthorization();

        // Fast forward order deadline
        simGroup.MapPost("/orders/{id:guid}/advance-time", async (Guid id, ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!user.IsInRole("ADMIN"))
                return Results.Forbid();

            var rows = await db.ExecuteAsync(@"
                UPDATE Orders
                SET deadline_at = NOW() - INTERVAL '1 second',
                    updated_at = NOW()
                WHERE id = @Id AND deadline_at IS NOT NULL;",
                new { Id = id }
            );

            if (rows == 0)
                return Results.BadRequest(new { message = "Đơn không có hạn chót deadline để tua nhanh" });

            return Results.Ok(new { message = "Đã tua hết giờ hạn chót! EscrowCronWorker sẽ tự động xử lý trong vòng 30s." });
        });

        // Simulate courier delivery update: SHIPPING -> DELIVERED
        simGroup.MapPost("/orders/{id:guid}/shipping-to-delivered", async (Guid id, ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!user.IsInRole("ADMIN"))
                return Results.Forbid();

            var rows = await db.ExecuteAsync(@"
                UPDATE Orders
                SET status = 'DELIVERED',
                    deadline_at = NOW() + INTERVAL '48 hours',
                    delivered_at = NOW(),
                    updated_at = NOW()
                WHERE id = @Id AND status = 'SHIPPING';",
                new { Id = id }
            );

            if (rows == 0)
                return Results.BadRequest(new { message = "Đơn không ở trạng thái đang giao hàng" });

            return Results.Ok(new { message = "Đã giả lập giao hàng thành công! Người mua có 48 giờ kiểm tra hàng." });
        });
    }
}

