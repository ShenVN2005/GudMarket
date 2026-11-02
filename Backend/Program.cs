using System.Data;
using System.Text;
using Backend.Features.Auth;
using Backend.Features.Orders;
using Backend.Features.Payments;
using Backend.Features.Products;
using Dapper;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);

// Load local secrets if present (ignored by git)
builder.Configuration.AddJsonFile("appsettings.Local.json", optional: true, reloadOnChange: true);

// 1. Database Connection (NpgsqlDataSource & IDbConnection for Dapper)
var connectionString = builder.Configuration.GetConnectionString("DefaultConnection")
    ?? "Host=localhost;Port=5432;Database=gudmarket_db;Username=appuser;Password=REDACTED_DB_PASSWORD";

var dataSource = new NpgsqlDataSourceBuilder(connectionString).Build();
builder.Services.AddSingleton(dataSource);
builder.Services.AddScoped<IDbConnection>(_ => dataSource.CreateConnection());

// 2. JWT Authentication & Authorization
var jwtSecret = builder.Configuration["Jwt:Secret"] ?? "REDACTED_JWT_SECRET";
var jwtIssuer = builder.Configuration["Jwt:Issuer"] ?? "GudMarket";
var jwtAudience = builder.Configuration["Jwt:Audience"] ?? "GudMarketApp";

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = jwtIssuer,
            ValidAudience = jwtAudience,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret))
        };
    });

builder.Services.AddAuthorization();
builder.Services.AddHostedService<EscrowCronWorker>();

// 3. CORS Policy for Frontend (Vite: http://localhost:5173)
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowFrontend", policy =>
    {
        policy.WithOrigins("http://localhost:5173", "http://127.0.0.1:5173")
              .AllowAnyHeader()
              .AllowAnyMethod()
              .AllowCredentials();
    });
});

builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new OpenApiInfo { Title = "GudMarket API", Version = "v1" });
    c.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Description = "Nhập token JWT theo định dạng: Bearer {token}",
        Name = "Authorization",
        In = ParameterLocation.Header,
        Type = SecuritySchemeType.ApiKey,
        Scheme = "Bearer"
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

// 4. Pipeline Configuration
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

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
        return Results.Json(new
        {
            status = "unhealthy",
            error = ex.Message
        }, statusCode: 503);
    }
})
.WithName("GetDbHealth");

// 7. Feature Endpoints Mapping
app.MapAuthEndpoints();
app.MapProductEndpoints();
app.MapOrderEndpoints();
app.MapPayOsEndpoints();

app.MapControllers();

app.Run();
