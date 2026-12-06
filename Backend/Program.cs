using System.Data;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading.RateLimiting;
using Backend.Features.Auth;
using Backend.Features.Chat;
using Backend.Features.Disputes;
using Backend.Features.Favorites;
using Backend.Features.Orders;
using Backend.Features.Payments;
using Backend.Features.Products;
using Backend.Features.Reviews;
using Backend.Features.Withdrawals;
using Backend.Infrastructure;
using Dapper;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;
using Npgsql;
using StackExchange.Redis;

if (args.Contains("--self-check-payos"))
{
    Environment.Exit(PayOsClient.RunSelfCheck());
}
if (args.Contains("--self-check-lockout"))
{
    Environment.Exit(LoginLockoutService.RunSelfCheck());
}
if (args.Contains("--self-check-validation"))
{
    var r1 = InputValidator.RunSelfCheck();
    var r2 = MediaStorageService.RunSelfCheck();
    Environment.Exit(r1 == 0 && r2 == 0 ? 0 : 1);
}

var builder = WebApplication.CreateBuilder(args);

// Allow image & video uploads up to 50MB
const long maxUploadBytes = 52_428_800; // 50MB
builder.WebHost.ConfigureKestrel(options =>
{
    options.Limits.MaxRequestBodySize = maxUploadBytes;
});
builder.Services.Configure<FormOptions>(options =>
{
    options.MultipartBodyLengthLimit = maxUploadBytes;
});

// Load local secrets if present (ignored by git)
builder.Configuration.AddJsonFile("appsettings.Local.json", optional: true, reloadOnChange: true);

// Configure Dapper to map snake_case column names to PascalCase properties
Dapper.DefaultTypeMap.MatchNamesWithUnderscores = true;

// 1. Database Connection (NpgsqlDataSource & IDbConnection for Dapper)
var connectionString = builder.Configuration.GetConnectionString("DefaultConnection");
if (string.IsNullOrWhiteSpace(connectionString))
    throw new InvalidOperationException("ConnectionStrings:DefaultConnection is required. Configure ConnectionStrings__DefaultConnection or Backend/appsettings.Local.json.");

if (!builder.Environment.IsDevelopment()
    && !builder.Configuration.GetValue<bool>("Database:AllowInsecureLocalConnection"))
{
    var csb = new NpgsqlConnectionStringBuilder(connectionString);
    if (!connectionString.Contains("SSL Mode", StringComparison.OrdinalIgnoreCase)
        && !connectionString.Contains("SslMode", StringComparison.OrdinalIgnoreCase))
    {
        csb.SslMode = SslMode.Require;
        connectionString = csb.ConnectionString;
    }
}

var dataSource = new NpgsqlDataSourceBuilder(connectionString).Build();
builder.Services.AddSingleton(dataSource);
builder.Services.AddScoped<IDbConnection>(_ => dataSource.CreateConnection());

// 1b. Redis Cache & ConnectionMultiplexer (optional in local fallback)
var redisConnection = builder.Configuration.GetConnectionString("Redis");
if (!string.IsNullOrWhiteSpace(redisConnection))
{
    var redisOptions = ConfigurationOptions.Parse(redisConnection);
    redisOptions.AbortOnConnectFail = false;

    builder.Services.AddSingleton<IConnectionMultiplexer>(_ =>
        ConnectionMultiplexer.Connect(redisOptions));
    builder.Services.AddStackExchangeRedisCache(options =>
    {
        options.ConfigurationOptions = redisOptions;
        options.InstanceName = "gudmarket:";
    });
}
else
{
    builder.Services.AddDistributedMemoryCache();
}

// 1c. SignalR + Redis Backplane
var signalRBuilder = builder.Services.AddSignalR();
if (!string.IsNullOrWhiteSpace(redisConnection))
{
    signalRBuilder.AddStackExchangeRedis(redisConnection, options =>
    {
        options.Configuration.ChannelPrefix = RedisChannel.Literal("gudmarket:signalr");
        options.Configuration.AbortOnConnectFail = false;
    });
}

// 2. JWT Authentication & Authorization
var jwtSecret = builder.Configuration["Jwt:Secret"];
var usedEphemeralJwtSecret = false;
if (string.IsNullOrWhiteSpace(jwtSecret) || jwtSecret.Length < 32)
{
    if (!builder.Environment.IsDevelopment())
        throw new InvalidOperationException("Jwt:Secret is required and must be at least 32 characters in non-Development environments.");

    jwtSecret = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
    usedEphemeralJwtSecret = true;
}

var jwtIssuer = builder.Configuration["Jwt:Issuer"] ?? "GudMarket";
var jwtAudience = builder.Configuration["Jwt:Audience"] ?? "GudMarketApp";
var accessTokenMinutes = Math.Clamp(builder.Configuration.GetValue<int?>("Jwt:AccessTokenMinutes") ?? 15, 5, 60);
var jwtSettings = new JwtSettings(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret)), jwtIssuer, jwtAudience, accessTokenMinutes);
builder.Services.AddSingleton(jwtSettings);

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ClockSkew = TimeSpan.FromSeconds(30),
            ValidIssuer = jwtSettings.Issuer,
            ValidAudience = jwtSettings.Audience,
            IssuerSigningKey = jwtSettings.SigningKey
        };

        options.Events = new JwtBearerEvents
        {
            OnMessageReceived = ctx =>
            {
                var accessToken = ctx.Request.Query["access_token"];
                if (!string.IsNullOrEmpty(accessToken) &&
                    ctx.HttpContext.Request.Path.StartsWithSegments("/hubs/chat"))
                {
                    ctx.Token = accessToken;
                }
                return Task.CompletedTask;
            },
            OnTokenValidated = async ctx =>
            {
                var redis = ctx.HttpContext.RequestServices.GetService<IConnectionMultiplexer>();
                if (redis is not { IsConnected: true }) return;

                var rdb = redis.GetDatabase();
                var jti = ctx.Principal?.FindFirstValue(JwtRegisteredClaimNames.Jti);
                if (!string.IsNullOrWhiteSpace(jti) && await rdb.KeyExistsAsync($"jwt:revoked:{jti}"))
                {
                    ctx.Fail("Token has been revoked.");
                    return;
                }

                var sub = ctx.Principal?.FindFirstValue(ClaimTypes.NameIdentifier);
                var iatRaw = ctx.Principal?.FindFirstValue(JwtRegisteredClaimNames.Iat);
                if (!string.IsNullOrWhiteSpace(sub) && long.TryParse(iatRaw, out var iat))
                {
                    var revokedBeforeVal = await rdb.StringGetAsync($"jwt:user_revoked_before:{sub}");
                    if (revokedBeforeVal.TryParse(out long revokedBefore) && iat <= revokedBefore)
                    {
                        ctx.Fail("User session has been revoked.");
                    }
                }
            }
        };
    });

builder.Services.AddAuthorization();
builder.Services.AddSingleton<LoginLockoutService>();
builder.Services.AddSingleton<MediaStorageService>();
builder.Services.AddSingleton<ProductCache>(sp => new ProductCache(
    sp.GetService<IConnectionMultiplexer>(),
    sp.GetRequiredService<IDistributedCache>(),
    sp.GetRequiredService<ILogger<ProductCache>>()));
builder.Services.AddHttpClient("PayOS", client =>
{
    client.BaseAddress = new Uri("https://api-merchant.payos.vn/");
    client.Timeout = TimeSpan.FromSeconds(10);
});
builder.Services.AddScoped<PayOsClient>();
builder.Services.AddHostedService<EscrowCronWorker>();

// 2b. Distributed Rate Limiting (Redis primary, in-memory fallback)
static string GetIpPartitionKey(HttpContext ctx) =>
    ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown";

static string GetUserOrIpPartitionKey(HttpContext ctx) =>
    ctx.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? GetIpPartitionKey(ctx);

static RateLimitPartition<string> CreateRedisPartition(HttpContext ctx, string key, int permitLimit, int windowSeconds)
{
    var redis = ctx.RequestServices.GetService<IConnectionMultiplexer>();
    return RateLimitPartition.Get(key, k => (RateLimiter)new RedisFixedWindowRateLimiter($"rl:{k}", permitLimit, windowSeconds, redis));
}

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = async (context, token) =>
    {
        if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
        {
            context.HttpContext.Response.Headers.RetryAfter =
                Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds)).ToString();
        }
        await context.HttpContext.Response.WriteAsJsonAsync(
            new { message = "Bạn gửi yêu cầu quá nhanh. Vui lòng thử lại sau giây lát." },
            cancellationToken: token);
    };

    options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(ctx =>
        CreateRedisPartition(ctx, $"global:{GetIpPartitionKey(ctx)}", 120, 60));

    options.AddPolicy("auth", ctx =>
        CreateRedisPartition(ctx, $"auth:{GetIpPartitionKey(ctx)}", 10, 60));

    options.AddPolicy("upload", ctx =>
        CreateRedisPartition(ctx, $"upload:{GetUserOrIpPartitionKey(ctx)}", 15, 60));

    options.AddPolicy("write", ctx =>
        CreateRedisPartition(ctx, $"write:{GetUserOrIpPartitionKey(ctx)}", 20, 60));

    options.AddPolicy("chat", ctx =>
        CreateRedisPartition(ctx, $"chat:{GetUserOrIpPartitionKey(ctx)}", 30, 60));
});

// 3. CORS Policy for Frontend
var configuredOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()?
    .Where(o => !string.IsNullOrWhiteSpace(o))
    .ToArray() ?? Array.Empty<string>();
if (configuredOrigins.Length == 0 && builder.Environment.IsDevelopment())
{
    configuredOrigins = new[] { "http://localhost:5173", "http://127.0.0.1:5173" };
}

builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowFrontend", policy =>
    {
        if (configuredOrigins.Length > 0)
        {
            policy.WithOrigins(configuredOrigins)
                  .AllowAnyHeader()
                  .AllowAnyMethod()
                  .AllowCredentials();
        }
    });
});

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new OpenApiInfo { Title = "GudMarket API", Version = "v1" });
    c.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Description = "Nhập trực tiếp chuỗi token (Swagger sẽ tự thêm tiền tố Bearer)",
        Name = "Authorization",
        In = ParameterLocation.Header,
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT"
    });
    c.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        {
            new OpenApiSecurityScheme
            {
                Reference = new OpenApiReference
                {
                    Type = ReferenceType.SecurityScheme,
                    Id = "Bearer"
                }
            },
            Array.Empty<string>()
        }
    });
});

var app = builder.Build();

if (usedEphemeralJwtSecret)
{
    app.Logger.LogWarning("Jwt:Secret is not configured; using an ephemeral Development signing key.");
}

// Auto-initialize DB Schema only in Development or when SEED_DEMO_DATA=true
var shouldSeedDemo = app.Environment.IsDevelopment()
    || string.Equals(builder.Configuration["SEED_DEMO_DATA"], "true", StringComparison.OrdinalIgnoreCase);

if (shouldSeedDemo)
{
    try
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IDbConnection>();
        var initSqlPath = Path.Combine(app.Environment.ContentRootPath, "Database", "init.sql");
        if (File.Exists(initSqlPath))
        {
            var sql = await File.ReadAllTextAsync(initSqlPath);
            await db.ExecuteAsync(sql);
            app.Logger.LogInformation("Database schema and seed data initialized successfully.");
        }
    }
    catch (Exception ex)
    {
        app.Logger.LogWarning(ex, "Could not auto-apply init.sql. Ensure database is running.");
    }
}

// 4. Pipeline Configuration
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}
else
{
    app.UseHsts();
    app.UseHttpsRedirection();
}

app.Use(async (ctx, next) =>
{
    ctx.Response.Headers["X-Content-Type-Options"] = "nosniff";
    ctx.Response.Headers["X-Frame-Options"] = "DENY";
    ctx.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
    await next();
});

app.UseCors("AllowFrontend");

// 5. Static Files for Evidence Uploads (/uploads/evidence)
var uploadsPath = Path.Combine(app.Environment.ContentRootPath, "wwwroot", "uploads", "evidence");
if (!Directory.Exists(uploadsPath))
{
    Directory.CreateDirectory(uploadsPath);
}
app.UseStaticFiles();

app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

// 6. Database Health Check Endpoint
app.MapGet("/api/health/db", async (IDbConnection db) =>
{
    try
    {
        var serverNow = await db.QuerySingleAsync<DateTime>("SELECT NOW();");
        return Results.Ok(new
        {
            status = "healthy",
            database = "PostgreSQL 16",
            server_now = serverNow
        });
    }
    catch (Exception ex)
    {
        app.Logger.LogError(ex, "Database health check failed");
        return Results.Json(new
        {
            status = "unhealthy"
        }, statusCode: 503);
    }
})
.WithName("GetDbHealth");

// 6b. Redis Health Check Endpoint
app.MapGet("/api/health/redis", async (IServiceProvider services) =>
{
    var redis = services.GetService<IConnectionMultiplexer>();
    if (redis == null || !redis.IsConnected)
    {
        return Results.Json(new
        {
            status = "unhealthy",
            redis = redis == null ? "not_configured" : "disconnected"
        }, statusCode: 503);
    }

    try
    {
        var latency = await redis.GetDatabase().PingAsync();
        return Results.Ok(new
        {
            status = "healthy",
            engine = "Redis 7",
            latency_ms = Math.Round(latency.TotalMilliseconds, 2)
        });
    }
    catch (Exception ex)
    {
        app.Logger.LogError(ex, "Redis health check failed");
        return Results.Json(new
        {
            status = "unhealthy"
        }, statusCode: 503);
    }
})
.WithName("GetRedisHealth");

// 7. Feature Endpoints Mapping
app.MapAuthEndpoints();
app.MapProductEndpoints();
app.MapOrderEndpoints();
app.MapPayOsEndpoints();
app.MapDisputeEndpoints();
app.MapFavoriteEndpoints();
app.MapReviewEndpoints();
app.MapChatEndpoints();
app.MapHub<ChatHub>("/hubs/chat");
app.MapWithdrawalEndpoints(app.Environment.IsDevelopment());

app.Run();
