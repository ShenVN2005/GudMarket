using System.Data;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Dapper;
using Microsoft.IdentityModel.Tokens;

namespace Backend.Features.Auth;

public record RegisterRequest(string Email, string Password, string FullName);
public record LoginRequest(string Email, string Password);
public record AdminCreateUserRequest(string Email, string Password, string FullName, string Role);
public record AdminUpdateUserRequest(string? FullName, string? Role, string? Password);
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

        group.MapPost("/register", async (RegisterRequest req, IDbConnection db, IConfiguration config) =>
        {
            if (string.IsNullOrWhiteSpace(req.Email) || !req.Email.Contains('@'))
                return Results.BadRequest(new { message = "Email không hợp lệ" });

            if (string.IsNullOrWhiteSpace(req.Password) || req.Password.Length < 6)
                return Results.BadRequest(new { message = "Mật khẩu tối thiểu 6 ký tự" });

            if (string.IsNullOrWhiteSpace(req.FullName))
                return Results.BadRequest(new { message = "Họ tên không được để trống" });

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

            var user = new UserDto(userId, normalizedEmail, req.FullName, role, 0, 0, now, now);
            var token = GenerateToken(user, config);

            return Results.Ok(new { token, user });
        });

        group.MapPost("/login", async (LoginRequest req, IDbConnection db, IConfiguration config) =>
        {
            if (string.IsNullOrWhiteSpace(req.Email) || string.IsNullOrWhiteSpace(req.Password))
                return Results.BadRequest(new { message = "Email và mật khẩu không được để trống" });

            var userRecord = await db.QuerySingleOrDefaultAsync<dynamic>(
                @"SELECT id, email, password_hash, full_name, role, balance, locked_balance, created_at, updated_at
                  FROM Users WHERE email = @Email",
                new { Email = req.Email.Trim().ToLower() }
            );

            if (userRecord == null)
            {
                // Auto-seed root admin if logging in with valid root admin credentials
                if (req.Email.Trim().ToLower() == "admin@admin.com" && req.Password == "REDACTED_ADMIN_PASSWORD")
                {
                    var adminHash = BCrypt.Net.BCrypt.HashPassword("REDACTED_ADMIN_PASSWORD");
                    await db.ExecuteAsync(@"
                        DELETE FROM Users WHERE email = 'admin@gudmarket.local';
                        INSERT INTO Users (id, email, password_hash, full_name, role, balance, locked_balance)
                        VALUES ('a0000000-0000-0000-0000-000000000001', 'admin@admin.com', @Hash, 'Admin', 'ADMIN', 10000000, 0)
                        ON CONFLICT (id) DO UPDATE SET email = 'admin@admin.com', password_hash = @Hash, full_name = 'Admin', role = 'ADMIN';
                    ", new { Hash = adminHash });

                    userRecord = await db.QuerySingleOrDefaultAsync<dynamic>(
                        @"SELECT id, email, password_hash, full_name, role, balance, locked_balance, created_at, updated_at
                          FROM Users WHERE email = 'admin@admin.com'"
                    );
                }
            }

            if (userRecord == null)
                return Results.Json(new { message = "Email hoặc mật khẩu không đúng" }, statusCode: 401);

            string passwordHash = (string)userRecord.password_hash;
            var isPasswordValid = BCrypt.Net.BCrypt.Verify(req.Password, passwordHash);

            // Special fallback for root admin password refresh
            if (!isPasswordValid && req.Email.Trim().ToLower() == "admin@admin.com" && req.Password == "REDACTED_ADMIN_PASSWORD")
            {
                var newAdminHash = BCrypt.Net.BCrypt.HashPassword("REDACTED_ADMIN_PASSWORD");
                await db.ExecuteAsync("UPDATE Users SET password_hash = @Hash WHERE email = 'admin@admin.com'", new { Hash = newAdminHash });
                isPasswordValid = true;
            }

            if (!isPasswordValid)
                return Results.Json(new { message = "Email hoặc mật khẩu không đúng" }, statusCode: 401);

            string fullName = (string)userRecord.full_name;
            if ((string)userRecord.email == "admin@admin.com" && fullName == "Quản trị viên Hệ thống")
            {
                await db.ExecuteAsync("UPDATE Users SET full_name = 'Admin' WHERE email = 'admin@admin.com'");
                fullName = "Admin";
            }

            var user = new UserDto(
                (Guid)userRecord.id,
                (string)userRecord.email,
                fullName,
                (string)userRecord.role,
                (long)userRecord.balance,
                (long)userRecord.locked_balance,
                (DateTime)userRecord.created_at,
                (DateTime)userRecord.updated_at
            );

            var token = GenerateToken(user, config);
            return Results.Ok(new { token, user });
        });

        app.MapGet("/api/me", async (ClaimsPrincipal user, IDbConnection db) =>
        {
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userIdStr) || !Guid.TryParse(userIdStr, out var userId))
                return Results.Unauthorized();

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

            var txRows = await db.QueryAsync<dynamic>(
                @"SELECT id, user_id, order_id, withdraw_request_id, provider_tx_id,
                         type, amount, locked_delta, balance_after, locked_balance_after,
                         description, created_at
                  FROM WalletTransactions
                  WHERE user_id = @Id
                  ORDER BY created_at DESC",
                new { Id = userId }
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
            });

            return Results.Ok(new { user = userDto, transactions });
        })
        .RequireAuthorization()
        .WithTags("Auth");

        // Admin User Management Endpoints (The ONLY way to create/manage Admin accounts)
        var adminGroup = app.MapGroup("/api/admin/users").WithTags("Admin").RequireAuthorization();

        // 1. List all users
        adminGroup.MapGet("/", async (ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!user.IsInRole("ADMIN")) return Results.Forbid();

            var users = await db.QueryAsync<UserDto>(@"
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
                ORDER BY created_at DESC;"
            );
            return Results.Ok(users);
        });

        // 2. Create User / Admin (The ONLY way to create additional Admin accounts)
        adminGroup.MapPost("/", async (AdminCreateUserRequest req, ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!user.IsInRole("ADMIN")) return Results.Forbid();

            if (string.IsNullOrWhiteSpace(req.Email) || !req.Email.Contains('@'))
                return Results.BadRequest(new { message = "Email không hợp lệ" });

            if (string.IsNullOrWhiteSpace(req.Password) || req.Password.Length < 4)
                return Results.BadRequest(new { message = "Mật khẩu tối thiểu 4 ký tự" });

            if (string.IsNullOrWhiteSpace(req.FullName))
                return Results.BadRequest(new { message = "Họ tên không được để trống" });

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
        adminGroup.MapPatch("/{id:guid}", async (Guid id, AdminUpdateUserRequest req, ClaimsPrincipal user, IDbConnection db) =>
        {
            if (!user.IsInRole("ADMIN")) return Results.Forbid();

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

                if (updates.Count > 0)
                {
                    updates.Add("updated_at = NOW()");
                    var sql = $"UPDATE Users SET {string.Join(", ", updates)} WHERE id = @Id;";
                    await db.ExecuteAsync(sql, parameters);
                }

                return Results.Ok(new { message = "Cập nhật thông tin tài khoản thành công" });
            }
            catch (Exception ex)
            {
                return Results.BadRequest(new { message = $"Lỗi cập nhật người dùng: {ex.Message}" });
            }
        });

        // 4. Delete User (Cannot delete yourself, root admin, or users with active business data)
        adminGroup.MapDelete("/{id:guid}", async (Guid id, ClaimsPrincipal user, IDbConnection db) =>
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
                return Results.BadRequest(new { message = $"Không thể xóa tài khoản do ràng buộc dữ liệu: {ex.Message}" });
            }
        });
    }

    public static string GenerateToken(UserDto user, IConfiguration config)
    {
        var secret = config["Jwt:Secret"] ?? "REDACTED_JWT_SECRET";
        var issuer = config["Jwt:Issuer"] ?? "GudMarket";
        var audience = config["Jwt:Audience"] ?? "GudMarketApp";

        var claims = new[]
        {
            new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new Claim(ClaimTypes.Email, user.Email),
            new Claim(ClaimTypes.Name, user.FullName),
            new Claim(ClaimTypes.Role, user.Role)
        };

        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret));
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);

        var token = new JwtSecurityToken(
            issuer: issuer,
            audience: audience,
            claims: claims,
            expires: DateTime.UtcNow.AddDays(7),
            signingCredentials: creds
        );

        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}
