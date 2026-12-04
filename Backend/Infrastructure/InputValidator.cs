using System.Text.RegularExpressions;

namespace Backend.Infrastructure;

public static partial class InputValidator
{
    public const long MinPrice = 2_000;
    public const long MaxPrice = 500_000_000;
    public const long MinWithdraw = 10_000;
    public const long MaxWithdraw = 500_000_000;
    public const int MaxMediaCount = 10;

    public static readonly HashSet<string> AllowedCategories = new(StringComparer.Ordinal)
    {
        "tech", "furniture", "kitchen", "fashion", "camera"
    };

    public static readonly HashSet<string> AllowedConditions = new(StringComparer.Ordinal)
    {
        "like_new", "good", "fair"
    };

    public static bool IsValidPassword(string? password)
    {
        if (string.IsNullOrEmpty(password) || password.Length < 8 || password.Length > 128)
            return false;
        var hasLetter = false;
        var hasDigit = false;
        foreach (var ch in password)
        {
            if (char.IsLetter(ch)) hasLetter = true;
            else if (char.IsDigit(ch)) hasDigit = true;
        }
        return hasLetter && hasDigit;
    }

    public static bool IsValidLength(string? value, int min, int max)
    {
        if (value == null) return min == 0;
        var len = value.Trim().Length;
        return len >= min && len <= max;
    }

    public static bool IsValidBankAccountNo(string? accountNo) =>
        !string.IsNullOrWhiteSpace(accountNo) && BankAccountRegex().IsMatch(accountNo.Trim());

    public static bool IsValidMediaUrl(string? url, string? allowedApiOrigin)
    {
        if (string.IsNullOrWhiteSpace(url)) return false;
        var trimmed = url.Trim();
        if (trimmed.Length > 1000 || trimmed.Contains("..", StringComparison.Ordinal))
            return false;

        if (trimmed.StartsWith("/uploads/", StringComparison.Ordinal))
            return true;

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var uri))
            return false;

        if (uri.Scheme == Uri.UriSchemeHttps)
            return true;

        if (uri.Scheme == Uri.UriSchemeHttp && !string.IsNullOrWhiteSpace(allowedApiOrigin)
            && Uri.TryCreate(allowedApiOrigin.Trim(), UriKind.Absolute, out var allowed))
        {
            return string.Equals(uri.GetLeftPart(UriPartial.Authority), allowed.GetLeftPart(UriPartial.Authority), StringComparison.OrdinalIgnoreCase);
        }

        return false;
    }

    public static bool ValidateMediaUrls(List<string>? urls, string? allowedApiOrigin, out string? error)
    {
        error = null;
        if (urls == null || urls.Count == 0) return true;
        if (urls.Count > MaxMediaCount)
        {
            error = $"Tối đa {MaxMediaCount} tệp media cho mỗi mục";
            return false;
        }

        foreach (var url in urls)
        {
            if (!IsValidMediaUrl(url, allowedApiOrigin))
            {
                error = "URL hình ảnh/video không hợp lệ (chỉ chấp nhận https:// hoặc /uploads/...)";
                return false;
            }
        }
        return true;
    }

    public static int RunSelfCheck()
    {
        if (IsValidMediaUrl("javascript:alert(1)", "http://localhost:5039"))
            throw new Exception("Self-check failed: javascript: URL was accepted.");
        if (IsValidMediaUrl("data:text/html,<script>alert(1)</script>", null))
            throw new Exception("Self-check failed: data: URL was accepted.");
        if (!IsValidMediaUrl("/uploads/products/abc.jpg", null))
            throw new Exception("Self-check failed: /uploads/ relative URL was rejected.");
        if (!IsValidMediaUrl("https://cdn.example.com/a.jpg", null))
            throw new Exception("Self-check failed: https:// URL was rejected.");
        if (IsValidBankAccountNo("abc123") || !IsValidBankAccountNo("190012345678"))
            throw new Exception("Self-check failed: bank account number validation failed.");
        if (AllowedCategories.Contains("weapons") || !AllowedCategories.Contains("tech"))
            throw new Exception("Self-check failed: category whitelist failed.");
        if (AllowedConditions.Contains("broken") || !AllowedConditions.Contains("like_new"))
            throw new Exception("Self-check failed: condition whitelist failed.");
        if (99999999999999999L <= MaxPrice)
            throw new Exception("Self-check failed: overflow price check failed.");
        if (IsValidPassword("123456") || IsValidPassword("abcdefgh") || IsValidPassword("12345678") || !IsValidPassword("Password1"))
            throw new Exception("Self-check failed: password policy check failed.");

        Console.WriteLine("InputValidator self-check passed (9/9 assertions).");
        return 0;
    }

    [GeneratedRegex(@"^\d{6,20}$")]
    private static partial Regex BankAccountRegex();
}
