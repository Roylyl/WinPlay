using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using System.Globalization;
using System.Text.Json;
using Windows.Foundation;

namespace WinPlay.Desktop;

internal sealed partial class MainWindow
{
    private static void SetVisible(FrameworkElement element,bool show) =>
        element.Visibility = show ? Visibility.Visible : Visibility.Collapsed;

    private static Style StyleFor(string key) => (Style)Application.Current.Resources[key];

    private TextBlock Label(string text,double size = 14,bool muted = false)
    {
        var label = new TextBlock
        {
            Text = T(text), FontSize = size, TextWrapping = TextWrapping.Wrap,
            VerticalAlignment = VerticalAlignment.Center
        };
        if (muted) label.Style = StyleFor("SecondaryLabel");
        return label;
    }

    private TextBlock Value(string id)
    {
        var value = Label("",13,true);
        Bind(id,x =>
        {
            value.Text = x.Str("text");
            SetVisible(value,!x.Flag("hidden") && value.Text.Length != 0);
        });
        return value;
    }

    private static StackPanel Stack(params FrameworkElement[] elements)
    {
        var panel = new StackPanel { Spacing = 10 };
        foreach (var child in elements) panel.Children.Add(child);
        return panel;
    }

    private static Grid Split(FrameworkElement left, FrameworkElement right)
    {
        var row = new Grid { ColumnSpacing = 14, MinHeight = 32 };
        row.ColumnDefinitions.Add(new ColumnDefinition());
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(right,1);
        right.HorizontalAlignment = HorizontalAlignment.Right;
        left.VerticalAlignment = right.VerticalAlignment = VerticalAlignment.Center;
        row.Children.Add(left);
        row.Children.Add(right);
        return row;
    }

    private FrameworkElement Row(string title,FrameworkElement control)
    {
        var label = Label(title);
        if (control is ComboBox or ToggleSwitch or TextBox or PasswordBox or NumberBox or Slider)
            AutomationProperties.SetLabeledBy(control,label);
        if (control is TextBlock value)
        {
            value.MaxWidth = 360;
            value.TextAlignment = TextAlignment.Right;
        }
        return Split(label,control);
    }

    private StackPanel Group(string caption,params FrameworkElement[] elements)
    {
        var title = Label(caption);
        title.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
        var card = new Border { Style = StyleFor("SettingsCard"), Child = Stack(elements) };
        var group = Stack(title,card);
        group.Spacing = 8;
        body.Children.Add(group);
        return group;
    }

    private TElement Conditional<TElement>(string id,TElement element) where TElement : FrameworkElement
    {
        Bind(id,x => SetVisible(element,!x.Flag("hidden")));
        return element;
    }

    private Button ActionButton(string id,bool accent = false)
    {
        var button = new Button();
        if (accent) button.Style = StyleFor("AccentButtonStyle");
        AutomationProperties.SetAutomationId(button,id);
        Bind(id,x =>
        {
            button.Content = x.Str("text");
            button.IsEnabled = !x.Flag("disabled");
            SetVisible(button,!x.Flag("hidden"));
        });
        if (id != "knob-press") button.Click += (_,_) => Send(new("click", id));
        return button;
    }

    private static FrameworkElement Actions(params FrameworkElement[] elements)
    {
        var panel = new ActionPanel();
        foreach (var child in elements) panel.Children.Add(child);
        return panel;
    }

    private Expander Details(string id,string title,params FrameworkElement[] elements)
    {
        var panel = new Expander
        {
            Header = T(title), Content = Stack(elements), HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Stretch
        };
        if (id != "")
        {
            Bind(id,x =>
            {
                panel.IsExpanded = x.Flag("open");
                SetVisible(panel,!x.Flag("hidden"));
            });
            panel.Expanding += (_,_) => Send(new("details", id, open: true));
            panel.Collapsed += (_,_) => Send(new("details", id, open: false));
        }
        return panel;
    }

    private FrameworkElement Toggle(string id,string caption)
    {
        // Keep the text separate so only the native switch can receive a toggle.
        var toggle = new ToggleSwitch
        {
            OffContent = null, OnContent = null, MinWidth = 0, Width = 40,
            MinHeight = 0, Height = 20, Padding = new Thickness(0)
        };
        toggle.Resources["ToggleSwitchPreContentMargin"] = 0d;
        toggle.Resources["ToggleSwitchPostContentMargin"] = 0d;
        AutomationProperties.SetAutomationId(toggle,id);
        var row = Row(caption,toggle);
        Bind(id,x =>
        {
            toggle.IsEnabled = !x.Flag("disabled");
            toggle.IsOn = x.Flag("checked");
            SetVisible(row,!x.Flag("hidden"));
        });
        toggle.Toggled += (_,_) => Send(new("change", id, value: toggle.IsOn));
        return row;
    }

    private void StartOnEnter(Control field)
    {
        field.KeyDown += (_,e) =>
        {
            if (e.Key != Windows.System.VirtualKey.Enter || e.Handled || startButton?.IsEnabled != true) return;
            if (new[] { Windows.System.VirtualKey.Control, Windows.System.VirtualKey.Shift, Windows.System.VirtualKey.Menu }
                .Any(key => Microsoft.UI.Input.InputKeyboardSource.GetKeyStateForCurrentThread(key)
                    .HasFlag(Windows.UI.Core.CoreVirtualKeyStates.Down))) return;
            e.Handled = true;
            // Commit the edit first. The existing start handler awaits pending settings saves.
            startButton.Focus(FocusState.Keyboard);
            DispatcherQueue.TryEnqueue(() => Send(new("click", "start")));
        };
    }

    private ComboBox Options(string id,double maxWidth = 315)
    {
        var combo = new ComboBox { MinWidth = 160, MaxWidth = maxWidth, HorizontalContentAlignment = HorizontalAlignment.Stretch };
        AutomationProperties.SetAutomationId(combo,id);
        Bind(id,x =>
        {
            combo.IsEnabled = !x.Flag("disabled");
            var options = x.Get("options");
            if (options.ValueKind != JsonValueKind.Array) return;
            int selected = -1, index = 0;
            foreach (var option in options.EnumerateArray())
            {
                if (index == combo.Items.Count) combo.Items.Add(new ComboBoxItem());
                var entry = (ComboBoxItem)combo.Items[index];
                entry.Content = option.Str("text");
                entry.IsEnabled = !option.Flag("disabled");
                entry.Tag = option.Str("value");
                if (option.Str("value") == x.Str("value")) selected = index;
                index++;
            }
            while (combo.Items.Count > index) combo.Items.RemoveAt(combo.Items.Count-1);
            combo.SelectedIndex = selected;
        });
        combo.SelectionChanged += (_,_) =>
        {
            if (combo.SelectedItem is ComboBoxItem { Tag: string value, IsEnabled: true })
                Send(new("change", id, value));
        };
        return combo;
    }

    private FrameworkElement Choice(string id,string caption) => Conditional(id,Row(caption,Options(id)));

    private FrameworkElement Number(string id,string caption)
    {
        var box = new NumberBox { SpinButtonPlacementMode = NumberBoxSpinButtonPlacementMode.Inline, Width = 160 };
        StartOnEnter(box);
        AutomationProperties.SetAutomationId(box,id);
        Bind(id,x =>
        {
            box.Minimum = x.Num("min",0);
            box.Maximum = x.Num("max",int.MaxValue);
            box.SmallChange = x.Num("step",1);
            box.IsEnabled = !x.Flag("disabled");
            box.Value = double.TryParse(x.Str("value"),CultureInfo.InvariantCulture,out var n) ? n : double.NaN;
        });
        box.ValueChanged += (_,args) =>
        {
            string value = double.IsFinite(args.NewValue) ? Math.Round(args.NewValue).ToString(CultureInfo.InvariantCulture) : "";
            Send(new("input", id, value));
            Send(new("change", id, value));
        };
        return Conditional(id,Row(caption,box));
    }

    private FrameworkElement Edit(string id, string caption,int limit)
    {
        Control field = id == "password" ? new PasswordBox { MaxLength = limit } : new TextBox { MaxLength = limit };
        field.Width = 255;
        StartOnEnter(field);
        AutomationProperties.SetAutomationId(field,id);
        var label = Label(caption);
        if (id is "ssid" or "password") Bind(id+"-label",x => label.Text = x.Str("text"));
        AutomationProperties.SetLabeledBy(field,label);
        string Current() => field is PasswordBox secret ? secret.Password : ((TextBox)field).Text;
        bool edited = false;
        void Input()
        {
            if (applying) return;
            edited = true;
            Send(new("input", id, value: Current()));
        }
        Bind(id,x =>
        {
            field.IsEnabled = !x.Flag("disabled");
            if (edited && field.FocusState != FocusState.Unfocused) return;
            if (field is PasswordBox secret)
            {
                secret.PlaceholderText = x.Str("placeholder");
                if (secret.Password != x.Str("value")) secret.Password = x.Str("value");
            }
            else
            {
                var text = (TextBox)field;
                text.PlaceholderText = x.Str("placeholder");
                if (text.Text != x.Str("value")) text.Text = x.Str("value");
            }
        });
        if (field is PasswordBox password) password.PasswordChanged += (_,_) => Input();
        else ((TextBox)field).TextChanging += (_,_) => Input();
        field.LostFocus += (_,_) =>
        {
            if (!edited) return;
            edited = false;
            Send(new("change", id, value: Current()));
        };
        return Conditional(id,Split(label,field));
    }
}

// Native buttons keep their measured sizes when localized or scaled.
internal sealed class ActionPanel : Panel
{
    private Size LayoutButtons(double width,bool measure)
    {
        double x = 0, y = 0, line = 0, used = 0;
        foreach (var button in Children)
        {
            if (button.Visibility == Visibility.Collapsed) continue;
            if (measure) button.Measure(new Size(width,double.PositiveInfinity));
            var size = button.DesiredSize;
            if (x > 0 && x + size.Width > width)
            {
                y += line + 8;
                x = line = 0;
            }
            if (!measure) button.Arrange(new Rect(x,y,size.Width,size.Height));
            line = Math.Max(line,size.Height);
            used = Math.Max(used,x + size.Width);
            x += size.Width + 8;
        }
        return new Size(used,y+line);
    }

    protected override Size MeasureOverride(Size availableSize) => LayoutButtons(availableSize.Width,true);
    protected override Size ArrangeOverride(Size finalSize) { LayoutButtons(finalSize.Width,false); return finalSize; }
}
