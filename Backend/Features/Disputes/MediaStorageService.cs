using System.Security.Cryptography;
using System.Text;

namespace Backend.Features.Disputes;

public sealed record StoredMediaResult(string Url, string RelativeUrl);
public sealed record PresignedUploadResult(string UploadUrl, string PublicUrl, int ExpiresInSeconds);

public sealed class MediaStorageService
{
    public const long MaxFileBytes = 50L * 1024 * 1024;
    private static readonly HashSet<string> AllowedExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".jpg", ".jpeg", ".png", ".webp", ".mp4", ".mov", ".webm"
    };

    private readonly IWebHostEnvironment _env;
    private readonly IConfiguration _config;

    public MediaStorageService(IWebHostEnvironment env, IConfiguration config)
    {
        _env = env;
        _config = config;
    }

    private static readonly HashSet<string> ImageExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".jpg", ".jpeg", ".png", ".webp"
    };

    private static readonly HashSet<string> VideoExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".mp4", ".mov", ".webm"
    };

    public static bool IsAllowedExtension(string? ext) =>
        !string.IsNullOrEmpty(ext) && AllowedExtensions.Contains(ext);

    public static string? DetectSafeImageExtension(ReadOnlySpan<byte> header)
    {
        if (header.Length >= 3 && header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF)
            return ".jpg";
        if (header.Length >= 8 && header[..8].SequenceEqual(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }))
            return ".png";
        if (header.Length >= 12 && header[..4].SequenceEqual("RIFF"u8) && header[8..12].SequenceEqual("WEBP"u8))
            return ".webp";
        return null;
    }

    public static bool HasValidMagicBytes(ReadOnlySpan<byte> header, string ext)
    {
        var normalized = ext.ToLowerInvariant();
        if (ImageExtensions.Contains(normalized))
            return DetectSafeImageExtension(header) != null;

        return normalized switch
        {
            ".mp4" => header.Length >= 8 && header[4..8].SequenceEqual("ftyp"u8),
            ".mov" => header.Length >= 8 && (
                header[4..8].SequenceEqual("ftyp"u8) ||
                header[4..8].SequenceEqual("moov"u8) ||
                header[4..8].SequenceEqual("mdat"u8) ||
                header[4..8].SequenceEqual("wide"u8) ||
                header[4..8].SequenceEqual("free"u8)),
            ".webm" => header.Length >= 4 && header[..4].SequenceEqual(new byte[] { 0x1A, 0x45, 0xDF, 0xA3 }),
            _ => false
        };
    }

    public async Task<(StoredMediaResult? Result, string? Error)> SaveLocalAsync(IFormFile? file, string? type)
    {
        if (file == null || file.Length == 0)
            return (null, "Vui lòng chọn file tải lên");

        if (file.Length > MaxFileBytes)
            return (null, "Kích thước file tối đa 50MB");

        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (!IsAllowedExtension(ext))
            return (null, "Định dạng file không hỗ trợ (.jpg, .png, .webp, .mp4, .mov, .webm)");

        var header = new byte[16];
        int bytesRead;
        await using (var readStream = file.OpenReadStream())
        {
            bytesRead = await readStream.ReadAsync(header.AsMemory(0, header.Length));
        }

        if (!HasValidMagicBytes(header.AsSpan(0, bytesRead), ext))
            return (null, "Nội dung tệp không khớp với định dạng ảnh/video cho phép");

        // Save images using their actual detected format extension (e.g. WebP saved as .jpg -> .webp)
        var targetExt = ImageExtensions.Contains(ext)
            ? (DetectSafeImageExtension(header.AsSpan(0, bytesRead)) ?? ext)
            : ext;

        // shortcut: local disk upload fallback stays active until ObjectStorage ENV vars (R2/S3/MinIO) are configured
        var subfolder = type?.ToLowerInvariant() switch
        {
            "products" => "products",
            "chat" => "chat",
            _ => "evidence"
        };
        var uploadsDir = Path.Combine(_env.ContentRootPath, "wwwroot", "uploads", subfolder);
        if (!Directory.Exists(uploadsDir))
            Directory.CreateDirectory(uploadsDir);

        var fileName = $"{Guid.NewGuid():N}{targetExt}";
        var filePath = Path.Combine(uploadsDir, fileName);

        await using (var outStream = new FileStream(filePath, FileMode.Create))
        {
            await file.CopyToAsync(outStream);
        }

        var relativeUrl = $"/uploads/{subfolder}/{fileName}";
        var apiPublicUrl = _config["Frontend:ApiPublicUrl"]?.TrimEnd('/');
        var url = !string.IsNullOrWhiteSpace(apiPublicUrl) ? $"{apiPublicUrl}{relativeUrl}" : relativeUrl;

        return (new StoredMediaResult(url, relativeUrl), null);
    }

    public (PresignedUploadResult? Result, string? Error, int StatusCode) TryCreatePresignedPutUrl(
        string? fileName,
        long fileSizeBytes,
        string? type)
    {
        if (fileSizeBytes <= 0 || fileSizeBytes > MaxFileBytes)
            return (null, "Kích thước file phải từ 1 byte đến 50MB", StatusCodes.Status400BadRequest);

        var ext = Path.GetExtension(fileName ?? string.Empty).ToLowerInvariant();
        if (!IsAllowedExtension(ext))
            return (null, "Định dạng file không hỗ trợ (.jpg, .png, .webp, .mp4, .mov, .webm)", StatusCodes.Status400BadRequest);

        var endpoint = _config["ObjectStorage:Endpoint"];
        var bucket = _config["ObjectStorage:Bucket"];
        var accessKey = _config["ObjectStorage:AccessKey"];
        var secretKey = _config["ObjectStorage:SecretKey"];
        var region = _config["ObjectStorage:Region"] ?? "auto";
        var publicBase = _config["ObjectStorage:PublicBaseUrl"]?.TrimEnd('/');

        if (string.IsNullOrWhiteSpace(endpoint) || string.IsNullOrWhiteSpace(bucket)
            || string.IsNullOrWhiteSpace(accessKey) || string.IsNullOrWhiteSpace(secretKey))
        {
            return (null, "Object Storage (R2/S3) chưa được cấu hình; sử dụng upload cục bộ /api/uploads", StatusCodes.Status501NotImplemented);
        }

        var subfolder = string.Equals(type, "products", StringComparison.OrdinalIgnoreCase) ? "products" : "evidence";
        var objectKey = $"{subfolder}/{Guid.NewGuid():N}{ext}";
        const int expires = 300;
        var uploadUrl = CreateSigV4PresignedUrl(endpoint, bucket, objectKey, region, accessKey, secretKey, DateTime.UtcNow, expires);
        var publicUrl = !string.IsNullOrWhiteSpace(publicBase)
            ? $"{publicBase}/{objectKey}"
            : $"{endpoint.TrimEnd('/')}/{bucket}/{objectKey}";

        return (new PresignedUploadResult(uploadUrl, publicUrl, expires), null, StatusCodes.Status200OK);
    }

    public static string CreateSigV4PresignedUrl(
        string endpoint,
        string bucket,
        string objectKey,
        string region,
        string accessKey,
        string secretKey,
        DateTime utcNow,
        int expiresSeconds = 300)
    {
        var baseUri = new Uri(endpoint.TrimEnd('/'));
        var dateStamp = utcNow.ToString("yyyyMMdd");
        var amzDate = utcNow.ToString("yyyyMMddTHHmmssZ");
        var credentialScope = $"{dateStamp}/{region}/s3/aws4_request";
        var canonicalUri = $"/{bucket}/{objectKey}";

        var queryParams = new SortedDictionary<string, string>(StringComparer.Ordinal)
        {
            ["X-Amz-Algorithm"] = "AWS4-HMAC-SHA256",
            ["X-Amz-Credential"] = $"{accessKey}/{credentialScope}",
            ["X-Amz-Date"] = amzDate,
            ["X-Amz-Expires"] = expiresSeconds.ToString(),
            ["X-Amz-SignedHeaders"] = "host"
        };

        var canonicalQuery = string.Join("&", queryParams.Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"));
        var canonicalRequest = $"PUT\n{canonicalUri}\n{canonicalQuery}\nhost:{baseUri.Authority}\n\nhost\nUNSIGNED-PAYLOAD";

        var reqHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonicalRequest))).ToLowerInvariant();
        var stringToSign = $"AWS4-HMAC-SHA256\n{amzDate}\n{credentialScope}\n{reqHash}";

        static byte[] Hmac(byte[] key, string data) => HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(data));
        var signingKey = Hmac(Hmac(Hmac(Hmac(Encoding.UTF8.GetBytes($"AWS4{secretKey}"), dateStamp), region), "s3"), "aws4_request");
        var signature = Convert.ToHexString(Hmac(signingKey, stringToSign)).ToLowerInvariant();

        return $"{endpoint.TrimEnd('/')}{canonicalUri}?{canonicalQuery}&X-Amz-Signature={signature}";
    }

    public static int RunSelfCheck()
    {
        if (!HasValidMagicBytes(new byte[] { 0xFF, 0xD8, 0xFF, 0xE0 }, ".jpg"))
            throw new Exception("Self-check failed: valid JPEG rejected.");
        if (!HasValidMagicBytes(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }, ".png"))
            throw new Exception("Self-check failed: valid PNG rejected.");
        if (!HasValidMagicBytes("RIFF\x00\x00\x00\x00WEBP"u8, ".webp"))
            throw new Exception("Self-check failed: valid WebP rejected.");
        if (!HasValidMagicBytes(new byte[] { 0x00, 0x00, 0x00, 0x18, (byte)'f', (byte)'t', (byte)'y', (byte)'p' }, ".mp4"))
            throw new Exception("Self-check failed: valid MP4 rejected.");
        if (!HasValidMagicBytes(new byte[] { 0x1A, 0x45, 0xDF, 0xA3 }, ".webm"))
            throw new Exception("Self-check failed: valid WebM rejected.");
        if (HasValidMagicBytes("<html>hello</html>"u8, ".jpg"))
            throw new Exception("Self-check failed: HTML disguised as .jpg was accepted.");
        if (DetectSafeImageExtension("RIFF\x00\x00\x00\x00WEBP"u8) != ".webp" || !HasValidMagicBytes("RIFF\x00\x00\x00\x00WEBP"u8, ".jpg"))
            throw new Exception("Self-check failed: WebP saved as .jpg should be accepted and normalized to .webp.");

        var presigned = CreateSigV4PresignedUrl(
            "https://r2.example.com", "gudmarket", "products/test.jpg", "auto",
            "AKIA_TEST", "SECRET_TEST", new DateTime(2026, 12, 4, 0, 0, 0, DateTimeKind.Utc), 300);
        if (!presigned.Contains("X-Amz-Algorithm=AWS4-HMAC-SHA256", StringComparison.Ordinal)
            || !presigned.Contains("X-Amz-Signature=", StringComparison.Ordinal))
            throw new Exception("Self-check failed: SigV4 presigned URL invalid.");

        Console.WriteLine("MediaStorageService self-check passed (7/7 assertions).");
        return 0;
    }
}
