using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Windows.Storage;

namespace WinPlay.Desktop;

internal sealed partial class MainWindow
{
    private void PeripheralPage()
    {
        var voice = new Grid { ColumnSpacing = 12 };
        voice.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        voice.ColumnDefinitions.Add(new ColumnDefinition());
        voice.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var icon = new SymbolIcon(Symbol.Microphone) { Width = 32, VerticalAlignment = VerticalAlignment.Center };
        var copy = Stack(Label("Siri"), Label("模拟方向盘上的语音按键。", 12, true));
        copy.Spacing = 2;
        var siri = ActionButton("voice-button");
        Grid.SetColumn(copy, 1);
        Grid.SetColumn(siri, 2);
        voice.Children.Add(icon);
        voice.Children.Add(copy);
        voice.Children.Add(siri);

        FrameworkElement Mapping(string caption, string value)
        {
            var line = Label(value, 12, true);
            line.FontFamily = new FontFamily("Consolas");
            line.IsTextSelectionEnabled = true;
            line.TextWrapping = TextWrapping.Wrap;
            var pair = Stack(Label(caption, 13), line);
            pair.Spacing = 2;
            return pair;
        }

        Group("语音按键", voice,
            Details("", "按键映射",
                Mapping("IDEmu映射", "ControlElementsMFL.CPTTButton1 · 1298 (0x0512)"),
                Mapping("CarPlay动作", "requestSiri · buttonDown + buttonUp")));

        var dial = knob = new KnobControl(Send);
        AutomationProperties.SetName(dial, T("旋钮"));
        var press = ActionButton("knob-press");
        dial.BindPress(press);
        Bind("knob", field => dial.Update(field.Num("angle"), field.Flag("turning"),
            field.Flag("pressed"), field.Flag("disabled")));

        var directions = Stack(Toggle("wheelReverseVertical", "上下方向反转"),
            Toggle("wheelReverseHorizontal", "左右方向反转"));
        Bind("knob-wheel-directions", field =>
            directions.Visibility = field.Flag("hidden") ? Visibility.Collapsed : Visibility.Visible);
        var commands = Stack(
            Actions(ActionButton("knob-left"), ActionButton("knob-right"), press, ActionButton("knob-back")),
            Toggle("wheelAsKnob", "鼠标滚轮代替旋钮"), directions);
        var panel = new Grid { ColumnSpacing = 16, RowSpacing = 12 };
        panel.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        panel.ColumnDefinitions.Add(new ColumnDefinition());
        panel.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        panel.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        panel.Children.Add(dial);
        panel.Children.Add(commands);
        Grid.SetColumn(commands, 1);
        panel.SizeChanged += (_, args) =>
        {
            bool stacked = args.NewSize.Width < 455;
            Grid.SetColumnSpan(dial, stacked ? 2 : 1);
            Grid.SetRow(commands, stacked ? 1 : 0);
            Grid.SetColumn(commands, stacked ? 0 : 1);
            Grid.SetColumnSpan(commands, stacked ? 2 : 1);
        };
        Group("旋钮", panel,
            Details("", "旋钮映射",
                Mapping("IDEmu映射", "ControlElementsMFL.CRotarySteps · 3120 (0x0C30)"),
                Mapping("按压映射", "ControlElementsMFL.CRotaryPress · 3121 (0x0C31)"),
                Mapping("CarPlay动作", "hidSendReport · wheel / select"),
                Label("映射名称参考IDEmu的MOST HMI映射。", 12, true)));
        Group("返回", Toggle("simulationBackEnabled", "鼠标右键返回"));
    }

    private void AboutPage()
    {
        Group("关于WinPlay",
            Row("版本", Value("about-version")),
            Row("运行架构", Value("architecture")),
            Row("开源许可", Label("GPL-3.0-or-later", 14, true)),
            Row("项目主页", ActionButton("project-home")));
        Group("软件更新",
            Toggle("automatic-updates", "自动检查更新"),
            Actions(ActionButton("check-updates"), ActionButton("release-notes"), ActionButton("download-update", true)),
            Value("update-status"), Value("update-detail"));

        var logs = Value("logs");
        logs.IsTextSelectionEnabled = true;
        logs.FontFamily = new FontFamily("Consolas");
        logs.FontSize = 12;
        logs.TextWrapping = TextWrapping.Wrap;
        logs.MaxLines = 0;
        logs.HorizontalAlignment = HorizontalAlignment.Stretch;
        var viewer = new ScrollViewer
        {
            MaxHeight = 260, Content = logs,
            HorizontalScrollMode = ScrollMode.Disabled,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto
        };
        var recent = Details("recent-logs", "最近日志", viewer);
        recent.Expanding += (_, _) => viewer.DispatcherQueue.TryEnqueue(() =>
            viewer.ChangeView(null, viewer.ScrollableHeight, null, true));
        Group("日志",
            Actions(ActionButton("open-log"), ActionButton("export-diagnostics")),
            recent, Value("log-result"),
            Details("authentication", "认证文件",
                Row("状态", Value("auth-status")),
                Actions(ActionButton("import-auth"), ActionButton("open-auth"), ActionButton("refresh-status")),
                Value("auth-result"), Label("安装包内置认证文件，本机导入的配套文件优先使用。", 12, true)));
    }

    private void DonationPage()
    {
        var codes = new Grid { ColumnSpacing = 10 };
        void AddCode(string method, string title)
        {
            int index = codes.ColumnDefinitions.Count;
            codes.ColumnDefinitions.Add(new ColumnDefinition());
            var source = new BitmapImage();
            var preview = new Image { Source = source, Stretch = Stretch.Uniform, MaxHeight = 195 };
            var name = Label(title);
            var hint = Label("点击放大", 12, true);
            name.TextAlignment = hint.TextAlignment = TextAlignment.Center;
            var button = new Button
            {
                Content = Stack(name, preview, hint), Padding = new Thickness(10),
                HorizontalAlignment = HorizontalAlignment.Stretch,
                HorizontalContentAlignment = HorizontalAlignment.Stretch,
                VerticalAlignment = VerticalAlignment.Stretch
            };
            AutomationProperties.SetName(button, T(title + "，点击放大"));
            button.Click += async (_, _) =>
            {
                var root = button.XamlRoot;
                if (root == null) return;
                var dialog = new ContentDialog
                {
                    XamlRoot = root, RequestedTheme = button.ActualTheme,
                    Title = T(title), CloseButtonText = T("关闭"),
                    Content = new Image
                    {
                        Source = source, Stretch = Stretch.Uniform,
                        Width = Math.Clamp(root.Size.Width - 96, 160, 400),
                        MaxHeight = Math.Clamp(root.Size.Height - 200, 160, 520)
                    }
                };
                try { await dialog.ShowAsync(); }
                catch (System.Runtime.InteropServices.COMException) { /* A dialog is already open or the window closed. */ }
            };
            Grid.SetColumn(button, index);
            codes.Children.Add(button);
            _ = LoadDonationCode(Path.Combine(uiDir, "donation", method + ".jpg"), source, button);
        }
        AddCode("wechat", "微信支付");
        AddCode("alipay", "支付宝");
        AddCode("alipayhk", "AlipayHK");
        Group("支持WinPlay", Label("感谢你支持WinPlay的持续开发。", 13, true), codes);
        Group("PayPal", Row("RoyRoylyl", ActionButton("donation-paypal", true)));
    }

    private static async Task LoadDonationCode(string path, BitmapImage image, Button button)
    {
        button.IsEnabled = false;
        try
        {
            var file = await StorageFile.GetFileFromPathAsync(path);
            using var stream = await file.OpenReadAsync();
            await image.SetSourceAsync(stream);
            button.IsEnabled = true;
        }
        catch (Exception ex) { Console.Error.WriteLine($"Donation image {ex.HResult:X8}"); }
    }
}
