using System.Data;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Backend.Infrastructure;
using Dapper;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using StackExchange.Redis;

namespace Backend.Features.Auth;

public sealed record JwtSettings(SymmetricSecurityKey SigningKey, string Issuer, string Audience, int AccessTokenMinutes = 15);
public record RegisterRequest(string Email, string Password, string FullName);
public record LoginRequest(string Email, string Password);
public record RefreshRequest(string? RefreshToken = null);
public record AdminCreateUserRequest(string Email, string Password, string FullName, string Role);
public record AdminUpdateUserRequest(string? FullName, string? Role, string? Password, bool? Unlock = null);
public class UserDto
{
    public Guid Id { get; set; }
    public string Email { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string Role { get; set; } = "USER";
    public long Balance { get; set; }
    public long LockedBalance { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }

    public UserDto() { }
    public UserDto(Guid id, string email, string fullName, string role, long balance, long lockedBalance, DateTime createdAt, DateTime updatedAt)
    {
        Id = id;
        Email = email;
        FullName = fullName;
        Role = role;
        Balance = balance;
        LockedBalance = lockedBalance;
        CreatedAt = createdAt;
        UpdatedAt = updatedAt;
    }
}

public static class AuthEndpoints
{
    public static void MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/auth").WithTags("Auth");

        group.MapPost("/register", async (RegisterRequest req, HttpContext ctx, IDbConnection db, JwtSettings jwtSettings, IHostEnvironment env) =>
        {
            if (!InputValidator.IsValidLength(req.Email, 3, 255) || !req.Email.Contains('@'))
                return Results.BadRequest(new { message = "Email không hợp lệ" });

            if (!InputValidator.IsValidPassword(req.Password))
                return Results.BadRequest(new { message = "Mật khẩu phải từ 8 đến 128 ký tự, gồm cả chữ và số" });

            if (!InputValidator.IsValidLength(req.FullName, 2, 120))
                return Results.BadRequest(new { message = "Họ tên phải từ 2 đến 120 ký tự" });

            var existing = await db.QuerySingleOrDefaultAsync<Guid?>(
                "SELECT id FROM Users WHERE email = @Email",
                new { Email = req.Email.Trim().ToLower() }
            );

            if (existing.HasValue)
                return Results.Conflict(new { message = "Email này đã được sử dụng" });

            var passwordHash = BCrypt.Net.BCrypt.HashPassword(req.Password);
            var userId = Guid.NewGuid();
            var now = DateTime.UtcNow;

            var normalizedEmail = req.Email.Trim().ToLower();
            const string role = "USER"; // Public registration can ONLY create normal USER accounts

            await db.ExecuteAsync(
                @"INSERT INTO Users (id, email, password_hash, full_name, role, balance, locked_balance, created_at, updated_at)
                  VALUES (@Id, @Email, @Hash, @FullName, @Role, 0, 0, @Now, @Now)",
                new { Id = userId, Email = normalizedEmail, Hash = passwordHash, req.FullName, Role = role, Now = now }
            );

            var user = new UserDto(userId, normalizedEmail, req.FullName.Trim(), role, 0, 0, now, now);
            var token = GenerateToken(user, jwtSettings);
            var refreshToken = await IssueRefreshTokenAsync(userId, db, ctx, env);

            return Results.Ok(new
            {
                token,
                refreshToken,
                expiresInSeconds = jwtSettings.AccessTokenMinutes * 60,
                user
            });
        }).RequireRateLimiting("auth");

        group.MapPost("/login", async (LoginRequest req, HttpContext ctx, IDbConnection db, JwtSettings jwtSettings, LoginLockoutService lockout, IHostEnvironment env) =>
        {
            if (string.IsNullOrWhiteSpace(req.Email) || string.IsNullOrWhiteSpace(req.Password))
                return Results.BadRequest(new { message = "Email và mật khẩu không được để trống" });

            var normalizedEmail = req.Email.Trim().ToLower();
            var remainingLockSeconds = await lockout.CheckLockoutAsync(normalizedEmail, db);
            if (remainingLockSeconds > 0)
            {
                ctx.Response.Headers.RetryAfter = remainingLockSeconds.ToString();
                return Results.Json(new
                {
                    message = $"Tài khoản tạm thời bị khóa do nhập sai mật khẩu nhiều lần. Vui lòng thử lại sau {remainingLockSeconds} giây.",
                    retryAfterSeconds = remainingLockSeconds
                }, statusCode: StatusCodes.Status429TooManyRequests);
            }

            var userRecord = await db.QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT id, email, password_hash, full_name, role, balance, locked_balance,
                         failed_login_attempts, lockout_until, created_at, updated_at
                  FROM Users WHERE email = @Email",
                new { Email = normalizedEmail }
            );

            Guid? userIdOpt = userRecord != null ? (Guid)userRecord!.id : null;
            var isPasswordValid = userRecord != null && BCrypt.Net.BCrypt.Verify(req.Password, (string)userRecord!.password_hash);

            if (!isPasswordValid)
            {
                var (_, lockoutSeconds) = await lockout.RecordFailureAsync(normalizedEmail, userIdOpt, db);
                if (lockoutSeconds > 0)
                {
                    ctx.Response.Headers.RetryAfter = lockoutSeconds.ToString();
                    return Results.Json(new
                    {
                        message = $"Tài khoản tạm thời bị khóa do nhập sai mật khẩu nhiều lần. Vui lòng thử lại sau {lockoutSeconds} giây.",
                        retryAfterSeconds = lockoutSeconds
                    }, statusCode: StatusCodes.Status429TooManyRequests);
                }

                return Results.Json(new { message = "Email hoặc mật khẩu không đúng" }, statusCode: 401);
            }

            var userId = userIdOpt!.Value;
            await lockout.ResetAsync(normalizedEmail, userId, db);

            var user = new UserDto(
                userId,
                (string)userRecord!.email,
                (string)userRecord!.full_name,
                (string)userRecord!.role,
                (long)userRecord!.balance,
                (long)userRecord!.locked_balance,
                (DateTime)userRecord!.created_at,
                (DateTime)userRecord!.updated_at
            );

            var token = GenerateToken(user, jwtSettings);
            var refreshToken = await IssueRefreshTokenAsync(userId, db, ctx, env);
            return Results.Ok(new
            {
                token,
                refreshToken,
                expiresInSeconds = jwtSettings.AccessTokenMinutes * 60,
                user
            });
        }).RequireRateLimiting("auth");

        group.MapPost("/refresh", async (RefreshRequest? req, HttpContext ctx, NpgsqlDataSource dataSource, JwtSettings jwtSettings, IHostEnvironment env) =>
        {
            var rawRefresh = !string.IsNullOrWhiteSpace(req?.RefreshToken)
                ? req.RefreshToken.Trim()
                : ctx.Request.Cookies["gm_refresh"];

            if (string.IsNullOrWhiteSpace(rawRefresh))
                return Results.Unauthorized();

            var tokenHash = HashRefreshToken(rawRefresh);
            await using var conn = await dataSource.OpenConnectionAsync();
            await using var tx = await conn.BeginTransactionAsync();

            var row = await conn.QuerySingleOrDefaultAsync<(Guid Id, Guid UserId, DateTime ExpiresAt, DateTime? RevokedAt)>(@"
                SELECT id AS Id, user_id AS UserId, expires_at AS ExpiresAt, revoked_at AS RevokedAt
                FROM RefreshTokens
                WHERE token_hash = @Hash
                FOR UPDATE;",
                new { Hash = tokenHash },
                transaction: tx);

            if (row.Id == Guid.Empty || row.RevokedAt != null || row.ExpiresAt <= DateTime.UtcNow)
            {
                await tx.RollbackAsync();
                return Results.Unauthorized();
            }

            await conn.ExecuteAsync(
                "UPDATE RefreshTokens SET revoked_at = NOW() WHERE id = @Id;",
                new { Id = row.Id },
                transaction: tx);

            var userId = row.UserId;
            var userRecord = await conn.QuerySingleOrDefaultAsync<dynamic>(@"
                SELECT id, email, full_name, role, balance, locked_balance, created_at, updated_at
                FROM Users WHERE id = @Id;",
                new { Id = userId },
                transaction: tx);

            if (userRecord == null)
            {
                await tx.RollbackAsync();
                return Results.Unauthorized();
            }

            var user = new UserDto(
                (Guid)userRecord.id,
                (string)userRecord.email,
                (string)userRecord.full_name,
                (string)userRecord.role,
                (long)userRecord.balance,
                (long)userRecord.locked_balance,
                (DateTime)userRecord.created_at,
                (DateTime)userRecord.updated_at);

            var accessToken = GenerateToken(user, jwtSettings);
            var newRefreshToken = await IssueRefreshTokenAsync(userId, conn, ctx, env, tx);
            await tx.CommitAsync();

            return Results.Ok(new
            {
                token = accessToken,
                refreshToken = newRefreshToken,
                expiresInSeconds = jwtSettings.AccessTokenMinutes * 60,
                user
            });
        }).RequireRateLimiting("auth");

        group.MapPost("/logout", async (RefreshRequest? req, ClaimsPrincipal user, HttpContext ctx, IDbConnection db, IHostEnvironment env, IServiceProvider services) =>
        {
            var rawRefresh = !string.IsNullOrWhiteSpace(req?.RefreshToken)
                ? req.RefreshToken.Trim()
                : ctx.Request.Cookies["gm_refresh"];

            if (!string.IsNullOrWhiteSpace(rawRefresh))
            {
                await db.ExecuteAsync(
                    "UPDATE RefreshTokens SET revoked_at = NOW() WHERE token_hash = @Hash AND revoked_at IS NULL;",
                    new { Hash = HashRefreshToken(rawRefresh) });
            }

            var jti = user.FindFirstValue(JwtRegisteredClaimNames.Jti);
            var redis = services.GetService<IConnectionMultiplexer>();
            if (!string.IsNullOrWhiteSpace(jti) && redis is { IsConnected: true })
            {
                var expRaw = user.FindFirstValue(JwtRegisteredClaimNames.Exp);
                var ttlSeconds = 900L;
                if (long.TryParse(expRaw, out var expUnix))
                {
                    ttlSeconds = Math.Max(1, expUnix - DateTimeOffset.UtcNow.ToUnixTimeSeconds());
                }
                await redis.GetDatabase().StringSetAsync($"jwt:revoked:{jti}", "1", TimeSpan.FromSeconds(ttlSeconds));
            }

            ctx.Response.Cookies.Delete("gm_refresh", new CookieOptions
            {
                Path = "/api/auth",
                HttpOnly = true,
                SameSite = SameSiteMode.Lax,
                Secure = !env.IsDevelopment()
            });

            return Results.Ok(new { message = "Đã đăng xuất thành công" });
        });

        app.MapGet("/api/me", async (int? page, int? pageSize, ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var userId))
                return Results.Unauthorized();

            var resolvedPage = Math.Max(1, page ?? 1);
            var resolvedPageSize = Math.Clamp(pageSize ?? 24, 1, 60);
            var offset = (resolvedPage - 1) * resolvedPageSize;

            var userRecord = await db.QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT id, email, full_name, role, balance, locked_balance, created_at, updated_at
                  FROM Users WHERE id = @Id",
                new { Id = userId }
            );

            if (userRecord == null)
                return Results.NotFound(new { message = "Không tìm thấy thông tin người dùng" });

            var userDto = new UserDto(
                (Guid)userRecord.id,
                (string)userRecord.email,
                (string)userRecord.full_name,
                (string)userRecord.role,
                (long)userRecord.balance,
                (long)userRecord.locked_balance,
                (DateTime)userRecord.created_at,
                (DateTime)userRecord.updated_at
            );

            var totalTxCount = await db.ExecuteScalarAsync<int>(
                "SELECT COUNT(1) FROM WalletTransactions WHERE user_id = @Id",
                new { Id = userId });

            var txRows = await db.QueryAsync<dynamic>(
                @"SELECT id, user_id, order_id, withdraw_request_id, provider_tx_id,
                         type, amount, locked_delta, balance_after, locked_balance_after,
                         description, created_at
                  FROM WalletTransactions
                  WHERE user_id = @Id
                  ORDER BY created_at DESC
                  LIMIT @Limit OFFSET @Offset",
                new { Id = userId, Limit = resolvedPageSize, Offset = offset }
            );

            var transactions = txRows.Select(r => new {
                id = (Guid)r.id,
                userId = (Guid)r.user_id,
                orderId = (Guid?)r.order_id,
                withdrawRequestId = (Guid?)r.withdraw_request_id,
                providerTxId = (string?)r.provider_tx_id,
                type = (string)r.type,
                amount = (long)r.amount,
                lockedDelta = (long)r.locked_delta,
                balanceAfter = (long)r.balance_after,
                lockedBalanceAfter = (long)r.locked_balance_after,
                description = (string)r.description,
                createdAt = (DateTime)r.created_at
            }).ToList();

            return Results.Ok(new
            {
                user = userDto,
                transactions,
                transactionsPagination = new
                {
                    page = resolvedPage,
                    pageSize = resolvedPageSize,
                    totalCount = totalTxCount,
                    hasMore = offset + transactions.Count < totalTxCount
                }
            });
        })
        .RequireAuthorization()
        .WithTags("Auth");

        // Admin User Management Endpoints (The ONLY way to create/manage Admin accounts)
        var adminGroup = app.MapGroup("/api/admin/users").WithTags("Admin").RequireAuthorization();

        // 1. List users (paginated)
        adminGroup.MapGet("/", async (int? page, int? pageSize, ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!user.IsInRole("ADMIN")) return Results.Forbid();

            var resolvedPage = Math.Max(1, page ?? 1);
            var resolvedPageSize = Math.Clamp(pageSize ?? 24, 1, 60);
            var offset = (resolvedPage - 1) * resolvedPageSize;

            var totalCount = await db.ExecuteScalarAsync<int>("SELECT COUNT(1) FROM Users;");

            var items = (await db.QueryAsync<UserDto>(@"
                SELECT
                    id AS Id,
                    email AS Email,
                    full_name AS FullName,
                    role AS Role,
                    balance AS Balance,
                    locked_balance AS LockedBalance,
                    created_at AS CreatedAt,
                    updated_at AS UpdatedAt
                FROM Users
                ORDER BY created_at DESC
                LIMIT @Limit OFFSET @Offset;",
                new { Limit = resolvedPageSize, Offset = offset }
            )).ToList();

            return Results.Ok(new
            {
                items,
                page = resolvedPage,
                pageSize = resolvedPageSize,
                totalCount,
                hasMore = offset + items.Count < totalCount
            });
        });

        // 2. Create User / Admin (The ONLY way to create additional Admin accounts)
        adminGroup.MapPost("/", async (AdminCreateUserRequest req, ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!user.IsInRole("ADMIN")) return Results.Forbid();

            if (!InputValidator.IsValidLength(req.Email, 3, 255) || !req.Email.Contains('@'))
                return Results.BadRequest(new { message = "Email không hợp lệ" });

            if (!InputValidator.IsValidPassword(req.Password))
                return Results.BadRequest(new { message = "Mật khẩu phải từ 8 đến 128 ký tự, gồm cả chữ và số" });

            if (!InputValidator.IsValidLength(req.FullName, 2, 120))
                return Results.BadRequest(new { message = "Họ tên phải từ 2 đến 120 ký tự" });

            var role = req.Role?.ToUpperInvariant() == "ADMIN" ? "ADMIN" : "USER";
            var normalizedEmail = req.Email.Trim().ToLower();

            var existing = await db.QuerySingleOrDefaultAsync<Guid?>(
                "SELECT id FROM Users WHERE email = @Email",
                new { Email = normalizedEmail }
            );
            if (existing.HasValue)
                return Results.Conflict(new { message = "Email này đã tồn tại trong hệ thống" });

            var hash = BCrypt.Net.BCrypt.HashPassword(req.Password);
            var id = Guid.NewGuid();
            var now = DateTime.UtcNow;

            await db.ExecuteAsync(@"
                INSERT INTO Users (id, email, password_hash, full_name, role, balance, locked_balance, created_at, updated_at)
                VALUES (@Id, @Email, @Hash, @FullName, @Role, 0, 0, @Now, @Now);",
                new { Id = id, Email = normalizedEmail, Hash = hash, req.FullName, Role = role, Now = now }
            );

            return Results.Ok(new UserDto(id, normalizedEmail, req.FullName, role, 0, 0, now, now));
        });

        // 3. Update User (Role, FullName, Password)
        adminGroup.MapPatch("/{id:guid}", async (Guid id, AdminUpdateUserRequest req, ClaimsPrincipal user, IDbConnection db, JwtSettings jwtSettings, LoginLockoutService lockout, IServiceProvider services, ILoggerFactory loggerFactory) =>
        {
            if (!user.IsInRole("ADMIN")) return Results.Forbid();

            if (req.FullName != null && !InputValidator.IsValidLength(req.FullName, 2, 120))
                return Results.BadRequest(new { message = "Họ tên phải từ 2 đến 120 ký tự" });

            if (!string.IsNullOrWhiteSpace(req.Password) && !InputValidator.IsValidPassword(req.Password))
                return Results.BadRequest(new { message = "Mật khẩu mới phải từ 8 đến 128 ký tự, gồm cả chữ và số" });

            var target = await db.QuerySingleOrDefaultAsync<dynamic>(
                "SELECT id, email, role FROM Users WHERE id = @Id",
                new { Id = id }
            );
            if (target == null)
                return Results.NotFound(new { message = "Không tìm thấy người dùng" });

            try
            {
                string? newHash = !string.IsNullOrWhiteSpace(req.Password) ? BCrypt.Net.BCrypt.HashPassword(req.Password) : null;
                string? newRole = req.Role != null ? (req.Role.ToUpperInvariant() == "ADMIN" ? "ADMIN" : "USER") : null;

                var updates = new List<string>();
                var parameters = new DynamicParameters();
                parameters.Add("Id", id);

                if (!string.IsNullOrWhiteSpace(req.FullName))
                {
                    updates.Add("full_name = @FullName");
                    parameters.Add("FullName", req.FullName.Trim());
                }

                if (!string.IsNullOrWhiteSpace(newRole))
                {
                    updates.Add("role = @Role");
                    parameters.Add("Role", newRole);
                }

                if (!string.IsNullOrWhiteSpace(newHash))
                {
                    updates.Add("password_hash = @Hash");
                    parameters.Add("Hash", newHash);
                }

                if (req.Unlock == true || !string.IsNullOrWhiteSpace(newHash))
                {
                    updates.Add("failed_login_attempts = 0");
                    updates.Add("lockout_until = NULL");
                    updates.Add("last_failed_login_at = NULL");
                }

                if (updates.Count > 0)
                {
                    updates.Add("updated_at = NOW()");
                    var sql = $"UPDATE Users SET {string.Join(", ", updates)} WHERE id = @Id;";
                    await db.ExecuteAsync(sql, parameters);

                    if (!string.IsNullOrWhiteSpace(newRole) || !string.IsNullOrWhiteSpace(newHash))
                    {
                        await db.ExecuteAsync(
                            "UPDATE RefreshTokens SET revoked_at = NOW() WHERE user_id = @Id AND revoked_at IS NULL;",
                            new { Id = id });

                        var redis = services.GetService<IConnectionMultiplexer>();
                        if (redis is { IsConnected: true })
                        {
                            var unixNow = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
                            await redis.GetDatabase().StringSetAsync(
                                $"jwt:user_revoked_before:{id}",
                                unixNow,
                                TimeSpan.FromMinutes(jwtSettings.AccessTokenMinutes + 1));
                        }
                    }

                    if (req.Unlock == true || !string.IsNullOrWhiteSpace(newHash))
                    {
                        await lockout.ResetAsync((string)target.email, id, db);
                    }
                }

                return Results.Ok(new { message = "Cập nhật thông tin tài khoản thành công" });
            }
            catch (Exception ex)
            {
                loggerFactory.CreateLogger("AuthEndpoints").LogError(ex, "Failed to update user {UserId}", id);
                return Results.BadRequest(new { message = "Không thể cập nhật thông tin tài khoản" });
            }
        });

        // 4. Delete User (Cannot delete yourself, root admin, or users with active business data)
        adminGroup.MapDelete("/{id:guid}", async (Guid id, ClaimsPrincipal user, IDbConnection db, ILoggerFactory loggerFactory) =>
        {
            if (!user.IsInRole("ADMIN")) return Results.Forbid();

            var currentUserIdStr = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (Guid.TryParse(currentUserIdStr, out var currentAdminId) && currentAdminId == id)
                return Results.BadRequest(new { message = "Không thể tự xóa tài khoản của chính mình" });

            var target = await db.QuerySingleOrDefaultAsync<dynamic>(
                "SELECT email FROM Users WHERE id = @Id",
                new { Id = id }
            );
            if (target == null)
                return Results.NotFound(new { message = "Không tìm thấy người dùng" });

            if ((string)target.email == "admin@admin.com")
                return Results.BadRequest(new { message = "Không thể xóa tài khoản Quản trị viên gốc (admin@admin.com)" });

            try
            {
                // Check foreign key dependencies
                var hasProducts = await db.ExecuteScalarAsync<int>("SELECT COUNT(1) FROM Products WHERE seller_id = @Id", new { Id = id }) > 0;
                var hasOrders = await db.ExecuteScalarAsync<int>("SELECT COUNT(1) FROM Orders WHERE buyer_id = @Id OR seller_id = @Id", new { Id = id }) > 0;
                var hasTx = await db.ExecuteScalarAsync<int>("SELECT COUNT(1) FROM WalletTransactions WHERE user_id = @Id", new { Id = id }) > 0;
                var hasWithdraw = await db.ExecuteScalarAsync<int>("SELECT COUNT(1) FROM WithdrawRequests WHERE user_id = @Id", new { Id = id }) > 0;

                if (hasProducts || hasOrders || hasTx || hasWithdraw)
                {
                    return Results.BadRequest(new
                    {
                        message = "Không thể xóa tài khoản này vì đã có dữ liệu giao dịch, tin đăng hoặc đơn hàng trên sàn (để bảo vệ tính toàn vẹn sổ cái và lịch sử đối soát). Thay vì xóa, bạn có thể hạ quyền về NGƯỜI DÙNG."
                    });
                }

                await db.ExecuteAsync("DELETE FROM Users WHERE id = @Id;", new { Id = id });
                return Results.Ok(new { message = "Đã xóa tài khoản thành công" });
            }
            catch (Exception ex)
            {
                loggerFactory.CreateLogger("AuthEndpoints").LogError(ex, "Failed to delete user {UserId}", id);
                return Results.BadRequest(new { message = "Không thể xóa tài khoản do ràng buộc dữ liệu" });
            }
        });
    }

    public static string GenerateToken(UserDto user, JwtSettings jwtSettings)
    {
        var jti = Guid.NewGuid().ToString("N");
        var iat = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
        var claims = new[]
        {
            new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new Claim(ClaimTypes.Email, user.Email),
            new Claim(ClaimTypes.Name, user.FullName),
            new Claim(ClaimTypes.Role, user.Role),
            new Claim(JwtRegisteredClaimNames.Jti, jti),
            new Claim(JwtRegisteredClaimNames.Iat, iat, ClaimValueTypes.Integer64)
        };

        var creds = new SigningCredentials(jwtSettings.SigningKey, SecurityAlgorithms.HmacSha256);

        var token = new JwtSecurityToken(
            issuer: jwtSettings.Issuer,
            audience: jwtSettings.Audience,
            claims: claims,
            expires: DateTime.UtcNow.AddMinutes(jwtSettings.AccessTokenMinutes),
            signingCredentials: creds
        );

        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    private static string CreateRefreshToken() =>
        Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static string HashRefreshToken(string rawToken) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(rawToken))).ToLowerInvariant();

    private static async Task<string> IssueRefreshTokenAsync(
        Guid userId,
        IDbConnection db,
        HttpContext ctx,
        IHostEnvironment env,
        IDbTransaction? tx = null)
    {
        var raw = CreateRefreshToken();
        var hash = HashRefreshToken(raw);
        var expiresAt = DateTime.UtcNow.AddDays(7);

        await db.ExecuteAsync(@"
            INSERT INTO RefreshTokens (user_id, token_hash, expires_at)
            VALUES (@UserId, @Hash, @ExpiresAt);",
            new { UserId = userId, Hash = hash, ExpiresAt = expiresAt },
            transaction: tx);

        ctx.Response.Cookies.Append("gm_refresh", raw, new CookieOptions
        {
            HttpOnly = true,
            SameSite = SameSiteMode.Lax,
            Secure = !env.IsDevelopment(),
            Path = "/api/auth",
            Expires = expiresAt
        });

        return raw;
    }
}
