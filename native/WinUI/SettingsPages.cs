using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media.Imaging;
using System.Globalization;
using Windows.Storage.Streams;

namespace WinPlay.Desktop;

internal sealed partial class MainWindow
{
    private void ConnectionPage()
    {
        var mode = new SelectorBar();
        foreach (string id in new[] { "wired-mode","wireless-mode" })
        {
            var item = new SelectorBarItem { Tag = id };
            mode.Items.Add(item);
            Bind(id,x =>
            {
                item.Text = x.Str("text");
                item.IsEnabled = !x.Flag("disabled");
                if (x.Flag("checked")) mode.SelectedItem = item;
            });
        }
        AutomationProperties.SetName(mode,T("连接方式"));
        mode.SelectionChanged += (_,_) =>
        {
            if (mode.SelectedItem?.Tag is string id && !fields.GetValueOrDefault(id).Flag("checked"))
                Send(new("click", id));
        };
        var phone = Stack(Choice("targetBluetooth","iPhone"),ActionButton("refresh-bt"),
            Label("自动模式优先使用上次成功显示画面的iPhone。",12,true));
        Group("接收端",Row("状态",Value("status")),Value("status-detail"),
            Row("连接方式",mode),Value("connection-help"),Conditional("wireless-phone",phone));
        Group("应用",Choice("language","语言"),Toggle("autoStartUsb","USB接入时自动启动CarPlay"),
            Choice("closeBehavior","关闭主窗口时"),Choice("theme","外观"));
        Conditional("wired-phone",Group("USB直连",Choice("targetUsb","USB设备"),
            Split(Value("wired-status"),ActionButton("refresh-wired")),Value("wired-detail")));
        var network = Stack(Row("网络连接",Value("network-status")),Value("network-help"),
            Actions(ActionButton("refresh-network"),ActionButton("network-auto"),ActionButton("network-action")),
            Details("network-advanced","手动选择网卡（高级）",Choice("networkInterface","网络接口"),
                Label("通常无需修改。只列出适合当前模式的网卡；更改后应用并重新连接。",12,true)));
        Conditional("wireless-fields",Group("无线网络",Choice("wirelessMode","无线模式"),
            Toggle("autoReconnect","无线连接被动断开时自动重连"),
            Label("仅在已有CarPlay连接被动断开后回连上次的iPhone。主动停止接收或断开连接时不重连。",12,true),
            Edit("ssid","网络名称（SSID）",32),Edit("password","网络密码",63),
            Conditional("network-fields",network),Number("channel","信道"),Edit("lanAccessPointMac","接入点BSSID（可选）",17),
            Actions(ActionButton("read-network"),ActionButton("hotspot-settings"),ActionButton("bluetooth-settings")),
            Value("network-result"),Value("lan-guide"),Value("wireless-help")));
    }

    private void DisplayPage()
    {
        var monitor = Options("displayId",250);
        AutomationProperties.SetName(monitor,T("显示位置"));
        Group("显示器",Row("显示位置",Actions(monitor,ActionButton("refresh-displays"))),Value("display-limit"));
        Group("视频分辨率",Choice("resolutionPreset","分辨率"),
            Conditional("custom-size",Stack(Number("width","宽度（像素）"),Number("height","高度（像素）"))),
            Toggle("strictPixels","严格按屏幕物理像素显示"),Value("physical-pixels-status"),
            Row("请求像素",Value("request-pixels")),Value("display-error"));
        Group("流畅度",Choice("fps","最高帧率"),Value("fps-fallback"),
            Details("","接收统计",Row("请求帧率",Value("metric-request")),Row("本次尝试",Value("metric-attempt")),
                Row("收到视频",Value("metric-received")),Row("解码输出",Value("metric-decoded")),Value("video-size")),
            Label("CarPlay的“智能缩放显示”可能改变界面大小，请在iPhone上调整。",12,true));
    }

    private Slider Range(string id,string caption)
    {
        bool seek = id == "seek", dragging = false;
        var slider = new Slider { IsThumbToolTipEnabled = !seek };
        AutomationProperties.SetName(slider,T(caption));
        AutomationProperties.SetAutomationId(slider,id);
        Bind(id,x =>
        {
            slider.IsEnabled = !x.Flag("disabled");
            slider.Minimum = x.Num("min",0);
            slider.Maximum = Math.Max(slider.Minimum+1,x.Num("max",100));
            slider.StepFrequency = x.Num("step",1);
            if (!dragging && double.TryParse(x.Str("value"),CultureInfo.InvariantCulture,out double number)) slider.Value = number;
        });
        void Commit() => Send(new(seek ? "change" : "input", id, value: Math.Round(slider.Value).ToString(CultureInfo.InvariantCulture)));
        slider.ValueChanged += (_,_) => { if (!seek || !dragging) Commit(); };
        slider.AddHandler(UIElement.PointerPressedEvent,new PointerEventHandler((_,_) => dragging = true),true);
        void EndDrag(object sender,PointerRoutedEventArgs args)
        {
            if (!dragging) return;
            dragging = false;
            if (seek) Commit();
        }
        slider.AddHandler(UIElement.PointerReleasedEvent,new PointerEventHandler(EndDrag),true);
        slider.AddHandler(UIElement.PointerCaptureLostEvent,new PointerEventHandler(EndDrag),true);
        return slider;
    }

    private Grid Volume(string id,string title,string labelId)
    {
        var slider = Range(id,title);
        var value = Value(labelId);
        value.Width = 46;
        value.TextAlignment = TextAlignment.Right;
        var name = Label(title);
        name.Width = 100;
        var row = new Grid { ColumnSpacing = 12 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition());
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(slider,1);
        Grid.SetColumn(value,2);
        row.Children.Add(name);
        row.Children.Add(slider);
        row.Children.Add(value);
        return row;
    }

    private void AudioPage()
    {
        Group("CarPlay声音",Toggle("audioEnabled","播放iPhone音频"),Volume("mediaVolume","媒体音量","media-label"),
            Volume("callVolume","通话音量","call-label"),Choice("outputDevice","输出设备"),Choice("inputDevice","输入设备"),
            Row("音乐传输格式",Value("actual-media-format")),ActionButton("refresh-audio"));
        var art = new Image { Width = 74, Height = 74 };
        Bind("artwork",x =>
        {
            SetVisible(art,!x.Flag("hidden"));
            if (x.Flag("hidden")) art.Source = null;
            else _ = SetArtwork(art,x.Str("value"));
        });
        var title = Value("track-title");
        title.FontSize = 16;
        title.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        Group("正在播放",Split(Stack(title,Value("track-artist")),art),Range("seek","正在播放"),
            Split(Value("progress"),Actions(ActionButton("previous"),ActionButton("playpause"),ActionButton("next"))));
    }

    private static async Task SetArtwork(Image art,string url)
    {
        if (!url.StartsWith("data:image/",StringComparison.Ordinal)) return;
        try
        {
            var source = new BitmapImage { DecodePixelWidth = 160 };
            art.Source = source;
            var data = Convert.FromBase64String(url[(url.IndexOf(',')+1)..]);
            using var stream = new InMemoryRandomAccessStream();
            using var writer = new DataWriter(stream);
            writer.WriteBytes(data);
            await writer.StoreAsync();
            writer.DetachStream();
            stream.Seek(0);
            await source.SetSourceAsync(stream);
        }
        catch (Exception ex) { Console.Error.WriteLine($"Media artwork {ex.HResult:X8}"); }
    }
}
