using System.Data;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Dapper;
using Microsoft.IdentityModel.Tokens;

namespace Backend.Features.Auth;

public record RegisterRequest(string Email, string Password, string FullName);
public record LoginRequest(string Email, string Password);
public record UserDto(
    Guid Id,
    string Email,
    string FullName,
    string Role,
    long Balance,
    long LockedBalance,
    DateTime CreatedAt,
    DateTime UpdatedAt
);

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
            var role = normalizedEmail.Contains("admin") ? "ADMIN" : "USER";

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
                return Results.Json(new { message = "Email hoặc mật khẩu không đúng" }, statusCode: 401);

            string passwordHash = (string)userRecord.password_hash;
            if (!BCrypt.Net.BCrypt.Verify(req.Password, passwordHash))
                return Results.Json(new { message = "Email hoặc mật khẩu không đúng" }, statusCode: 401);

            var user = new UserDto(
                (Guid)userRecord.id,
                (string)userRecord.email,
                (string)userRecord.full_name,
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

            return Results.Ok(new { user = userDto });
        })
        .RequireAuthorization()
        .WithTags("Auth");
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
