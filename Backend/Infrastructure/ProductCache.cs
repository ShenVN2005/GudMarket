using System.Text.Json;
using Microsoft.Extensions.Caching.Distributed;
using StackExchange.Redis;

namespace Backend.Infrastructure;

public sealed class ProductCache
{
    private const string CatalogVersionKey = "products:catalog:ver";
    private readonly IConnectionMultiplexer? _redis;
    private readonly IDistributedCache _cache;
    private readonly ILogger<ProductCache> _logger;

    public ProductCache(IConnectionMultiplexer? redis, IDistributedCache cache, ILogger<ProductCache> logger)
    {
        _redis = redis;
        _cache = cache;
        _logger = logger;
    }

    public async Task<long> GetCatalogVersionAsync()
    {
        if (_redis is { IsConnected: true })
        {
            try
            {
                var val = await _redis.GetDatabase().StringGetAsync(CatalogVersionKey);
                if (val.TryParse(out long ver) && ver > 0) return ver;
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Redis catalog version read failed");
            }
        }

        try
        {
            var raw = await _cache.GetStringAsync(CatalogVersionKey);
            if (long.TryParse(raw, out var ver) && ver > 0) return ver;
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Distributed cache catalog version read failed");
        }

        return 0;
    }

    public async Task<T?> GetAsync<T>(string key)
    {
        try
        {
            var raw = await _cache.GetStringAsync(key);
            return string.IsNullOrEmpty(raw) ? default : JsonSerializer.Deserialize<T>(raw);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Cache read failed for key {Key}", key);
            return default;
        }
    }

    public async Task SetAsync<T>(string key, T value, TimeSpan ttl)
    {
        try
        {
            var json = JsonSerializer.Serialize(value);
            await _cache.SetStringAsync(key, json, new DistributedCacheEntryOptions
            {
                AbsoluteExpirationRelativeToNow = ttl
            });
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Cache write failed for key {Key}", key);
        }
    }

    public async Task InvalidateAsync(Guid? productId = null)
    {
        try
        {
            if (_redis is { IsConnected: true })
            {
                await _redis.GetDatabase().StringIncrementAsync(CatalogVersionKey);
            }
            else
            {
                var next = (await GetCatalogVersionAsync()) + 1;
                await _cache.SetStringAsync(CatalogVersionKey, next.ToString());
            }

            if (productId.HasValue)
            {
                await _cache.RemoveAsync($"product:{productId.Value}");
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Cache invalidation failed");
        }
    }
}

