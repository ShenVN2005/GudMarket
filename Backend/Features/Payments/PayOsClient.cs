using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Backend.Features.Payments;

public sealed record PayOsLinkResult(
    string BankName,
    string AccountNumber,
    string AccountName,
    string QrUrl,
    string? CheckoutUrl
);

public sealed record PayOsStatusResult(
    bool IsConfigured,
    bool IsPaid,
    string? Status,
    string? ErrorMessage,
    int ErrorStatusCode = 400
);

public sealed class PayOsClient
{
    private readonly IHttpClientFactory _httpFactory;
    private readonly IConfiguration _config;
    private readonly IHostEnvironment _env;
    private readonly ILogger<PayOsClient> _logger;

    public PayOsClient(
        IHttpClientFactory httpFactory,
        IConfiguration config,
        IHostEnvironment env,
        ILogger<PayOsClient> logger)
    {
        _httpFactory = httpFactory;
        _config = config;
        _env = env;
        _logger = logger;
    }

    public static string ComputeSignature(IReadOnlyDictionary<string, string> fields, string checksumKey)
    {
        var sorted = fields
            .OrderBy(kv => kv.Key, StringComparer.Ordinal)
            .Select(kv => $"{kv.Key}={kv.Value}");
        var dataStr = string.Join("&", sorted);

        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(checksumKey));
        var hashBytes = hmac.ComputeHash(Encoding.UTF8.GetBytes(dataStr));
        return Convert.ToHexString(hashBytes).ToLowerInvariant();
    }

    public static bool VerifyWebhookSignature(JsonElement dataElement, string? signature, string? checksumKey)
    {
        if (string.IsNullOrWhiteSpace(signature) || string.IsNullOrWhiteSpace(checksumKey))
            return false;

        if (dataElement.ValueKind != JsonValueKind.Object)
            return false;

        var fields = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var prop in dataElement.EnumerateObject())
        {
            fields[prop.Name] = prop.Value.ValueKind switch
            {
                JsonValueKind.Null or JsonValueKind.Undefined => string.Empty,
                JsonValueKind.String => prop.Value.GetString() ?? string.Empty,
                JsonValueKind.True => "true",
                JsonValueKind.False => "false",
                JsonValueKind.Number => prop.Value.GetRawText(),
                _ => prop.Value.GetRawText()
            };
        }

        var expectedHex = ComputeSignature(fields, checksumKey);
        var actualHex = signature.Trim().ToLowerInvariant();
        var expectedBytes = Encoding.UTF8.GetBytes(expectedHex);
        var actualBytes = Encoding.UTF8.GetBytes(actualHex);

        return expectedBytes.Length == actualBytes.Length
            && CryptographicOperations.FixedTimeEquals(expectedBytes, actualBytes);
    }

    public async Task<PayOsLinkResult> CreatePaymentLinkAsync(long orderCode, long amount, string description)
    {
        var clientId = _config["PayOS:ClientId"];
        var apiKey = _config["PayOS:ApiKey"];
        var checksumKey = _config["PayOS:ChecksumKey"];

        var bankName = _config["PayOS:FallbackBankName"] ?? string.Empty;
        var accountNumber = _config["PayOS:FallbackAccountNumber"] ?? string.Empty;
        var accountName = _config["PayOS:FallbackAccountName"] ?? string.Empty;
        string? checkoutUrl = null;
        string qrUrl = !string.IsNullOrWhiteSpace(accountNumber)
            ? $"https://img.vietqr.io/image/970422-{Uri.EscapeDataString(accountNumber)}-compact2.png?amount={amount}&addInfo={Uri.EscapeDataString(description)}&accountName={Uri.EscapeDataString(accountName)}"
            : string.Empty;

        if (!string.IsNullOrWhiteSpace(clientId) && !string.IsNullOrWhiteSpace(apiKey) && !string.IsNullOrWhiteSpace(checksumKey))
        {
            var baseUrl = _config["Frontend:BaseUrl"];
            if (string.IsNullOrWhiteSpace(baseUrl))
            {
                if (!_env.IsDevelopment())
                    throw new InvalidOperationException("Frontend:BaseUrl is required in non-Development environments.");
                baseUrl = "http://localhost:5173";
            }

            try
            {
                var http = _httpFactory.CreateClient("PayOS");
                using var reqMsg = new HttpRequestMessage(HttpMethod.Post, "v2/payment-requests");
                reqMsg.Headers.Add("x-client-id", clientId);
                reqMsg.Headers.Add("x-api-key", apiKey);
                reqMsg.Headers.Add("User-Agent", "GudMarket-App/1.0");

                var signature = ComputeSignature(new Dictionary<string, string>
                {
                    ["amount"] = amount.ToString(),
                    ["cancelUrl"] = baseUrl,
                    ["description"] = description,
                    ["orderCode"] = orderCode.ToString(),
                    ["returnUrl"] = baseUrl
                }, checksumKey);

                reqMsg.Content = JsonContent.Create(new
                {
                    orderCode,
                    amount,
                    description,
                    cancelUrl = baseUrl,
                    returnUrl = baseUrl,
                    signature
                });

                using var response = await http.SendAsync(reqMsg);
                if (response.IsSuccessStatusCode)
                {
                    var json = await response.Content.ReadFromJsonAsync<JsonElement>();
                    if (json.TryGetProperty("data", out var d))
                    {
                        if (d.TryGetProperty("accountNumber", out var accNo))
                            accountNumber = accNo.GetString() ?? accountNumber;
                        if (d.TryGetProperty("accountName", out var accNm))
                            accountName = accNm.GetString() ?? accountName;
                        if (d.TryGetProperty("checkoutUrl", out var chkUrl))
                            checkoutUrl = chkUrl.GetString();
                        if (d.TryGetProperty("qrCode", out var qrCodeStr))
                        {
                            var code = qrCodeStr.GetString();
                            if (!string.IsNullOrEmpty(code))
                            {
                                qrUrl = $"https://api.qrserver.com/v1/create-qr-code/?size=300x300&data={Uri.EscapeDataString(code)}";
                            }
                        }
                    }
                }
                else
                {
                    _logger.LogWarning("PayOS create-payment-link returned HTTP {StatusCode} for order {OrderCode}", (int)response.StatusCode, orderCode);
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "PayOS create-payment-link failed for order {OrderCode}", orderCode);
            }
        }

        return new PayOsLinkResult(bankName, accountNumber, accountName, qrUrl, checkoutUrl);
    }

    public async Task<PayOsStatusResult> CheckPaymentPaidAsync(long orderCode)
    {
        var clientId = _config["PayOS:ClientId"];
        var apiKey = _config["PayOS:ApiKey"];
        var isLiveConfigured = !string.IsNullOrWhiteSpace(clientId) && !string.IsNullOrWhiteSpace(apiKey);

        if (!isLiveConfigured)
        {
            var allowLocalMock = _env.IsDevelopment() && _config.GetValue<bool>("PayOS:AllowLocalMock");
            if (!allowLocalMock)
            {
                return new PayOsStatusResult(
                    IsConfigured: false,
                    IsPaid: false,
                    Status: null,
                    ErrorMessage: "Cổng thanh toán PayOS chưa được cấu hình",
                    ErrorStatusCode: StatusCodes.Status503ServiceUnavailable);
            }

            return new PayOsStatusResult(IsConfigured: false, IsPaid: true, Status: "PAID", ErrorMessage: null);
        }

        try
        {
            var http = _httpFactory.CreateClient("PayOS");
            using var reqMsg = new HttpRequestMessage(HttpMethod.Get, $"v2/payment-requests/{orderCode}");
            reqMsg.Headers.Add("x-client-id", clientId);
            reqMsg.Headers.Add("x-api-key", apiKey);
            reqMsg.Headers.Add("User-Agent", "GudMarket-App/1.0");

            using var response = await http.SendAsync(reqMsg);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("PayOS status check returned HTTP {StatusCode} for order {OrderCode}", (int)response.StatusCode, orderCode);
                return new PayOsStatusResult(
                    IsConfigured: true,
                    IsPaid: false,
                    Status: null,
                    ErrorMessage: "Không thể kiểm tra trạng thái thanh toán từ payOS. Vui lòng thử lại sau giây lát!");
            }

            var json = await response.Content.ReadFromJsonAsync<JsonElement>();
            string? payOsStatus = null;
            if (json.TryGetProperty("data", out var d) && d.TryGetProperty("status", out var st))
                payOsStatus = st.GetString();

            if (payOsStatus != "PAID")
            {
                return new PayOsStatusResult(
                    IsConfigured: true,
                    IsPaid: false,
                    Status: payOsStatus,
                    ErrorMessage: $"Hệ thống ngân hàng/payOS chưa ghi nhận thanh toán (Trạng thái hiện tại: {payOsStatus ?? "PENDING"}). Vui lòng hoàn tất chuyển khoản và thử lại!");
            }

            return new PayOsStatusResult(IsConfigured: true, IsPaid: true, Status: "PAID", ErrorMessage: null);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "PayOS status check error for order {OrderCode}", orderCode);
            return new PayOsStatusResult(
                IsConfigured: true,
                IsPaid: false,
                Status: null,
                ErrorMessage: "Lỗi kết nối tới cổng thanh toán payOS. Vui lòng thử lại sau giây lát!");
        }
    }

    public static int RunSelfCheck()
    {
        const string key = "test_checksum_key_32_bytes_minimum!";
        using var doc = JsonDocument.Parse("""
        {
          "orderCode": 100042,
          "amount": 500000,
          "description": "GM100042",
          "accountNumber": "12345678",
          "reference": "FT26001",
          "currency": "VND",
          "code": "00"
        }
        """);

        var validSig = ComputeSignature(new Dictionary<string, string>
        {
            ["accountNumber"] = "12345678",
            ["amount"] = "500000",
            ["code"] = "00",
            ["currency"] = "VND",
            ["description"] = "GM100042",
            ["orderCode"] = "100042",
            ["reference"] = "FT26001"
        }, key);

        if (!VerifyWebhookSignature(doc.RootElement, validSig, key))
            throw new Exception("Self-check failed: valid PayOS webhook signature was rejected.");

        if (VerifyWebhookSignature(doc.RootElement, "0000" + validSig[4..], key))
            throw new Exception("Self-check failed: tampered signature was accepted.");

        if (VerifyWebhookSignature(doc.RootElement, null, key) || VerifyWebhookSignature(doc.RootElement, "", key))
            throw new Exception("Self-check failed: missing/blank signature was accepted.");

        using var tamperedDoc = JsonDocument.Parse("""
        {
          "orderCode": 100042,
          "amount": 999999,
          "description": "GM100042",
          "accountNumber": "12345678",
          "reference": "FT26001",
          "currency": "VND",
          "code": "00"
        }
        """);

        if (VerifyWebhookSignature(tamperedDoc.RootElement, validSig, key))
            throw new Exception("Self-check failed: tampered amount matched old signature.");

        Console.WriteLine("PayOsClient self-check passed (4/4 assertions).");
        return 0;
    }
}
