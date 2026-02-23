using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using RhythmAI.Firebase;

namespace RhythmAI.Views;

public partial class LoginView : UserControl
{
    private bool _isSignUp;
    private static readonly SolidColorBrush FocusBrush   = new(Color.FromRgb(0x7C, 0x3A, 0xED));
    private static readonly SolidColorBrush DefaultBrush = new(Color.FromRgb(0x32, 0x32, 0x48));

    public LoginView()
    {
        InitializeComponent();

        // Highlight wrapping borders on focus
        void Focus(Border b)   => b.BorderBrush = FocusBrush;
        void Unfocus(Border b) => b.BorderBrush = DefaultBrush;

        TxtEmail.GotFocus    += (_, _) => Focus(EmailBorder);
        TxtEmail.LostFocus   += (_, _) => Unfocus(EmailBorder);
        TxtPassword.GotFocus += (_, _) => Focus(PasswordBorder);
        TxtPassword.LostFocus+= (_, _) => Unfocus(PasswordBorder);
        TxtDisplayName.GotFocus  += (_, _) => Focus(DisplayNameBorder);
        TxtDisplayName.LostFocus += (_, _) => Unfocus(DisplayNameBorder);
    }

    private void AuthTab_Changed(object sender, RoutedEventArgs e)
    {
        // Guard: elements may not yet be created during InitializeComponent
        if (DisplayNamePanel == null || BtnSubmit == null || ForgotLink == null) return;
        _isSignUp = TabSignUp.IsChecked == true;
        DisplayNamePanel.Visibility = _isSignUp ? Visibility.Visible : Visibility.Collapsed;
        BtnSubmit.Content = _isSignUp ? "Create Account" : "Sign In";
        ForgotLink.Visibility = _isSignUp ? Visibility.Collapsed : Visibility.Visible;
    }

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

            // Success — navigate to menu
            App.Navigation.NavigateTo(new MenuView());
        }
        catch (FirebaseAuthException ex)
        {
            // Firebase sometimes includes extra detail after a colon — strip it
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
                "OPERATION_NOT_ALLOWED" => "Email/password sign-in is not enabled. Please enable it in the Firebase Console under Authentication → Sign-in method.",
                "CONFIGURATION_NOT_FOUND" => "Firebase project not configured correctly. Check your API key.",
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
            ShowError(""); // clear
            TxtError.Foreground = FindResource("SuccessBrush") as System.Windows.Media.Brush;
            TxtError.Text = "Password reset email sent!";
            TxtError.Visibility = Visibility.Visible;
        }
        catch (Exception ex)
        {
            ShowError($"Failed to send reset email: {ex.Message}");
        }
    }

    private void TxtPassword_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
            BtnSubmit_Click(sender, e);
    }

    private void ShowError(string message)
    {
        TxtError.Foreground = FindResource("ErrorBrush") as System.Windows.Media.Brush;
        TxtError.Text = message;
        TxtError.Visibility = string.IsNullOrEmpty(message) ? Visibility.Collapsed : Visibility.Visible;
    }

    private void SetLoading(bool loading)
    {
        LoadingBar.Visibility = loading ? Visibility.Visible : Visibility.Collapsed;
        BtnSubmit.IsEnabled = !loading;
        BtnGoogle.IsEnabled = !loading;
    }
}
