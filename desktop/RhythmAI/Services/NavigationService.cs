using System.Windows.Controls;

namespace RhythmAI.Services;

/// <summary>Simple view navigation service.</summary>
public class NavigationService
{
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
        CurrentView = view;
        _host.Content = view;
        Navigated?.Invoke(view);
    }
}
