# Shop & Credits System — Technical Architecture

## 1. Data Models

### 1.1 `ShopItem` (Static Catalog)

```ts
type CosmeticCategory = 'background' | 'hitText' | 'noteTrail' | 'hitZonePulse';

interface ShopItem {
  id: string;                     // e.g. "bg_neon_city", "ht_pixel", "nt_sparkle"
  category: CosmeticCategory;
  name: string;                   // "Neon City"
  description: string;            // "Cyberpunk skyline backdrop"
  price: number;                  // 0 = free / default
  preview?: string;               // optional thumbnail path
}
```

Full catalog (defined as a const array in `src/store/shopCatalog.ts`):

| Category         | ID                | Name            | Price |
|------------------|-------------------|-----------------|-------|
| background       | `bg_default`      | Default         | 0     |
| background       | `bg_neon_city`    | Neon City       | 300   |
| background       | `bg_deep_space`   | Deep Space      | 300   |
| background       | `bg_cherry`       | Cherry Blossom  | 350   |
| background       | `bg_inferno`      | Inferno         | 400   |
| background       | `bg_matrix`       | Matrix Rain     | 450   |
| hitText          | `ht_default`      | Default         | 0     |
| hitText          | `ht_pixel`        | Pixel Font      | 200   |
| hitText          | `ht_flame`        | Flame Text      | 250   |
| hitText          | `ht_ice`          | Ice Crystal     | 250   |
| hitText          | `ht_gold`         | Gold Foil       | 300   |
| hitText          | `ht_glitch`       | Glitch Effect   | 350   |
| noteTrail        | `nt_default`      | Default         | 0     |
| noteTrail        | `nt_sparkle`      | Sparkle         | 200   |
| noteTrail        | `nt_neon`         | Neon Glow       | 250   |
| noteTrail        | `nt_fire`         | Fire            | 300   |
| noteTrail        | `nt_ghost`        | Ghost           | 250   |
| noteTrail        | `nt_rainbow`      | Rainbow         | 350   |
| hitZonePulse     | `hz_default`      | Default         | 0     |
| hitZonePulse     | `hz_shockwave`    | Shockwave       | 200   |
| hitZonePulse     | `hz_ripple`       | Ripple          | 200   |
| hitZonePulse     | `hz_flash`        | Flash           | 150   |
| hitZonePulse     | `hz_bloom`        | Bloom           | 250   |

### 1.2 `CreditBalance`

```ts
// Stored in localStorage key "credits" (number)
// Currently lives in App.tsx state as `coins` — rename to `credits`
type CreditBalance = number;
```

### 1.3 `OwnedItems`

```ts
// Stored in localStorage key "ownedItems" (string[])
// Array of ShopItem.id values the user has purchased
// Default items (price=0) are implicitly owned and never stored
type OwnedItems = string[];
```

### 1.4 `ActiveCosmetics`

```ts
// Stored in localStorage key "activeCosmetics"
interface ActiveCosmetics {
  background: string;   // ShopItem.id, default "bg_default"
  hitText: string;       // ShopItem.id, default "ht_default"
  noteTrail: string;     // ShopItem.id, default "nt_default"
  hitZonePulse: string;  // ShopItem.id, default "hz_default"
}
```

### 1.5 Persistence Decision: **localStorage** (recommended)

Rationale:
- No user authentication exists — no way to associate Firestore docs with a user
- Offline-first: works immediately, no network latency on every shop interaction
- Consistent with existing patterns (`coins`, `songBestRecords` already use localStorage)
- Firebase RTDB is used for multiplayer signaling only, not user profiles
- Migration path: if auth is later added, localStorage can be seeded to Firestore

---

## 2. Credit-Earning Function

### 2.1 Current System (in App.tsx)

The existing reward logic at lines 411-419 awards coins **only on a win** (not a loss), with:
- `BASE_REWARD_BY_DIFFICULTY` (10/25/50/100/200)
- `RANK_MULTIPLIERS` (F=0.7 → SSS=2.0)
- First-time 3× bonus

### 2.2 New System

Replace the existing reward block with a unified `calculateCredits()` function:

```ts
// src/store/creditSystem.ts

interface CreditCalcInput {
  score: number;
  accuracy: number;       // 0–100
  difficulty: Difficulty;
  isAutoPlay: boolean;
  isLoss: boolean;        // health reached 0 → game-over with outcome='lose'
}

interface CreditCalcResult {
  earned: number;
  breakdown: {
    base: number;
    accuracyMult: number;
    difficultyMult: number;
    preCap: number;
  };
}

const DIFFICULTY_CREDIT_MULT: Record<Difficulty, number> = {
  easy:    1.0,
  medium:  1.5,
  hard:    2.0,
  extreme: 3.0,
  deadly:  5.0,
};

const MAX_CREDITS_PER_PLAY = 500;

export function calculateCredits(input: CreditCalcInput): CreditCalcResult {
  // Auto-play always earns 0
  if (input.isAutoPlay) {
    return { earned: 0, breakdown: { base: 0, accuracyMult: 0, difficultyMult: 0, preCap: 0 } };
  }

  // Losses earn 0  (only full completions / wins count)
  if (input.isLoss) {
    return { earned: 0, breakdown: { base: 0, accuracyMult: 0, difficultyMult: 0, preCap: 0 } };
  }

  const base = Math.floor(input.score / 1000);
  const accuracyMult = input.accuracy / 100;               // 0.0 – 1.0
  const difficultyMult = DIFFICULTY_CREDIT_MULT[input.difficulty];
  const preCap = Math.round(base * accuracyMult * difficultyMult);
  const earned = Math.min(preCap, MAX_CREDITS_PER_PLAY);

  return { earned, breakdown: { base, accuracyMult, difficultyMult, preCap } };
}
```

**Call site change in App.tsx** `GAME_OVER` handler (replaces lines 411-419):

```ts
const creditsResult = calculateCredits({
  score: copy.score,
  accuracy: copy.accuracy,
  difficulty: activeDifficulty,
  isAutoPlay: currentModsRef.current?.auto === true,
  isLoss,
});
if (creditsResult.earned > 0) {
  setCredits((c) => c + creditsResult.earned);
}
```

---

## 3. State Management Approach

### Recommendation: **React Context + useReducer** (no new dependency)

The codebase currently uses zero external state libraries — everything is `useState` in `App.tsx` with prop-drilling. Adding Zustand or Redux for 4 pieces of state is overkill.

```
src/store/
  shopCatalog.ts      — static SHOP_ITEMS array + helper lookups
  creditSystem.ts     — calculateCredits() pure function
  CosmeticContext.tsx  — React Context providing:
                           credits, ownedItems, activeCosmetics,
                           purchaseItem(), equipItem(), addCredits()
```

### Context shape:

```ts
interface CosmeticState {
  credits: number;
  ownedItems: string[];           // purchased item IDs
  activeCosmetics: ActiveCosmetics;
}

interface CosmeticActions {
  addCredits: (amount: number) => void;
  purchaseItem: (itemId: string) => boolean;  // false if insufficient funds
  equipItem: (itemId: string) => void;
  getActiveForCategory: (cat: CosmeticCategory) => string;
  isOwned: (itemId: string) => boolean;
}

type CosmeticContextValue = CosmeticState & CosmeticActions;
```

**Provider** wraps `<App />` in `main.tsx`. Reads from / writes to localStorage on every mutation (same pattern as existing `coins` sync).

The existing `coins` / `setCoins` state in `App.tsx` **migrates into** this context (rename to `credits`). On first load, if `localStorage.coins` exists but `localStorage.credits` does not, auto-migrate the value.

---

## 4. Files to Create or Modify

### New files:

| File | Purpose |
|------|---------|
| `src/store/shopCatalog.ts` | Static `SHOP_ITEMS` array, `getItemById()`, `getItemsByCategory()` helpers |
| `src/store/creditSystem.ts` | `calculateCredits()` pure function + types |
| `src/store/CosmeticContext.tsx` | React Context + Provider for credits, owned items, active cosmetics |
| `src/store/cosmeticTypes.ts` | Shared types: `CosmeticCategory`, `ShopItem`, `ActiveCosmetics`, `CosmeticState` |

### Modified files:

| File | Change |
|------|--------|
| `src/main.tsx` | Wrap `<App />` with `<CosmeticProvider>` |
| `src/components/App.tsx` | Remove `coins`/`setCoins` state + `BASE_REWARD_BY_DIFFICULTY` + `RANK_MULTIPLIERS` coin-award block; replace with `useCosmetics().addCredits()` call using `calculateCredits()` |
| `src/components/Menu/ShopModal.tsx` | **Rewrite**: show categories, items, prices, owned/equipped state, purchase/equip buttons, credit balance display — consume `CosmeticContext` |
| `src/components/Menu/SongSelect.tsx` | Remove `(import.meta as any).env.DEV` guard on Shop button so it's always visible; pass no extra props (ShopModal reads context) |
| `src/components/Game/GameUI.tsx` | Read `activeCosmetics.noteTrail` and `activeCosmetics.hitZonePulse` from context; apply CSS class or inline style per equipped cosmetic |
| `src/components/Game/HitFeedback.tsx` | Read `activeCosmetics.hitText` from context; swap text rendering style per skin |
| `src/components/Game/GameOver.tsx` | Show `+{earned} credits` earned line in the results screen (receives `creditsEarned` as prop from App) |
| `src/styles/components.css` | Add `.shop-modal` grid/card styles, cosmetic-specific CSS classes (`.hit-text--pixel`, `.note-trail--sparkle`, etc.) |

---

## 5. Edge Cases

| Edge Case | Mitigation |
|-----------|------------|
| **User clears localStorage** | All defaults (0 credits, default cosmetics) apply gracefully. Owned items are lost — acceptable for a client-side-only game. Display a "nothing owned" state in shop. |
| **New item added to catalog post-purchase** | Catalog is code-defined. Items not in `ownedItems` simply show as "locked". No migration needed. |
| **Auto-play detection** | `currentModsRef.current?.auto === true` is the existing check. `calculateCredits()` gets an explicit `isAutoPlay` param — 0 credits unconditionally. |
| **Speed mod active** | Current code already skips coin awards when `speedMod` is set. Decision: keep this for credit system too (speed mods = 0 credits) to prevent easy farming. Pass as an extra flag or fold into `isAutoPlay`. |
| **`coins` → `credits` migration** | On `CosmeticProvider` mount: if `localStorage.credits` is missing but `localStorage.coins` exists, copy the value and delete the old key. |
| **Equipping an item you don't own** | `equipItem()` checks `isOwned(id)` before writing. No-op if not owned. |
| **Purchasing when insufficient credits** | `purchaseItem()` returns `false`; UI shows "not enough credits" toast. |
| **Duplicate purchase** | `purchaseItem()` checks `isOwned(id)` first; if already owned, no-op and returns `true`. |
| **Credits overflow / negative** | `addCredits()` clamps to `>= 0`. `MAX_CREDITS_PER_PLAY = 500` prevents single-play farming. No total balance cap. |
| **Builder test mode** | `isBuilderTest` is already checked before awarding — same gate applies to new credit system. |
| **Multiplayer games** | Credits are awarded per player locally on their own game-over. No special handling needed. |
| **Mid-song quit (pause → main menu)** | `GAME_OVER` event only fires on completion or health-death. If the user quits via pause menu, no `GAME_OVER` fires → no credits. ✅ already handled. |

---

## 6. Credit Economy Sanity Check

Example earnings per play:

| Scenario | Score | Accuracy | Difficulty | Calc | Earned |
|----------|-------|----------|------------|------|--------|
| Easy casual | 15,000 | 72% | easy | floor(15) × 0.72 × 1.0 = 10.8 → 11 | **11** |
| Medium decent | 45,000 | 88% | medium | floor(45) × 0.88 × 1.5 = 59.4 → 59 | **59** |
| Hard great | 80,000 | 95% | hard | floor(80) × 0.95 × 2.0 = 152 | **152** |
| Extreme perfect | 120,000 | 100% | extreme | floor(120) × 1.0 × 3.0 = 360 | **360** |
| Deadly SSS | 200,000 | 100% | deadly | floor(200) × 1.0 × 5.0 = 1000 → cap 500 | **500** |
| Auto-play | any | any | any | auto = true → 0 | **0** |
| Failed (loss) | any | any | any | isLoss = true → 0 | **0** |

Item prices range 150–450, so:
- Cheapest item (Flash, 150): ~2-3 Hard plays
- Mid item (Neon Glow, 250): ~2 Extreme plays
- Expensive item (Matrix Rain, 450): ~1 Deadly SSS or ~3 Extreme plays

This feels fair — earnable but not instant, with real incentive to play harder difficulties.

---

## 7. Implementation Order

1. **`cosmeticTypes.ts`** + **`shopCatalog.ts`** — types and static data (no UI changes)
2. **`creditSystem.ts`** — pure function, unit-testable
3. **`CosmeticContext.tsx`** — context provider with localStorage persistence
4. **`main.tsx`** — wrap with provider
5. **`App.tsx`** — migrate coins → credits via context, replace reward block
6. **`ShopModal.tsx`** — full rewrite with real catalog UI
7. **`SongSelect.tsx`** — remove DEV guard on shop button
8. **`GameOver.tsx`** — show credits earned
9. **`GameUI.tsx`** / **`HitFeedback.tsx`** — apply cosmetic visuals (can be incremental)
10. **`components.css`** — cosmetic CSS classes
