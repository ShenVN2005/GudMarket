using System.Threading.RateLimiting;
using StackExchange.Redis;

namespace Backend.Infrastructure;

public sealed class RedisFixedWindowRateLimiter : RateLimiter
{
    private const string IncrementScript = @"
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
return {c, ttl}";

    private readonly string _key;
    private readonly int _permitLimit;
    private readonly int _windowSeconds;
    private readonly IConnectionMultiplexer? _redis;
    private readonly FixedWindowRateLimiter _fallback;

    public RedisFixedWindowRateLimiter(
        string key,
        int permitLimit,
        int windowSeconds,
        IConnectionMultiplexer? redis)
    {
        _key = key;
        _permitLimit = permitLimit;
        _windowSeconds = windowSeconds;
        _redis = redis;
        _fallback = new FixedWindowRateLimiter(new FixedWindowRateLimiterOptions
        {
            PermitLimit = permitLimit,
            Window = TimeSpan.FromSeconds(windowSeconds),
            QueueLimit = 0,
            AutoReplenishment = true
        });
    }

    public override TimeSpan? IdleDuration => _fallback.IdleDuration;

    public override RateLimiterStatistics? GetStatistics() => _fallback.GetStatistics();

    protected override RateLimitLease AttemptAcquireCore(int permitCount)
    {
        if (permitCount <= 0)
            return new StaticLease(true, null);

        if (_redis is { IsConnected: true })
        {
            try
            {
                var result = (RedisResult[]?)_redis.GetDatabase().ScriptEvaluate(
                    IncrementScript,
                    keys: new RedisKey[] { _key },
                    values: new RedisValue[] { _windowSeconds });

                if (result is { Length: 2 })
                {
                    var count = (long)result[0];
                    var ttl = Math.Max(1, (long)result[1]);
                    return count <= _permitLimit
                        ? new StaticLease(true, null)
                        : new StaticLease(false, TimeSpan.FromSeconds(ttl));
                }
            }
            catch
            {
                // Fall back to in-memory limiter if Redis errors transiently
            }
        }

        return _fallback.AttemptAcquire(permitCount);
    }

    protected override async ValueTask<RateLimitLease> AcquireAsyncCore(int permitCount, CancellationToken cancellationToken)
    {
        if (permitCount <= 0)
            return new StaticLease(true, null);

        if (_redis is { IsConnected: true })
        {
            try
            {
                var result = (RedisResult[]?)await _redis.GetDatabase().ScriptEvaluateAsync(
                    IncrementScript,
                    keys: new RedisKey[] { _key },
                    values: new RedisValue[] { _windowSeconds });

                if (result is { Length: 2 })
                {
                    var count = (long)result[0];
                    var ttl = Math.Max(1, (long)result[1]);
                    if (count <= _permitLimit)
                        return new StaticLease(true, null);

                    return new StaticLease(false, TimeSpan.FromSeconds(ttl));
                }
            }
            catch
            {
                // Fall back to in-memory limiter if Redis errors transiently
            }
        }

        return await _fallback.AcquireAsync(permitCount, cancellationToken);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) _fallback.Dispose();
        base.Dispose(disposing);
    }

    private sealed class StaticLease : RateLimitLease
    {
        private readonly TimeSpan? _retryAfter;

        public StaticLease(bool isAcquired, TimeSpan? retryAfter)
        {
            IsAcquired = isAcquired;
            _retryAfter = retryAfter;
        }

        public override bool IsAcquired { get; }

        public override IEnumerable<string> MetadataNames =>
            _retryAfter.HasValue ? new[] { MetadataName.RetryAfter.Name } : Array.Empty<string>();

        public override bool TryGetMetadata(string metadataName, out object? metadata)
        {
            if (_retryAfter.HasValue && metadataName == MetadataName.RetryAfter.Name)
            {
                metadata = _retryAfter.Value;
                return true;
            }
            metadata = null;
            return false;
        }
    }
}

