using System.Data;
using Dapper;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);

// 1. Database Connection (NpgsqlDataSource & IDbConnection for Dapper)
var connectionString = builder.Configuration.GetConnectionString("DefaultConnection")
    ?? "Host=localhost;Port=5432;Database=gudmarket_db;Username=appuser;Password=REDACTED_DB_PASSWORD";

var dataSource = new NpgsqlDataSourceBuilder(connectionString).Build();
builder.Services.AddSingleton(dataSource);
builder.Services.AddScoped<IDbConnection>(_ => dataSource.CreateConnection());

// 2. CORS Policy for Frontend (Vite: http://localhost:5173)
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
builder.Services.AddSwaggerGen();

var app = builder.Build();

// 3. Pipeline Configuration
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseCors("AllowFrontend");

// 4. Static Files for Evidence Uploads (/uploads/evidence)
var uploadsPath = Path.Combine(app.Environment.ContentRootPath, "wwwroot", "uploads", "evidence");
if (!Directory.Exists(uploadsPath))
{
    Directory.CreateDirectory(uploadsPath);
}
app.UseStaticFiles();

// 5. Database Health Check Endpoint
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

app.MapControllers();

app.Run();
