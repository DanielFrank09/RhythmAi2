using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using RhythmAI.Firebase;

namespace RhythmAI.Views;

public partial class LoginView : UserControl
{
    private bool _isSignUp;

    public LoginView()
    {
        InitializeComponent();
    }

    // ── Tab Toggle ───────────────────────────────────────────────────────

    private void TabSignIn_Click(object sender, RoutedEventArgs e) => SetMode(false);
    private void TabSignUp_Click(object sender, RoutedEventArgs e) => SetMode(true);

    private void ToggleLink_Click(object sender, MouseButtonEventArgs e)
        => SetMode(!_isSignUp);

    private void SetMode(bool signUp)
    {
        _isSignUp = signUp;
        DisplayNamePanel.Visibility = signUp ? Visibility.Visible : Visibility.Collapsed;
        BtnSubmit.Content = signUp ? "Create Account" : "Sign In";
        ForgotLink.Visibility = signUp ? Visibility.Collapsed : Visibility.Visible;

        // Tab styling
        TabSignIn.Foreground = signUp ? new SolidColorBrush(Color.FromRgb(0x6b, 0x72, 0x80)) : Brushes.White;
        TabSignIn.FontWeight = signUp ? FontWeights.Medium : FontWeights.SemiBold;
        TabSignIn.BorderBrush = signUp
            ? new SolidColorBrush(Color.FromRgb(0x37, 0x41, 0x51))
            : new SolidColorBrush(Color.FromRgb(0x7c, 0x3a, 0xed));

        TabSignUp.Foreground = signUp ? Brushes.White : new SolidColorBrush(Color.FromRgb(0x6b, 0x72, 0x80));
        TabSignUp.FontWeight = signUp ? FontWeights.SemiBold : FontWeights.Medium;
        TabSignUp.BorderBrush = signUp
            ? new SolidColorBrush(Color.FromRgb(0x7c, 0x3a, 0xed))
            : new SolidColorBrush(Color.FromRgb(0x37, 0x41, 0x51));

        // Toggle link text
        if (signUp)
        {
            ToggleLink.Inlines.Clear();
            ToggleLink.Inlines.Add(new System.Windows.Documents.Run("Already have an account? ") { Foreground = new SolidColorBrush(Color.FromRgb(0x6b, 0x72, 0x80)) });
            ToggleLink.Inlines.Add(new System.Windows.Documents.Run("Sign in") { Foreground = new SolidColorBrush(Color.FromRgb(0xc0, 0x84, 0xfc)) });
        }
        else
        {
            ToggleLink.Inlines.Clear();
            ToggleLink.Inlines.Add(new System.Windows.Documents.Run("Don't have an account? ") { Foreground = new SolidColorBrush(Color.FromRgb(0x6b, 0x72, 0x80)) });
            ToggleLink.Inlines.Add(new System.Windows.Documents.Run("Sign up") { Foreground = new SolidColorBrush(Color.FromRgb(0xc0, 0x84, 0xfc)) });
        }

        ClearMessages();
    }

    // ── Submit ───────────────────────────────────────────────────────────

    private async void BtnSubmit_Click(object sender, RoutedEventArgs e)
    {
        string email = TxtEmail.Text.Trim();
        string password = TxtPassword.Password;

        if (string.IsNullOrEmpty(email) || string.IsNullOrEmpty(password))
        {
            ShowError("Please fill in all fields.");
            return;
        }

        SetLoading(true);

        try
        {
            if (_isSignUp)
            {
                string displayName = TxtDisplayName.Text.Trim();
                if (string.IsNullOrEmpty(displayName))
                {
                    ShowError("Please enter a display name.");
                    SetLoading(false);
                    return;
                }
                await App.Auth.SignUpWithEmailAsync(email, password, displayName);
            }
            else
            {
                await App.Auth.SignInWithEmailAsync(email, password);
            }

            App.Navigation.NavigateTo(new MenuView());
        }
        catch (FirebaseAuthException ex)
        {
            string code = ex.Message.Split(':')[0].Trim();
            string msg = code switch
            {
                "EMAIL_EXISTS" => "An account with this email already exists.",
                "INVALID_EMAIL" => "Invalid email address.",
                "WEAK_PASSWORD" => "Password must be at least 6 characters.",
                "EMAIL_NOT_FOUND" => "No account found with this email.",
                "INVALID_PASSWORD" => "Incorrect password.",
                "INVALID_LOGIN_CREDENTIALS" => "Incorrect email or password.",
                "USER_NOT_FOUND" => "No account found with this email.",
                "USER_DISABLED" => "This account has been disabled.",
                "OPERATION_NOT_ALLOWED" => "Email/password sign-in is not enabled.",
                "CONFIGURATION_NOT_FOUND" => "Firebase project not configured correctly.",
                "TOO_MANY_ATTEMPTS_TRY_LATER" => "Too many failed attempts. Please try again later.",
                "MISSING_PASSWORD" => "Please enter a password.",
                _ => ex.Message,
            };
            ShowError(msg);
        }
        catch (Exception ex)
        {
            ShowError($"Connection error: {ex.Message}");
        }
        finally
        {
            SetLoading(false);
        }
    }

    // ── Google ───────────────────────────────────────────────────────────

    private async void BtnGoogle_Click(object sender, RoutedEventArgs e)
    {
        SetLoading(true);
        try
        {
            await App.Auth.SignInWithGoogleAsync();
            App.Navigation.NavigateTo(new MenuView());
        }
        catch (FirebaseAuthException ex)
        {
            ShowError($"Google sign-in failed: {ex.Message}");
        }
        catch (Exception ex)
        {
            string detail = ex.InnerException?.Message ?? ex.Message;
            ShowError($"Google sign-in error: {detail}");
        }
        finally
        {
            SetLoading(false);
        }
    }

    // ── Guest ────────────────────────────────────────────────────────────

    private void BtnGuest_Click(object sender, RoutedEventArgs e)
    {
        // Continue without auth — navigate directly to menu
        App.Navigation.NavigateTo(new MenuView());
    }

    // ── Forgot Password ──────────────────────────────────────────────────

    private async void ForgotLink_Click(object sender, MouseButtonEventArgs e)
    {
        string email = TxtEmail.Text.Trim();
        if (string.IsNullOrEmpty(email))
        {
            ShowError("Enter your email first, then click 'Forgot password?'");
            return;
        }

        try
        {
            await App.Auth.SendPasswordResetAsync(email);
            ShowSuccess("Password reset email sent!");
        }
        catch (Exception ex)
        {
            ShowError($"Failed to send reset email: {ex.Message}");
        }
    }

    // ── Keyboard ─────────────────────────────────────────────────────────

    private void TxtPassword_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
            BtnSubmit_Click(sender, e);
    }

    // ── Messages ─────────────────────────────────────────────────────────

    private void ShowError(string message)
    {
        SuccessBorder.Visibility = Visibility.Collapsed;
        TxtError.Text = message;
        ErrorBorder.Visibility = string.IsNullOrEmpty(message)
            ? Visibility.Collapsed : Visibility.Visible;
    }

    private void ShowSuccess(string message)
    {
        ErrorBorder.Visibility = Visibility.Collapsed;
        TxtSuccess.Text = message;
        SuccessBorder.Visibility = string.IsNullOrEmpty(message)
            ? Visibility.Collapsed : Visibility.Visible;
    }

    private void ClearMessages()
    {
        ErrorBorder.Visibility = Visibility.Collapsed;
        SuccessBorder.Visibility = Visibility.Collapsed;
    }

    // ── Loading ──────────────────────────────────────────────────────────

    private void SetLoading(bool loading)
    {
        LoadingBar.Visibility = loading ? Visibility.Visible : Visibility.Collapsed;
        BtnSubmit.IsEnabled = !loading;
        BtnGoogle.IsEnabled = !loading;
        BtnGuest.IsEnabled = !loading;
    }
}
