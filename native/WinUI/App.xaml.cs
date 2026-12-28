using Microsoft.UI.Xaml;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace WinPlay.Desktop;

internal static class Model
{
    public static JsonElement Get(this JsonElement data, string key) =>
        data.ValueKind == JsonValueKind.Object && data.TryGetProperty(key, out var value) ? value : default;
    public static string Str(this JsonElement data, string key, string fallback = "") =>
        data.Get(key) is { ValueKind: JsonValueKind.String } value ? value.GetString()! : fallback;
    public static bool Flag(this JsonElement data, string key) => data.Get(key).ValueKind == JsonValueKind.True;
    public static double Num(this JsonElement data, string key, double fallback = 0) =>
        data.Get(key) is { ValueKind: JsonValueKind.Number } value && value.TryGetDouble(out double result) ? result : fallback;
}

public partial class App : Application
{
    private MainWindow? main;
    private CarPlayWindow? video;
    private int videoId;
    private readonly StreamWriter output = new(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
    private bool ending;
    private readonly bool videoOnly = Environment.GetCommandLineArgs().Contains("--video-only");

    public App()
    {
        // Some third-party IMEs crash during WebView2 teardown. This thread
        // hosts only the CarPlay canvas. Settings keep normal text input.
        if (videoOnly) ImmDisableIME(0);
        InitializeComponent();
    }

    [DllImport("imm32.dll")]
    private static extern bool ImmDisableIME(uint threadId);

    [DllImport("shell32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string id);

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        if (!Environment.GetCommandLineArgs().Contains("--hosted"))
        {
            var launcher = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "WinPlay.exe"));
            if (File.Exists(launcher)) Process.Start(new ProcessStartInfo(launcher) { UseShellExecute = true });
            Exit();
            return;
        }
        SetCurrentProcessExplicitAppUserModelID("io.github.roylyl.winplay");
        UnhandledException += (_, e) => Console.Error.WriteLine(e.Exception);
        var queue = Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread();
        _ = Task.Run(async () =>
        {
            try
            {
                using var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
                while (await input.ReadLineAsync() is string line)
                {
                    var data = JsonSerializer.Deserialize(line, DesktopJson.Default.JsonElement);
                    if (!queue.TryEnqueue(() => Receive(data))) break;
                }
            }
            catch (IOException) { }
            finally { queue.TryEnqueue(Shutdown); }
        });
    }

    private void Send(DesktopEvent message)
    {
        if (ending) return;
        try { output.WriteLine(JsonSerializer.Serialize(message, DesktopJson.Default.DesktopEvent)); }
        catch (IOException) { Shutdown(); }
    }

    private void Shutdown()
    {
        if (ending) return;
        ending = true;
        video?.Shutdown();
        main?.Shutdown();
        Exit();
    }

    private void Receive(JsonElement message)
    {
        if (ending) return;
        int id = (int)message.Num("id");
        switch (message.Str("type"))
        {
            case "launch" when !videoOnly:
                main = new MainWindow(message, Send);
                Send(new("ready"));
                break;
            case "settings": main?.Apply(message); break;
            case "navigate": main?.Navigate(message.Str("id")); break;
            case "restore": main?.Reveal(); break;
            case "hide": main?.HideToTray(); break;
            case "shutdown": Shutdown(); break;
            case "videoOpen" when videoOnly:
                video?.Shutdown();
                videoId = id;
                try { video = new CarPlayWindow(message, Send); }
                catch (Exception ex)
                {
                    video = null;
                    Send(new("videoError", id, reason: $"WinUI {ex.HResult:X8}"));
                }
                break;
            case "videoClose":
                if (id != videoId) break;
                video?.Shutdown();
                video = null;
                break;
            default:
                if (id == videoId) video?.Handle(message);
                break;
        }
    }
}
