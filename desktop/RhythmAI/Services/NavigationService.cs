using System.Windows;
using System.Windows.Controls;
using System.Windows.Media.Animation;

namespace RhythmAI.Services;

/// <summary>Simple view navigation service. Cross-fades between screens so
/// navigation reads as a continuous flow instead of a hard cut.</summary>
public class NavigationService
{
    private const int FadeOutMs = 90;
    private const int FadeInMs  = 150;

    private ContentControl? _host;

    public UserControl? CurrentView { get; private set; }

    public event Action<UserControl>? Navigated;

    public ContentControl? ContentHost
    {
        get => _host;
        set => _host = value;
    }

    public void SetHost(ContentControl host)
    {
        _host = host;
    }

    public void NavigateTo(UserControl view)
    {
        if (_host == null) throw new InvalidOperationException("Navigation host not set.");

        // First navigation (no prior screen to fade from) — show immediately.
        if (CurrentView == null)
        {
            Swap(view);
            _host.Opacity = 1;
            return;
        }

        var fadeOut = new DoubleAnimation(_host.Opacity, 0.0, TimeSpan.FromMilliseconds(FadeOutMs))
        {
            EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseIn },
        };
        fadeOut.Completed += (_, _) =>
        {
            Swap(view);
            var fadeIn = new DoubleAnimation(0.0, 1.0, TimeSpan.FromMilliseconds(FadeInMs))
            {
                EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseOut },
            };
            _host.BeginAnimation(UIElement.OpacityProperty, fadeIn);
        };
        _host.BeginAnimation(UIElement.OpacityProperty, fadeOut);
    }

    private void Swap(UserControl view)
    {
        CurrentView = view;
        _host!.Content = view;
        Navigated?.Invoke(view);
    }
}
