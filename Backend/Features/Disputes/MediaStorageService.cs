namespace Backend.Features.Disputes;

public sealed record StoredMediaResult(string Url, string RelativeUrl);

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

    public static bool HasValidMagicBytes(ReadOnlySpan<byte> header, string ext)
    {
        var normalized = ext.ToLowerInvariant();
        return normalized switch
        {
            ".jpg" or ".jpeg" => header.Length >= 3 && header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF,
            ".png" => header.Length >= 8 && header[..8].SequenceEqual(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }),
            ".webp" => header.Length >= 12
                && header[..4].SequenceEqual("RIFF"u8)
                && header[8..12].SequenceEqual("WEBP"u8),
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
        if (string.IsNullOrEmpty(ext) || !AllowedExtensions.Contains(ext))
            return (null, "Định dạng file không hỗ trợ (.jpg, .png, .webp, .mp4, .mov, .webm)");

        var header = new byte[16];
        int bytesRead;
        await using (var readStream = file.OpenReadStream())
        {
            bytesRead = await readStream.ReadAsync(header.AsMemory(0, header.Length));
        }

        if (!HasValidMagicBytes(header.AsSpan(0, bytesRead), ext))
            return (null, "Nội dung tệp không khớp với định dạng ảnh/video cho phép");

        // shortcut: local disk upload fallback stays active until ObjectStorage (R2/S3) is integrated in Fix Task 8
        var subfolder = string.Equals(type, "products", StringComparison.OrdinalIgnoreCase) ? "products" : "evidence";
        var uploadsDir = Path.Combine(_env.ContentRootPath, "wwwroot", "uploads", subfolder);
        if (!Directory.Exists(uploadsDir))
            Directory.CreateDirectory(uploadsDir);

        var fileName = $"{Guid.NewGuid():N}{ext}";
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

        Console.WriteLine("MediaStorageService self-check passed (6/6 assertions).");
        return 0;
    }
}
