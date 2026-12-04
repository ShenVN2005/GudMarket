using System.Data;
using Dapper;

namespace Backend.Features.Auth;

public sealed class LoginLockoutService
{
    public static TimeSpan GetLockoutDuration(int failedAttempts) => failedAttempts switch
    {
        <= 4 => TimeSpan.Zero,
        5 => TimeSpan.FromMinutes(1),
        6 => TimeSpan.FromMinutes(5),
        7 => TimeSpan.FromMinutes(15),
        _ => TimeSpan.FromMinutes(60)
    };

    public int GetRemainingLockoutSeconds(DateTime? lockoutUntil)
    {
        if (!lockoutUntil.HasValue) return 0;
        var utc = lockoutUntil.Value.Kind == DateTimeKind.Utc
            ? lockoutUntil.Value
            : lockoutUntil.Value.ToUniversalTime();
        var remaining = utc - DateTime.UtcNow;
        return remaining > TimeSpan.Zero ? Math.Max(1, (int)Math.Ceiling(remaining.TotalSeconds)) : 0;
    }

    public async Task<(int Attempts, int LockoutSeconds)> RecordFailureAsync(Guid userId, IDbConnection db)
    {
        // shortcut: login lockout counter currently persists in PostgreSQL; migrate to Redis in Fix Task 8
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
            new { Id = userId });

        var duration = GetLockoutDuration(nextAttempts);
        if (duration > TimeSpan.Zero)
        {
            var seconds = (int)duration.TotalSeconds;
            await db.ExecuteAsync(
                "UPDATE Users SET lockout_until = NOW() + (@Seconds * INTERVAL '1 second') WHERE id = @Id;",
                new { Id = userId, Seconds = seconds });
            return (nextAttempts, seconds);
        }

        return (nextAttempts, 0);
    }

    public Task ResetAsync(Guid userId, IDbConnection db) =>
        db.ExecuteAsync(@"
            UPDATE Users
            SET failed_login_attempts = 0,
                lockout_until = NULL,
                last_failed_login_at = NULL
            WHERE id = @Id AND (failed_login_attempts <> 0 OR lockout_until IS NOT NULL);",
            new { Id = userId });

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
