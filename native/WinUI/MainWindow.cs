using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using System.Runtime.InteropServices;
using System.Text.Json;
using Windows.Graphics;
using WinRT.Interop;

namespace WinPlay.Desktop;

internal sealed partial class MainWindow : Window
{
    private static readonly (string Id, string Label, string Glyph)[] Pages =
    [
        ("connection","连接","\uE8EA"), ("display","显示","\uE7F4"),
        ("audio","音频","\uE767"), ("peripheral","模拟","\uE720"),
        ("about","关于","\uE946"), ("donation","捐赠","\uEB51")
    ];
    private readonly Action<DesktopEvent> send;
    private readonly string uiDir;
    private readonly Dictionary<string,JsonElement> fields = new();
    private readonly Dictionary<string,List<Action<JsonElement>>> observers = new();
    private JsonElement translations;
    private readonly Grid root = new();
    private readonly NavigationView navigation = new()
    {
        IsSettingsVisible = false, IsBackButtonVisible = NavigationViewBackButtonVisible.Collapsed,
        IsBackEnabled = false, IsTitleBarAutoPaddingEnabled = false,
        PaneDisplayMode = NavigationViewPaneDisplayMode.Left, OpenPaneLength = 188,
        IsPaneOpen = true, CompactPaneLength = 48
    };
    private readonly StackPanel body = new() { Spacing = 20, Padding = new Thickness(28,20,28,30), MaxWidth = 960 };
    private readonly ScrollViewer scroll = new() { HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled };
    private readonly Border footer = new() { Padding = new Thickness(28,14,28,16) };
    private readonly TextBlock status = new() { FontSize = 12, TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center };
    private readonly Ellipse light = new() { Width = 8, Height = 8, VerticalAlignment = VerticalAlignment.Center };
    private readonly InfoBar notice = new() { IsClosable = false, Margin = new Thickness(28,0,28,6) };
    private KnobControl? knob;
    private Button? startButton;
    private string page = "connection";
    private bool applying, shown, shuttingDown, closingDialog, hidden;

    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(nint hwnd);

    public MainWindow(JsonElement launch, Action<DesktopEvent> send)
    {
        this.send = send;
        uiDir = launch.Str("uiDir");
        Title = "WinPlay";
        AppWindow.SetIcon(launch.Str("icon"));
        if (Microsoft.UI.Composition.SystemBackdrops.MicaController.IsSupported())
            SystemBackdrop = new MicaBackdrop();
        root.RequestedTheme = launch.Flag("dark") ? ElementTheme.Dark : ElementTheme.Light;
        Content = root;

        var titleBar = new TitleBar
        {
            Title = Title,
            IconSource = new BitmapIconSource { UriSource = new Uri(System.IO.Path.Combine(uiDir,"winplay.png")), ShowAsMonochrome = false }
        };
        ExtendsContentIntoTitleBar = true;
        SetTitleBar(titleBar);
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition());
        root.Children.Add(titleBar);
        Grid.SetRow(navigation,1);
        root.Children.Add(navigation);
        var paneFooter = new Grid { ColumnSpacing = 4, Margin = new Thickness(0,8,8,22) };
        paneFooter.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(48) });
        paneFooter.ColumnDefinitions.Add(new ColumnDefinition());
        paneFooter.Children.Add(light);
        Grid.SetColumn(status,1);
        paneFooter.Children.Add(status);
        navigation.PaneFooter = paneFooter;
        navigation.PaneClosing += (_,_) => status.Visibility = Visibility.Collapsed;
        navigation.PaneOpening += (_,_) => status.Visibility = Visibility.Visible;
        foreach (var item in Pages)
            navigation.MenuItems.Add(new NavigationViewItem { Content = item.Label, Tag = item.Id, Icon = new FontIcon { Glyph = item.Glyph } });
        navigation.SelectedItem = navigation.MenuItems[0];
        navigation.SelectionChanged += (_,args) =>
        {
            if (!applying && args.SelectedItem is NavigationViewItem { Tag: string id } && id != page)
            {
                Send(new("navigate", id));
                Navigate(id);
            }
        };
        scroll.Content = body;
        var layout = new Grid();
        layout.RowDefinitions.Add(new RowDefinition());
        layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        layout.Children.Add(scroll);
        Grid.SetRow(notice,1);
        Grid.SetRow(footer,2);
        layout.Children.Add(notice);
        layout.Children.Add(footer);
        navigation.Content = layout;

        var scale = GetDpiForWindow(WindowNative.GetWindowHandle(this))/96d;
        var work = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        int w = Math.Min((int)(960*scale), work.Width);
        int h = Math.Min((int)(746*scale), work.Height);
        AppWindow.MoveAndResize(new RectInt32(work.X+(work.Width-w)/2, work.Y+(work.Height-h)/2, w,h));
        if (AppWindow.Presenter is OverlappedPresenter presenter)
        {
            presenter.PreferredMinimumWidth = Math.Min(w,(int)(720*scale));
            presenter.PreferredMinimumHeight = Math.Min(h,(int)(470*scale));
        }
        root.SizeChanged += (_,args) =>
        {
            const double collapseAt = 820;
            if ((args.PreviousSize.Width < collapseAt) != (args.NewSize.Width < collapseAt) || args.PreviousSize.Width == 0)
                navigation.IsPaneOpen = args.NewSize.Width >= collapseAt;
        };
        AppWindow.Closing += (_,args) =>
        {
            if (shuttingDown) return;
            args.Cancel = true;
            RequestClose();
        };
        Activated += (_,args) =>
        {
            bool focused = args.WindowActivationState != WindowActivationState.Deactivated;
            if (!focused) knob?.Reset();
            if (!shuttingDown) send(new("focus", focused: focused));
        };
    }

    private async void RequestClose()
    {
        if (closingDialog || shuttingDown) return;
        string action = fields.GetValueOrDefault("closeBehavior").Str("value","ask");
        bool remember = false;
        if (action == "ask")
        {
            closingDialog = true;
            var check = new CheckBox { Content = T("不再提示") };
            var dialog = new ContentDialog
            {
                XamlRoot = root.XamlRoot, RequestedTheme = root.RequestedTheme, Title = T("关闭WinPlay"),
                Content = Stack(Label("关闭主窗口时要执行什么操作？"),check),
                PrimaryButtonText = T("最小化到托盘"), SecondaryButtonText = T("退出WinPlay"),
                CloseButtonText = T("取消"), DefaultButton = ContentDialogButton.Primary
            };
            try
            {
                var result = await dialog.ShowAsync();
                if (result == ContentDialogResult.None) return;
                action = result == ContentDialogResult.Primary ? "minimize" : "exit";
                remember = check.IsChecked == true;
            }
            catch (COMException) { return; } // Another native dialog is still open.
            finally { closingDialog = false; }
        }
        Send(new("closeMain", action: action, remember: remember));
    }

    public void Reveal()
    {
        hidden = false;
        if (!shown) return;
        if (AppWindow.Presenter is OverlappedPresenter { State: OverlappedPresenterState.Minimized } p) p.Restore();
        AppWindow.Show();
        Activate();
    }

    public void HideToTray() { hidden = true; AppWindow.Hide(); }
    public void Shutdown() { shuttingDown = true; Close(); }

    private void Send(DesktopEvent action)
    {
        if (!applying && !shuttingDown) send(action);
    }

    private void ApplyTheme(bool dark)
    {
        root.RequestedTheme = dark ? ElementTheme.Dark : ElementTheme.Light;
        if (!AppWindowTitleBar.IsCustomizationSupported()) return;
        var bar = AppWindow.TitleBar;
        // Caption buttons otherwise follow Windows even when the app uses the opposite theme.
        bool highContrast = new Windows.UI.ViewManagement.AccessibilitySettings().HighContrast;
        bar.ButtonForegroundColor = highContrast ? null : dark ? Colors.White : Colors.Black;
        bar.ButtonInactiveForegroundColor = highContrast ? null : dark ? Colors.LightGray : Colors.DimGray;
    }

    private string T(string key) => translations.Str(key,key);
    private void Bind(string id, Action<JsonElement> callback)
    {
        if (!observers.TryGetValue(id,out var list)) observers[id] = list = new();
        list.Add(callback);
        if (fields.TryGetValue(id,out var value)) callback(value);
    }

    public void Apply(JsonElement message)
    {
        var updates = message.Get("fields");
        if (updates.ValueKind != JsonValueKind.Object) return;
        applying = true;
        try
        {
            foreach (var change in updates.EnumerateObject()) fields[change.Name] = change.Value.Clone();
            if (message.Get("translations").ValueKind == JsonValueKind.Object)
            {
                translations = message.Get("translations").Clone();
                ApplyTheme(message.Flag("dark"));
                for (int i = 0; i < Pages.Length; i++)
                    ((NavigationViewItem)navigation.MenuItems[i]).Content = T(Pages[i].Label);
                BuildPage(false);
            }
            else
            {
                foreach (var change in updates.EnumerateObject())
                    if (observers.TryGetValue(change.Name,out var list))
                        foreach (var apply in list) apply(change.Value);
            }
        }
        finally { applying = false; }
        if (!shown)
        {
            shown = true;
            if (!hidden) Reveal();
        }
    }

    public void Navigate(string id)
    {
        int index = Array.FindIndex(Pages,p => p.Id == id);
        if (index < 0 || page == id) return;
        knob?.Reset();
        applying = true;
        try
        {
            page = id;
            navigation.SelectedItem = navigation.MenuItems[index];
            BuildPage(true);
        }
        finally { applying = false; }
    }

    private void BuildPage(bool resetScroll)
    {
        observers.Clear();
        knob = null;
        body.Children.Clear();
        var heading = Label(Pages.First(item => item.Id == page).Label,28);
        heading.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        body.Children.Add(heading);
        switch (page)
        {
            case "connection": ConnectionPage(); break;
            case "display": DisplayPage(); break;
            case "audio": AudioPage(); break;
            case "peripheral": PeripheralPage(); break;
            case "about": AboutPage(); break;
            case "donation": DonationPage(); break;
        }
        var running = Actions(ActionButton("stop"),ActionButton("show-video"));
        Bind("running-actions",x => SetVisible(running,!x.Flag("hidden")));
        startButton = ActionButton("start",true);
        footer.Child = Split(running,startButton);
        Bind("receiver-footer",x => SetVisible(footer,!x.Flag("hidden") && page is not ("about" or "donation")));
        Bind("side-status",x =>
        {
            status.Text = x.Str("text");
            ToolTipService.SetToolTip(light,status.Text);
            light.Fill = new SolidColorBrush(x.Flag("connected") ? Windows.UI.Color.FromArgb(255,14,165,122) : Colors.Gray);
        });
        Bind("toast",x =>
        {
            notice.Message = x.Str("text");
            notice.IsOpen = !x.Flag("hidden") && notice.Message.Length > 0;
        });
        if (resetScroll) scroll.ChangeView(null,0,null,true);
    }
}
