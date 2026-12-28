// SPDX-License-Identifier: GPL-3.0-or-later
using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.Web.WebView2.Core;
using System.Runtime.InteropServices;
using System.Text.Json;
using Windows.Graphics;

namespace WinPlay.Desktop;

internal sealed class CarPlayWindow : Window
{
    private const string Host = "winplay-video.invalid";
    private const string Page = "https://" + Host + "/video-host.html";
    private readonly WebView2 surface = new() { DefaultBackgroundColor = Colors.Black };
    private readonly Action<DesktopEvent> send;
    private readonly int id;
    private readonly string language;
    private readonly nint hwnd;
    private readonly SubclassProc resizeProcedure;
    private readonly DispatcherTimer timeout = new() { Interval = TimeSpan.FromSeconds(15) };
    private bool ready, failed, disposed, confirming, strict, fullscreen;
    private int width, height;
    private double aspect;

    public CarPlayWindow(JsonElement options, Action<DesktopEvent> send)
    {
        this.send = send;
        id = options.GetProperty("id").GetInt32();
        language = options.GetProperty("language").GetString() ?? "zh-Hans";
        hwnd = WinRT.Interop.WindowNative.GetWindowHandle(this);
        Title = "WinPlay · CarPlay";
        Content = new Grid { Background = new SolidColorBrush(Colors.Black), Children = { surface } };
        AppWindow.SetIcon(options.GetProperty("icon").GetString()!);
        AppWindow.IsShownInSwitchers = false;
        resizeProcedure = Resize;
        if (!SetWindowSubclass(hwnd, resizeProcedure, 1, 0))
            throw new InvalidOperationException("CarPlay window sizing unavailable");
        uint border = 0xfffffffe; // DWMWA_COLOR_NONE, ignored by Windows 10.
        DwmSetWindowAttribute(hwnd, 34, ref border, sizeof(uint));
        AppWindow.Closing += (sender, args) =>
        {
            if (disposed) return;
            args.Cancel = true;
            if (!confirming) _ = ConfirmDisconnectAsync();
        };
        Activated += (_, args) =>
        {
            if (disposed) return;
            var focused = args.WindowActivationState != WindowActivationState.Deactivated;
            send(new("videoFocus", id, focused: focused));
            if (focused && !confirming && ready) surface.Focus(FocusState.Programmatic);
        };
        Layout(options);
        timeout.Tick += (_, _) => Fail("video-host-timeout");
        timeout.Start();
        _ = InitializeAsync(options.GetProperty("uiDir").GetString()!);
    }

    private async Task InitializeAsync(string uiDir)
    {
        try
        {
            // The installation directory can be read-only for a standard user.
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "WinPlay", "CarPlayWebView");
            Environment.SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", profile);
            await surface.EnsureCoreWebView2Async();
            if (disposed || failed) return;
            var core = surface.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsPinchZoomEnabled = false;
            core.Settings.IsSwipeNavigationEnabled = false;
            core.SetVirtualHostNameToFolderMapping(Host, uiDir, CoreWebView2HostResourceAccessKind.Deny);
            core.NavigationStarting += (_, e) => e.Cancel = ready || e.Uri != Page;
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            core.NavigationCompleted += (_, e) =>
            {
                if (!e.IsSuccess && !ready) Fail("video-navigation-" + e.WebErrorStatus);
            };
            core.ProcessFailed += (_, e) => Fail("video-process-" + e.ProcessFailedKind);
            core.WebMessageReceived += (_, e) =>
            {
                if (disposed || failed || e.Source != Page) return;
                using var document = JsonDocument.Parse(e.WebMessageAsJson);
                Receive(document.RootElement);
            };
            core.Navigate(Page);
        }
        catch (Exception ex)
        {
            Fail($"WebView2-initialization-0x{ex.HResult:X8}");
        }
    }

    private void Receive(JsonElement message)
    {
        if (!message.TryGetProperty("command", out var command)) return;
        switch (command.GetString())
        {
            case "host-ready":
                if (ready) return;
                timeout.Stop();
                ready = true;
                SendViewport();
                send(new("videoReady", id));
                return;
            case "host-unavailable":
                Fail("video-webcodecs-unavailable");
                return;
            case "video-size":
                int w = message.GetProperty("width").GetInt32();
                int h = message.GetProperty("height").GetInt32();
                if (w is < 1 or > 16384 || h is < 1 or > 16384) return;
                if (!strict && Math.Abs(aspect - (double)w / h) > 0.00001)
                {
                    aspect = (double)w / h;
                    var client = AppWindow.ClientSize;
                    int newHeight = Math.Max(1, (int)Math.Round(Math.Min(client.Width / aspect, client.Height)));
                    AppWindow.ResizeClient(new SizeInt32((int)Math.Round(newHeight * aspect), newHeight));
                }
                break;
            case "video-input-ready": case "video-visible": case "video-minimize":
            case "video-ack": case "video-recovery": case "request-keyframe":
            case "decoded": case "decode-error": case "touch": case "knob":
                break;
            default:
                return;
        }
        if (ready) send(new("videoInput", id, message: message.Clone()));
    }

    private void Fail(string reason)
    {
        if (disposed || failed) return;
        failed = true;
        timeout.Stop();
        send(new("videoError", id, reason: reason));
    }

    private void SendViewport()
    {
        if (!ready) return;
        surface.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(
            new VideoViewport(width, height, strict, fullscreen), DesktopJson.Default.VideoViewport));
    }

    private void Layout(JsonElement layout)
    {
        var position = new PointInt32(layout.GetProperty("x").GetInt32(), layout.GetProperty("y").GetInt32());
        width = layout.GetProperty("width").GetInt32();
        height = layout.GetProperty("height").GetInt32();
        fullscreen = layout.GetProperty("fullScreen").GetBoolean();
        strict = fullscreen || layout.GetProperty("strictPixels").GetBoolean();
        aspect = (double)width / height;
        if (AppWindow.Presenter.Kind == AppWindowPresenterKind.FullScreen)
            AppWindow.SetPresenter(AppWindowPresenterKind.Default);
        AppWindow.Move(position);
        if (fullscreen)
        {
            AppWindow.SetPresenter(AppWindowPresenterKind.FullScreen);
        }
        else
        {
            if (AppWindow.Presenter is OverlappedPresenter presenter)
            {
                presenter.IsMaximizable = false;
                presenter.IsResizable = !strict;
            }
            AppWindow.ResizeClient(new SizeInt32(width, height));
        }
        SendViewport();
    }

    public void Handle(JsonElement message)
    {
        if (disposed || failed) return;
        switch (message.GetProperty("type").GetString())
        {
            case "videoEvent":
                // The backend holds encoded data until the page acknowledges initialization.
                if (ready) surface.CoreWebView2.PostWebMessageAsJson(message.GetProperty("event").GetRawText());
                break;
            case "videoShow":
                if (!ready) return;
                AppWindow.IsShownInSwitchers = true;
                if (IsIconic(hwnd)) ShowWindow(hwnd, 9); // SW_RESTORE
                Activate();
                surface.Focus(FocusState.Programmatic);
                break;
            case "videoMinimize":
                ShowWindow(hwnd, 6); // SW_MINIMIZE also retains a full-screen window in the taskbar.
                break;
            case "videoHide":
                AppWindow.Hide();
                AppWindow.IsShownInSwitchers = false;
                break;
            case "videoLayout":
                Layout(message);
                break;
        }
    }

    private string Local(string simplified, string traditional, string english) =>
        language switch { "en" => english, "zh-Hant" => traditional, _ => simplified };

    private async Task ConfirmDisconnectAsync()
    {
        confirming = true;
        try
        {
            var dialog = new ContentDialog
            {
                XamlRoot = Content.XamlRoot,
                Title = Local("您确定要断开与iPhone的连接吗？", "您確定要中斷與iPhone的連線嗎？", "Disconnect from iPhone?"),
                Content = Local("断开后将关闭CarPlay画面，并停止接收。", "中斷後將關閉CarPlay畫面，並停止接收。",
                    "This closes the CarPlay window and stops the receiver."),
                PrimaryButtonText = Local("断开连接", "中斷連線", "Disconnect"),
                CloseButtonText = Local("取消", "取消", "Cancel"),
                DefaultButton = ContentDialogButton.Close
            };
            if (await dialog.ShowAsync() == ContentDialogResult.Primary && !disposed)
                send(new("videoStop", id));
        }
        catch (Exception) when (disposed) { }
        finally
        {
            confirming = false;
            if (!disposed) surface.Focus(FocusState.Programmatic);
        }
    }

    public void Shutdown()
    {
        if (disposed) return;
        disposed = true;
        timeout.Stop();
        RemoveWindowSubclass(hwnd, resizeProcedure, 1);
        surface.Close();
        Close();
    }

    // WM_SIZING edits Windows' proposed outer rectangle, so the title bar
    // never contributes to the aspect ratio and moving cannot grow the frame.
    private nint Resize(nint window, uint message, nuint edge, nint data, nuint subclass, nuint reference)
    {
        if (message != 0x0214 || strict || edge is < 1 or > 8 || data == 0 || aspect <= 0)
            return DefSubclassProc(window, message, edge, data);
        if (!GetClientRect(window, out var client) || !GetWindowRect(window, out var outer))
            return DefSubclassProc(window, message, edge, data);

        var bounds = Marshal.PtrToStructure<Rect>(data);
        int frameWidth = outer.Width - client.Width;
        int frameHeight = outer.Height - client.Height;
        int proposedWidth = bounds.Width - frameWidth;
        int proposedHeight = bounds.Height - frameHeight;
        double fitted = edge switch
        {
            1 or 2 => proposedWidth / aspect,
            3 or 6 => proposedHeight,
            _ => (proposedWidth * aspect + proposedHeight) / (aspect * aspect + 1)
        };
        uint dpi = GetDpiForWindow(window);
        int minimum = Math.Max(GetSystemMetricsForDpi(35, dpi) - frameHeight,
            (int)Math.Ceiling((GetSystemMetricsForDpi(34, dpi) - frameWidth) / aspect));
        int clientHeight = Math.Max(Math.Max(minimum, 1), (int)Math.Round(fitted));
        int totalWidth = (int)Math.Round(clientHeight * aspect) + frameWidth;
        int totalHeight = clientHeight + frameHeight;
        if (edge is 1 or 4 or 7) bounds.Left = bounds.Right - totalWidth;
        else bounds.Right = bounds.Left + totalWidth;
        if (edge is 3 or 4 or 5) bounds.Top = bounds.Bottom - totalHeight;
        else bounds.Bottom = bounds.Top + totalHeight;
        Marshal.StructureToPtr(bounds, data, false);
        return 1;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect
    {
        public int Left, Top, Right, Bottom;
        public readonly int Width => Right - Left;
        public readonly int Height => Bottom - Top;
    }

    private delegate nint SubclassProc(nint window, uint message, nuint edge, nint data, nuint subclass, nuint reference);
    [DllImport("comctl32.dll")] private static extern bool SetWindowSubclass(nint hwnd, SubclassProc proc, nuint subclass, nuint reference);
    [DllImport("comctl32.dll")] private static extern bool RemoveWindowSubclass(nint hwnd, SubclassProc proc, nuint subclass);
    [DllImport("comctl32.dll")] private static extern nint DefSubclassProc(nint hwnd, uint message, nuint wParam, nint lParam);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(nint hwnd, out Rect rect);
    [DllImport("user32.dll")] private static extern bool GetClientRect(nint hwnd, out Rect rect);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(nint hwnd);
    [DllImport("user32.dll")] private static extern int GetSystemMetricsForDpi(int index, uint dpi);
    [DllImport("user32.dll")] private static extern bool ShowWindow(nint hwnd, int command);
    [DllImport("user32.dll")] private static extern bool IsIconic(nint hwnd);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(nint hwnd, uint attribute, ref uint value, int size);
}
