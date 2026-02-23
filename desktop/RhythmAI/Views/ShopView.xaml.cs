using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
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
        var border = new Border
        {
            Width = 180,
            Margin = new Thickness(8),
            Padding = new Thickness(16),
            CornerRadius = new CornerRadius(8),
            Background = active
                ? new SolidColorBrush(Color.FromRgb(0x38, 0xBD, 0xF8)) { Opacity = 0.15 }
                : (Brush)FindResource("PanelBrush"),
            BorderBrush = active
                ? (Brush)FindResource("AccentBrush")
                : (Brush)FindResource("BorderBrush"),
            BorderThickness = new Thickness(active ? 2 : 1),
        };

        var stack = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center };

        // Item name
        stack.Children.Add(new TextBlock
        {
            Text = item.Name,
            FontSize = 15,
            FontWeight = FontWeights.SemiBold,
            Foreground = (Brush)FindResource("TextBrush"),
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 0, 0, 8),
        });

        // Price / Status
        if (active)
        {
            stack.Children.Add(new TextBlock
            {
                Text = "EQUIPPED",
                FontSize = 12,
                FontWeight = FontWeights.Bold,
                Foreground = (Brush)FindResource("AccentBrush"),
                HorizontalAlignment = HorizontalAlignment.Center,
            });
        }
        else if (owned || item.Price == 0)
        {
            var equipBtn = new Button
            {
                Content = "Equip",
                Padding = new Thickness(12, 4, 12, 4),
                FontSize = 12,
                Tag = item,
            };
            equipBtn.Click += Equip_Click;
            stack.Children.Add(equipBtn);
        }
        else
        {
            var pricePanel = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center };
            pricePanel.Children.Add(new TextBlock { Text = "⦿ ", Foreground = new SolidColorBrush(Color.FromRgb(0xFF, 0xD7, 0x00)), FontSize = 13 });
            pricePanel.Children.Add(new TextBlock { Text = item.Price.ToString(), Foreground = new SolidColorBrush(Color.FromRgb(0xFF, 0xD7, 0x00)), FontSize = 13 });
            stack.Children.Add(pricePanel);

            var buyBtn = new Button
            {
                Content = "Buy",
                Padding = new Thickness(12, 4, 12, 4),
                FontSize = 12,
                Margin = new Thickness(0, 6, 0, 0),
                Tag = item,
                IsEnabled = App.Cosmetics.Coins >= item.Price,
            };
            buyBtn.Click += Buy_Click;
            stack.Children.Add(buyBtn);
        }

        border.Child = stack;
        return border;
    }

    private void Buy_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button btn || btn.Tag is not ShopItem item) return;
        if (App.Cosmetics.Coins < item.Price) return;

        App.Cosmetics.Coins -= item.Price;
        App.Cosmetics.OwnedItems.Add(item.Id);
        App.SaveCosmetics();

        // Auto-equip after buying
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
