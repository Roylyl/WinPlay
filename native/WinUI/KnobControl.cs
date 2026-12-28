using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Markup;
using Microsoft.UI.Xaml.Media;
using Windows.Foundation;
using Windows.System;

namespace WinPlay.Desktop;

internal sealed class KnobControl : Grid
{
    private const double StepDegrees = 15;
    private readonly Action<DesktopEvent> send;
    private readonly RotateTransform rotation;
    private readonly Grid halo;
    private readonly Grid face;
    private readonly DispatcherTimer glowTimer = new() { Interval = TimeSpan.FromMilliseconds(220) };
    private Pointer? dragPointer;
    private double? previousAngle;
    private double remainder;
    private double reportedAngle;
    private bool disabled = true;
    private bool remoteTurning;
    private UIElement? pressOwner;
    private uint? pressPointer;
    private VirtualKey? pressKey;
    private bool suppressClick;

    public KnobControl(Action<DesktopEvent> send)
    {
        this.send = send;
        Width = Height = 112;
        VerticalAlignment = VerticalAlignment.Center;
        HorizontalAlignment = HorizontalAlignment.Center;
        UseSystemFocusVisuals = true;
        ManipulationMode = ManipulationModes.None;
        AutomationProperties.SetName(this, "旋钮");

        // ThemeResource keeps the dial in sync with the window's requested theme
        // and with system accent and high-contrast changes.
        var dial = (Grid)XamlReader.Load("""
            <Grid xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
                  xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
                <Grid x:Name="Halo" Visibility="Collapsed">
                    <Ellipse Stroke="{ThemeResource AccentFillColorDefaultBrush}" StrokeThickness="6" Opacity="0.18"/>
                    <Ellipse Margin="4" Stroke="{ThemeResource AccentFillColorDefaultBrush}" StrokeThickness="2"/>
                </Grid>
                <Ellipse Margin="6" Fill="{ThemeResource SubtleFillColorSecondaryBrush}"
                         Stroke="{ThemeResource CardStrokeColorDefaultBrush}"/>
                <Grid x:Name="Ticks" Margin="10" IsHitTestVisible="False"/>
                <Grid x:Name="Face" Margin="18" RenderTransformOrigin="0.5,0.5">
                    <Ellipse Margin="0,2,0,-2" Fill="#16000000"/>
                    <Ellipse Fill="{ThemeResource LayerFillColorDefaultBrush}"
                             Stroke="{ThemeResource CardStrokeColorDefaultBrush}"/>
                    <Ellipse Fill="{ThemeResource CardBackgroundFillColorDefaultBrush}" Margin="1"/>
                    <Border Width="4" Height="12" Margin="0,7,0,0" CornerRadius="2"
                            VerticalAlignment="Top" Background="{ThemeResource AccentFillColorDefaultBrush}"/>
                </Grid>
            </Grid>
            """);
        Children.Add(dial);
        halo = (Grid)dial.FindName("Halo");
        face = (Grid)dial.FindName("Face");
        rotation = new RotateTransform();
        face.RenderTransform = rotation;
        var ticks = (Grid)dial.FindName("Ticks");
        for (int i = 0; i < 24; i++)
        {
            var tick = (Border)XamlReader.Load("""
                <Border xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
                        Width="1.5" Height="3" VerticalAlignment="Top" CornerRadius="1"
                        Background="{ThemeResource TextFillColorSecondaryBrush}"/>
                """);
            tick.Opacity = i % 6 == 0 ? 0.86 : 0.48;
            tick.RenderTransform = new RotateTransform { CenterX = 0.75, CenterY = 46, Angle = i * StepDegrees };
            ticks.Children.Add(tick);
        }

        glowTimer.Tick += (_, _) => { glowTimer.Stop(); ShowGlow(); };
        PointerPressed += StartDrag;
        PointerMoved += MoveDrag;
        PointerReleased += (_, args) =>
        {
            if (dragPointer?.PointerId != args.Pointer.PointerId) return;
            Track(args.GetCurrentPoint(this).Position);
            EndDrag();
            args.Handled = true;
        };
        PointerCanceled += CancelDrag;
        PointerCaptureLost += CancelDrag;
        PreviewKeyDown += (_, args) =>
        {
            if (disabled) return;
            int steps = args.Key switch
            {
                VirtualKey.Right or VirtualKey.Up => 1,
                VirtualKey.Left or VirtualKey.Down => -1,
                _ => 0
            };
            if (steps == 0) return;
            args.Handled = true;
            Rotate(steps);
        };
        BindKeys(this);
        LostFocus += (_, _) => EndDrag();
        Unloaded += (_, _) => Reset();
        Update(0, false, false, true);
    }

    private void StartDrag(object sender, PointerRoutedEventArgs args)
    {
        var point = args.GetCurrentPoint(this);
        if (disabled || dragPointer != null || !point.Properties.IsLeftButtonPressed) return;
        Focus(FocusState.Pointer);
        if (!CapturePointer(args.Pointer)) return;
        dragPointer = args.Pointer;
        previousAngle = AngleAt(point.Position);
        remainder = 0;
        args.Handled = true;
    }

    private void MoveDrag(object sender, PointerRoutedEventArgs args)
    {
        if (dragPointer?.PointerId != args.Pointer.PointerId) return;
        if (!args.GetCurrentPoint(this).Properties.IsLeftButtonPressed) { EndDrag(); return; }
        // WinUI returns the newest point first. Process turns in time order,
        // including any changes of direction inside a coalesced pointer event.
        var samples = args.GetIntermediatePoints(this);
        for (int i = samples.Count - 1; i >= 0; i--) Track(samples[i].Position);
        args.Handled = true;
    }

    private double? AngleAt(Point point)
    {
        double x = point.X - ActualWidth / 2, y = point.Y - ActualHeight / 2;
        return x * x + y * y < 100 ? null : Math.Atan2(y, x) * 180 / Math.PI;
    }

    private void Track(Point point)
    {
        var before = previousAngle;
        previousAngle = AngleAt(point);
        if (before == null || previousAngle == null) { remainder = 0; return; }
        double delta = (previousAngle.Value - before.Value + 540) % 360 - 180;
        if (delta == 0) return;
        rotation.Angle = (rotation.Angle + delta) % 360;
        glowTimer.Stop();
        glowTimer.Start();
        ShowGlow();
        if (Math.Sign(remainder) != Math.Sign(delta)) remainder = 0;
        remainder += delta;
        int steps = (int)(remainder / StepDegrees);
        if (steps == 0) return;
        remainder -= steps * StepDegrees;
        Rotate(steps);
    }

    private void Rotate(int steps)
    {
        EndPress();
        send(new("rotate", steps: steps));
    }

    private void CancelDrag(object sender, PointerRoutedEventArgs args)
    {
        if (dragPointer?.PointerId == args.Pointer.PointerId) EndDrag();
    }

    private void EndDrag()
    {
        if (dragPointer is not { } pointer) return;
        dragPointer = null;
        ReleasePointerCapture(pointer);
        rotation.Angle = reportedAngle;
    }

    public void BindPress(Button button)
    {
        // Button handles pointer events internally and supplies its own capture.
        // Observe handled events as well so a long hold preserves its duration.
        button.AddHandler(PointerPressedEvent, new PointerEventHandler((_, e) =>
        {
            if (e.GetCurrentPoint(button).Properties.IsLeftButtonPressed)
                BeginPress(button, e.Pointer.PointerId, null);
        }), true);
        PointerEventHandler release = (_, e) =>
        {
            if (pressPointer == e.Pointer.PointerId) EndPress();
        };
        button.AddHandler(PointerReleasedEvent, release, true);
        button.AddHandler(PointerCanceledEvent, release, true);
        button.AddHandler(PointerCaptureLostEvent, release, true);
        BindKeys(button);
        button.Click += (_, _) =>
        {
            // UI Automation Invoke has no pointer or keyboard down/up pair.
            if (suppressClick || pressOwner != null || disabled) return;
            BeginPress(button, null, null);
            EndPress();
        };
    }

    private void BindKeys(UIElement control)
    {
        control.PreviewKeyDown += (_, e) =>
        {
            if (e.Key is not (VirtualKey.Enter or VirtualKey.Space)) return;
            e.Handled = true;
            if (!e.KeyStatus.WasKeyDown) BeginPress(control, null, e.Key);
        };
        control.PreviewKeyUp += (_, e) =>
        {
            if (pressOwner != control || pressKey != e.Key) return;
            e.Handled = true;
            EndPress();
        };
        control.LostFocus += (_, _) => { if (pressOwner == control) EndPress(); };
    }

    private void BeginPress(UIElement source, uint? pointer, VirtualKey? key)
    {
        if (disabled || pressOwner != null) return;
        pressOwner = source;
        pressPointer = pointer;
        pressKey = key;
        suppressClick = true;
        send(new("press", down: true));
    }

    private void EndPress()
    {
        if (pressOwner == null) return;
        pressOwner = null;
        pressPointer = null;
        pressKey = null;
        send(new("press", down: false));
        DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, () => suppressClick = pressOwner != null);
    }

    public void Update(double angle, bool turning, bool pressed, bool disabled)
    {
        reportedAngle = angle;
        if (disabled && !this.disabled) Reset();
        this.disabled = disabled;
        IsHitTestVisible = IsTabStop = !disabled;
        if (dragPointer == null) rotation.Angle = angle;
        face.Opacity = pressed ? 0.65 : 1;
        remoteTurning = turning;
        ShowGlow();
    }

    private void ShowGlow()
    {
        bool lit = remoteTurning || glowTimer.IsEnabled;
        halo.Visibility = lit ? Visibility.Visible : Visibility.Collapsed;
        Opacity = disabled && !lit ? 0.55 : 1;
    }

    public void Reset()
    {
        EndPress();
        EndDrag();
        glowTimer.Stop();
        remoteTurning = false;
        ShowGlow();
    }
}
