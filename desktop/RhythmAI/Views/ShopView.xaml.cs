using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Effects;
using RhythmAI.Models;

namespace RhythmAI.Views;

public partial class ShopView : UserControl
{
    private ShopCategory _currentCategory = ShopCategory.Background;

    public ShopView()
    {
        InitializeComponent();
        Loaded += (_, _) => RefreshShop();
    }

    private void RefreshShop()
    {
        CoinDisplay.Text = App.Cosmetics.Coins.ToString();
        PopulateItems();
    }

    private void Category_Click(object sender, RoutedEventArgs e)
    {
        if (sender is RadioButton rb && rb.Tag is string tagStr &&
            Enum.TryParse<ShopCategory>(tagStr, out var cat))
        {
            _currentCategory = cat;
            PopulateItems();
        }
    }

    private void PopulateItems()
    {
        ItemsPanel.Children.Clear();
        var items = ShopCatalog.Items.Where(i => i.Category == _currentCategory);

        foreach (var item in items)
        {
            bool owned = App.Cosmetics.OwnedItems.Contains(item.Id) || item.Price == 0;
            bool active = IsActiveItem(item);
            var card = CreateItemCard(item, owned, active);
            ItemsPanel.Children.Add(card);
        }
    }

    private bool IsActiveItem(ShopItem item)
    {
        return item.Category switch
        {
            ShopCategory.Background   => App.Cosmetics.ActiveBackground == item.Id,
            ShopCategory.HitText      => App.Cosmetics.ActiveHitText == item.Id,
            ShopCategory.NoteTrail    => App.Cosmetics.ActiveNoteTrail == item.Id,
            ShopCategory.HitZonePulse => App.Cosmetics.ActiveHitZonePulse == item.Id,
            _ => false,
        };
    }

    private Border CreateItemCard(ShopItem item, bool owned, bool active)
    {
        // ── Outer card ───────────────────────────────────────────────────
        var card = new Border
        {
            Width = 270,
            Margin = new Thickness(8),
            CornerRadius = new CornerRadius(8),
            ClipToBounds = true,
            Background = new SolidColorBrush(Color.FromArgb(128, 0x1E, 0x29, 0x3B)),
            BorderBrush = active
                ? new SolidColorBrush(Color.FromRgb(0x3B, 0x82, 0xF6))
                : new SolidColorBrush(Color.FromRgb(0x33, 0x41, 0x55)),
            BorderThickness = new Thickness(1),
        };

        if (active)
        {
            card.Effect = new DropShadowEffect
            {
                ShadowDepth = 0,
                BlurRadius = 16,
                Color = Color.FromRgb(0x3B, 0x82, 0xF6),
                Opacity = 0.1,
            };
        }

        var stack = new StackPanel();

        // ── Preview area ─────────────────────────────────────────────────
        var previewBg = new Border
        {
            Height = 96,
            Background = new SolidColorBrush(Color.FromRgb(0x02, 0x06, 0x17)),
            Padding = new Thickness(8),
        };

        string icon = item.Category switch
        {
            ShopCategory.Background   => "🎨",
            ShopCategory.HitText      => "✨",
            ShopCategory.NoteTrail    => "🌟",
            ShopCategory.HitZonePulse => "💫",
            _                         => "🎮",
        };
        previewBg.Child = new TextBlock
        {
            Text = icon,
            FontSize = 36,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Foreground = Brushes.White,
        };
        stack.Children.Add(previewBg);

        // ── Card body ────────────────────────────────────────────────────
        var body = new StackPanel { Margin = new Thickness(16) };

        // Name + price row
        var nameRow = new Grid();
        nameRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        nameRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var nameTb = new TextBlock
        {
            Text = item.Name,
            FontSize = 15,
            FontWeight = FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Color.FromRgb(0xF1, 0xF5, 0xF9)),
            VerticalAlignment = VerticalAlignment.Center,
        };
        Grid.SetColumn(nameTb, 0);
        nameRow.Children.Add(nameTb);

        // Price
        if (item.Price == 0)
        {
            var freeText = new TextBlock
            {
                Text = "FREE",
                FontSize = 14,
                FontWeight = FontWeights.Bold,
                Foreground = new SolidColorBrush(Color.FromRgb(0x4A, 0xDE, 0x80)),
                VerticalAlignment = VerticalAlignment.Center,
            };
            Grid.SetColumn(freeText, 1);
            nameRow.Children.Add(freeText);
        }
        else if (!owned)
        {
            var pricePanel = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            pricePanel.Children.Add(new TextBlock
            {
                Text = "⦿ ",
                FontSize = 14,
                Foreground = new SolidColorBrush(Color.FromRgb(0xFA, 0xCC, 0x15)),
                VerticalAlignment = VerticalAlignment.Center,
            });
            pricePanel.Children.Add(new TextBlock
            {
                Text = item.Price.ToString(),
                FontSize = 14,
                FontWeight = FontWeights.SemiBold,
                Foreground = new SolidColorBrush(Color.FromRgb(0xFA, 0xCC, 0x15)),
                VerticalAlignment = VerticalAlignment.Center,
            });
            Grid.SetColumn(pricePanel, 1);
            nameRow.Children.Add(pricePanel);
        }

        body.Children.Add(nameRow);

        // ── Action button ────────────────────────────────────────────────
        Button actionBtn;

        if (active)
        {
            // Equipped state
            actionBtn = new Button
            {
                Content = "✓ Equipped",
                Style = (Style)FindResource("ShopEquippedButton"),
                Margin = new Thickness(0, 12, 0, 0),
                HorizontalAlignment = HorizontalAlignment.Stretch,
            };
        }
        else if (owned || item.Price == 0)
        {
            // Owned → equip
            actionBtn = new Button
            {
                Content = "Equip",
                Tag = item,
                Style = (Style)FindResource("ShopEquipButton"),
                Margin = new Thickness(0, 12, 0, 0),
                HorizontalAlignment = HorizontalAlignment.Stretch,
            };
            actionBtn.Click += Equip_Click;
        }
        else if (App.Cosmetics.Coins >= item.Price)
        {
            // Can afford → buy
            actionBtn = new Button
            {
                Content = $"Buy for {item.Price}",
                Tag = item,
                Style = (Style)FindResource("ShopBuyButton"),
                Margin = new Thickness(0, 12, 0, 0),
                HorizontalAlignment = HorizontalAlignment.Stretch,
            };
            actionBtn.Click += Buy_Click;
        }
        else
        {
            // Cannot afford → locked
            actionBtn = new Button
            {
                Content = "🔒 Locked",
                Style = (Style)FindResource("ShopLockedButton"),
                Margin = new Thickness(0, 12, 0, 0),
                HorizontalAlignment = HorizontalAlignment.Stretch,
            };
        }

        body.Children.Add(actionBtn);
        stack.Children.Add(body);
        card.Child = stack;
        return card;
    }

    // ── Buy / Equip Logic ────────────────────────────────────────────────

    private void Buy_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button btn || btn.Tag is not ShopItem item) return;
        if (App.Cosmetics.Coins < item.Price) return;

        App.Cosmetics.Coins -= item.Price;
        App.Cosmetics.OwnedItems.Add(item.Id);
        App.SaveCosmetics();

        EquipItem(item);
        RefreshShop();
    }

    private void Equip_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button btn || btn.Tag is not ShopItem item) return;
        EquipItem(item);
        App.SaveCosmetics();
        RefreshShop();
    }

    private void EquipItem(ShopItem item)
    {
        switch (item.Category)
        {
            case ShopCategory.Background:   App.Cosmetics.ActiveBackground = item.Id; break;
            case ShopCategory.HitText:      App.Cosmetics.ActiveHitText = item.Id; break;
            case ShopCategory.NoteTrail:    App.Cosmetics.ActiveNoteTrail = item.Id; break;
            case ShopCategory.HitZonePulse: App.Cosmetics.ActiveHitZonePulse = item.Id; break;
        }
    }

    private void Back_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new MenuView());
}
