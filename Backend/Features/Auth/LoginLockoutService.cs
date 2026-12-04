using System.Data;
using Dapper;
using StackExchange.Redis;

namespace Backend.Features.Auth;

public sealed class LoginLockoutService
{
    private const int FailureWindowSeconds = 86_400;
    private readonly IConnectionMultiplexer? _redis;
    private readonly ILogger<LoginLockoutService> _logger;

    public LoginLockoutService(IServiceProvider services, ILogger<LoginLockoutService> logger)
    {
        _redis = services.GetService<IConnectionMultiplexer>();
        _logger = logger;
    }

    public static TimeSpan GetLockoutDuration(int failedAttempts) => failedAttempts switch
    {
        <= 4 => TimeSpan.Zero,
        5 => TimeSpan.FromMinutes(1),
        6 => TimeSpan.FromMinutes(5),
        7 => TimeSpan.FromMinutes(15),
        _ => TimeSpan.FromMinutes(60)
    };

    private static string FailKey(string normalizedEmail) => $"login:fail:{normalizedEmail}";
    private static string LockKey(string normalizedEmail) => $"login:lock:{normalizedEmail}";

    public async Task<int> CheckLockoutAsync(string normalizedEmail, IDbConnection db)
    {
        if (_redis is { IsConnected: true })
        {
            try
            {
                var ttl = await _redis.GetDatabase().KeyTimeToLiveAsync(LockKey(normalizedEmail));
                if (ttl.HasValue && ttl.Value.TotalSeconds > 0)
                    return Math.Max(1, (int)Math.Ceiling(ttl.Value.TotalSeconds));
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Redis lockout check failed");
            }
        }

        var lockoutUntil = await db.QuerySingleOrDefaultAsync<DateTime?>(
            "SELECT lockout_until FROM Users WHERE email = @Email",
            new { Email = normalizedEmail });

        if (lockoutUntil.HasValue && lockoutUntil.Value > DateTime.UtcNow)
            return Math.Max(1, (int)Math.Ceiling((lockoutUntil.Value - DateTime.UtcNow).TotalSeconds));

        return 0;
    }

    public async Task<(int Attempts, int LockoutSeconds)> RecordFailureAsync(string normalizedEmail, Guid? userId, IDbConnection db)
    {
        if (_redis is { IsConnected: true })
        {
            try
            {
                var rdb = _redis.GetDatabase();
                var attempts = (int)await rdb.StringIncrementAsync(FailKey(normalizedEmail));
                await rdb.KeyExpireAsync(FailKey(normalizedEmail), TimeSpan.FromSeconds(FailureWindowSeconds));

                var duration = GetLockoutDuration(attempts);
                if (duration > TimeSpan.Zero)
                {
                    var seconds = (int)duration.TotalSeconds;
                    await rdb.StringSetAsync(LockKey(normalizedEmail), "1", duration);
                    return (attempts, seconds);
                }

                return (attempts, 0);
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Redis lockout record failed, falling back to PostgreSQL");
            }
        }

        if (!userId.HasValue)
            return (1, 0);

        var nextAttempts = await db.QuerySingleAsync<int>(@"
            UPDATE Users
            SET failed_login_attempts = CASE
                    WHEN last_failed_login_at IS NULL OR last_failed_login_at < NOW() - INTERVAL '24 hours' THEN 1
                    ELSE failed_login_attempts + 1
                END,
                last_failed_login_at = NOW(),
                updated_at = NOW()
            WHERE id = @Id
            RETURNING failed_login_attempts;",
            new { Id = userId.Value });

        var dbDuration = GetLockoutDuration(nextAttempts);
        if (dbDuration > TimeSpan.Zero)
        {
            var seconds = (int)dbDuration.TotalSeconds;
            await db.ExecuteAsync(
                "UPDATE Users SET lockout_until = NOW() + (@Seconds * INTERVAL '1 second') WHERE id = @Id;",
                new { Id = userId.Value, Seconds = seconds });
            return (nextAttempts, seconds);
        }

        return (nextAttempts, 0);
    }

    public async Task ResetAsync(string normalizedEmail, Guid? userId, IDbConnection db)
    {
        if (_redis is { IsConnected: true })
        {
            try
            {
                var rdb = _redis.GetDatabase();
                await rdb.KeyDeleteAsync(new RedisKey[] { FailKey(normalizedEmail), LockKey(normalizedEmail) });
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Redis lockout reset failed");
            }
        }

        if (userId.HasValue)
        {
            await db.ExecuteAsync(@"
                UPDATE Users
                SET failed_login_attempts = 0,
                    lockout_until = NULL,
                    last_failed_login_at = NULL
                WHERE id = @Id AND (failed_login_attempts <> 0 OR lockout_until IS NOT NULL);",
                new { Id = userId.Value });
        }
    }

    public static int RunSelfCheck()
    {
        var expected = new (int Attempts, int Seconds)[]
        {
            (1, 0), (2, 0), (3, 0), (4, 0),
            (5, 60), (6, 300), (7, 900), (8, 3600), (20, 3600)
        };

        foreach (var (attempts, seconds) in expected)
        {
            var actual = (int)GetLockoutDuration(attempts).TotalSeconds;
            if (actual != seconds)
                throw new Exception($"Self-check failed for {attempts} attempts: expected {seconds}s, got {actual}s");
        }

        Console.WriteLine($"LoginLockoutService self-check passed ({expected.Length}/{expected.Length} assertions).");
        return 0;
    }
}
