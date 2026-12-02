using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Ediens.Api.Features.Common;

/// <summary>
/// Ініціалізатор базових демо-даних платформи ēdiens.
/// </summary>
public static class DatabaseSeeder
{
    public static readonly Guid OlegUserId = Guid.Parse("0192e2b0-0000-7000-8000-000000000001");
    public static readonly Guid AnnaUserId = Guid.Parse("0192e2b0-0000-7000-8000-000000000002");
    public static readonly Guid StrangerUserId = Guid.Parse("0192e2b0-0000-7000-8000-000000000099");

    public static readonly Guid MainHouseholdId = Guid.Parse("0192e2b0-8812-7001-9011-aa9988776655");
    public static readonly Guid StrangerHouseholdId = Guid.Parse("0192e2b0-8812-7001-9011-bb0000000099");

    public static readonly Guid MilkProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000001");
    public static readonly Guid ChickenProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000002");
    public static readonly Guid OatmealProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000005");
    public static readonly Guid SpinachProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000007");
    public static readonly Guid BuckwheatProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000008");
    public static readonly Guid EggsProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000009");
    public static readonly Guid CottageCheeseProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000010");
    public static readonly Guid BananaProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000011");
    public static readonly Guid RiceProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000012");
    public static readonly Guid SalmonProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000013");
    public static readonly Guid BroccoliProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000014");
    public static readonly Guid PastaProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000015");
    public static readonly Guid TomatoProductId = Guid.Parse("0192e2b1-0000-7000-8000-000000000016");

    public static readonly Guid ChickenDinnerRecipeId = Guid.Parse("0192e2b8-1234-7111-9988-bbccddeeff00");
    public static readonly Guid OatmealBananaRecipeId = Guid.Parse("0192e2b8-1234-7111-9988-bbccddeeff01");
    public static readonly Guid SpinachOmeletteRecipeId = Guid.Parse("0192e2b8-1234-7111-9988-bbccddeeff02");
    public static readonly Guid SyrnykyBananaRecipeId = Guid.Parse("0192e2b8-1234-7111-9988-bbccddeeff03");
    public static readonly Guid SalmonRiceRecipeId = Guid.Parse("0192e2b8-1234-7111-9988-bbccddeeff04");
    public static readonly Guid ChickenPastaRecipeId = Guid.Parse("0192e2b8-1234-7111-9988-bbccddeeff05");
    public static readonly Guid BuckwheatBowlRecipeId = Guid.Parse("0192e2b8-1234-7111-9988-bbccddeeff06");

    public static async Task SeedAsync(EdiensDbContext db, IPasswordHashingService? passwordHasher = null)
    {
        var hasher = passwordHasher ?? new PasswordHashingService(Options.Create(new AuthSettings()));

        // 1. Користувачі (з реальними Argon2id хешами паролів)
        var seedUsers = new (Guid Id, string Email, string Password, string DisplayName)[]
        {
            (OlegUserId, "oleg@ediens.app", "EdiensOleg2026!", "Олег"),
            (AnnaUserId, "anna@ediens.app", "EdiensAnna2026!", "Анна"),
            (StrangerUserId, "stranger@ediens.app", "EdiensStranger2026!", "Гість")
        };

        var seedUserIds = seedUsers.Select(u => u.Id).ToList();
        var existingUsers = await db.Users
            .Where(u => seedUserIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id);

        var usersChanged = false;
        var now = DateTime.UtcNow;

        foreach (var seed in seedUsers)
        {
            if (!existingUsers.TryGetValue(seed.Id, out var existing))
            {
                db.Users.Add(new User
                {
                    Id = seed.Id,
                    Email = seed.Email,
                    PasswordHash = hasher.HashPassword(seed.Password),
                    DisplayName = seed.DisplayName,
                    SecurityStamp = Guid.NewGuid().ToString("N"),
                    CreatedAt = now,
                    UpdatedAt = now
                });
                usersChanged = true;
            }
            else if (!existing.PasswordHash.StartsWith("$argon2id$", StringComparison.Ordinal))
            {
                existing.PasswordHash = hasher.HashPassword(seed.Password);
                existing.DisplayName ??= seed.DisplayName;
                if (string.IsNullOrWhiteSpace(existing.SecurityStamp))
                {
                    existing.SecurityStamp = Guid.NewGuid().ToString("N");
                }
                existing.UpdatedAt = now;
                usersChanged = true;
            }
        }

        if (usersChanged)
        {
            await db.SaveChangesAsync();
        }

        // 2. Домогосподарства
        if (!await db.Households.AnyAsync(h => h.Id == MainHouseholdId))
        {
            db.Households.AddRange(
                new Household
                {
                    Id = MainHouseholdId,
                    Name = "Сім'я Олега та Анни",
                    InviteCode = "EDIENS-77",
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                },
                new Household
                {
                    Id = StrangerHouseholdId,
                    Name = "Чуже домогосподарство",
                    InviteCode = "STRANGER-99",
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                }
            );
            await db.SaveChangesAsync();
        }

        // 3. Члени домогосподарств
        if (!await db.HouseholdMembers.AnyAsync(m => m.HouseholdId == MainHouseholdId && m.UserId == OlegUserId))
        {
            db.HouseholdMembers.AddRange(
                new HouseholdMember
                {
                    HouseholdId = MainHouseholdId,
                    UserId = OlegUserId,
                    Role = "Owner",
                    JoinedAt = DateTime.UtcNow
                },
                new HouseholdMember
                {
                    HouseholdId = MainHouseholdId,
                    UserId = AnnaUserId,
                    Role = "Member",
                    JoinedAt = DateTime.UtcNow
                },
                new HouseholdMember
                {
                    HouseholdId = StrangerHouseholdId,
                    UserId = StrangerUserId,
                    Role = "Owner",
                    JoinedAt = DateTime.UtcNow
                }
            );
            await db.SaveChangesAsync();
        }

        // 4. Продукти
        if (!await db.Products.AnyAsync(p => p.Id == MilkProductId))
        {
            db.Products.AddRange(
                new Product
                {
                    Id = MilkProductId,
                    Name = "Молоко 'Селянське' 2.5%",
                    Barcode = "4820000112233",
                    Brand = "Яготинське",
                    CaloriesPer100g = 54.0m,
                    ProteinPer100g = 2.8m,
                    FatPer100g = 2.5m,
                    CarbsPer100g = 4.7m,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                },
                new Product
                {
                    Id = ChickenProductId,
                    Name = "Куряче філе охолоджене",
                    Barcode = "4820000112244",
                    Brand = "Наша Ряба",
                    CaloriesPer100g = 110.0m,
                    ProteinPer100g = 23.5m,
                    FatPer100g = 1.2m,
                    CarbsPer100g = 0.0m,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                },
                new Product
                {
                    Id = OatmealProductId,
                    Name = "Вівсяні пластівці 'Ніжні'",
                    Barcode = "4820000112255",
                    Brand = "Ніжні",
                    CaloriesPer100g = 350.0m,
                    ProteinPer100g = 12.0m,
                    FatPer100g = 6.0m,
                    CarbsPer100g = 62.0m,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                },
                new Product
                {
                    Id = SpinachProductId,
                    Name = "Шпинат свіжий 'Верес'",
                    Barcode = "4820000112277",
                    Brand = "Верес",
                    CaloriesPer100g = 23.0m,
                    ProteinPer100g = 2.9m,
                    FatPer100g = 0.4m,
                    CarbsPer100g = 3.6m,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                },
                new Product
                {
                    Id = BuckwheatProductId,
                    Name = "Гречана крупа",
                    Barcode = "4820000112288",
                    Brand = "Хуторок",
                    CaloriesPer100g = 330.0m,
                    ProteinPer100g = 12.5m,
                    FatPer100g = 3.3m,
                    CarbsPer100g = 62.0m,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                }
            );
            await db.SaveChangesAsync();
        }

        // 4.1 Додаткові базові продукти для розширеної книги рецептів
        var extraProducts = new[]
        {
            new Product
            {
                Id = EggsProductId,
                Name = "Яйця курячі",
                CaloriesPer100g = 155.0m,
                ProteinPer100g = 13.0m,
                FatPer100g = 11.0m,
                CarbsPer100g = 1.1m,
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            },
            new Product
            {
                Id = CottageCheeseProductId,
                Name = "Сир кисломолочний 5%",
                CaloriesPer100g = 121.0m,
                ProteinPer100g = 17.0m,
                FatPer100g = 5.0m,
                CarbsPer100g = 1.8m,
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            },
            new Product
            {
                Id = BananaProductId,
                Name = "Банан",
                CaloriesPer100g = 89.0m,
                ProteinPer100g = 1.1m,
                FatPer100g = 0.3m,
                CarbsPer100g = 22.8m,
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            },
            new Product
            {
                Id = RiceProductId,
                Name = "Рис басматі",
                CaloriesPer100g = 348.0m,
                ProteinPer100g = 7.5m,
                FatPer100g = 0.6m,
                CarbsPer100g = 77.0m,
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            },
            new Product
            {
                Id = SalmonProductId,
                Name = "Філе лосося",
                CaloriesPer100g = 208.0m,
                ProteinPer100g = 20.0m,
                FatPer100g = 13.0m,
                CarbsPer100g = 0.0m,
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            },
            new Product
            {
                Id = BroccoliProductId,
                Name = "Броколі",
                CaloriesPer100g = 34.0m,
                ProteinPer100g = 2.8m,
                FatPer100g = 0.4m,
                CarbsPer100g = 7.0m,
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            },
            new Product
            {
                Id = PastaProductId,
                Name = "Макарони з твердих сортів",
                CaloriesPer100g = 350.0m,
                ProteinPer100g = 12.0m,
                FatPer100g = 1.5m,
                CarbsPer100g = 71.0m,
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            },
            new Product
            {
                Id = TomatoProductId,
                Name = "Помідори свіжі",
                CaloriesPer100g = 18.0m,
                ProteinPer100g = 0.9m,
                FatPer100g = 0.2m,
                CarbsPer100g = 3.9m,
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            }
        };

        var existingProductIds = await db.Products
            .Where(p => extraProducts.Select(ep => ep.Id).Contains(p.Id))
            .Select(p => p.Id)
            .ToListAsync();

        var missingProducts = extraProducts.Where(p => !existingProductIds.Contains(p.Id)).ToList();
        if (missingProducts.Count > 0)
        {
            db.Products.AddRange(missingProducts);
            await db.SaveChangesAsync();
        }

        // 5. Рецепти та інгредієнти
        if (!await db.Recipes.AnyAsync(r => r.Id == ChickenDinnerRecipeId))
        {
            var recipe = new Recipe
            {
                Id = ChickenDinnerRecipeId,
                Title = "Куряче філе з гречкою та шпинатом",
                Instructions = "1. Відварити гречану крупу до готовності. 2. Обсмажити куряче філе на сковороді. 3. Додати свіжий шпинат на 2 хвилини.",
                TotalCalories = 520.0m,
                TotalProtein = 58.0m,
                TotalFat = 8.5m,
                TotalCarbs = 48.0m,
                PrepTimeMinutes = 25,
                HouseholdId = null, // Загальнодоступний глобальний рецепт
                CreatedAt = DateTime.UtcNow,
                UpdatedAt = DateTime.UtcNow
            };

            db.Recipes.Add(recipe);
            await db.SaveChangesAsync();

            db.RecipeIngredients.AddRange(
                new RecipeIngredient
                {
                    Id = Guid.NewGuid(),
                    RecipeId = ChickenDinnerRecipeId,
                    ProductId = ChickenProductId,
                    Quantity = 200.0m,
                    Unit = "g",
                    IsOptional = false
                },
                new RecipeIngredient
                {
                    Id = Guid.NewGuid(),
                    RecipeId = ChickenDinnerRecipeId,
                    ProductId = SpinachProductId,
                    Quantity = 50.0m,
                    Unit = "g",
                    IsOptional = false
                },
                new RecipeIngredient
                {
                    Id = Guid.NewGuid(),
                    RecipeId = ChickenDinnerRecipeId,
                    ProductId = BuckwheatProductId,
                    Quantity = 80.0m,
                    Unit = "g",
                    IsOptional = false
                }
            );
            await db.SaveChangesAsync();
        }

        // 5.1 Додаткові 6 рецептів
        var additionalRecipes = new List<(Recipe Recipe, (Guid ProductId, decimal Quantity, string Unit)[] Ingredients)>
        {
            (
                new Recipe
                {
                    Id = OatmealBananaRecipeId,
                    Title = "Вівсяна каша з молоком та бананом",
                    Instructions = "1. Залити вівсяні пластівці теплим молоком та варити 5–7 хвилин. 2. Нарізати банан і додати зверху перед подачею.",
                    TotalCalories = 407.0m,
                    TotalProtein = 13.9m,
                    TotalFat = 8.9m,
                    TotalCarbs = 69.4m,
                    PrepTimeMinutes = 10,
                    HouseholdId = null,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                },
                new[] { (OatmealProductId, 60.0m, "g"), (MilkProductId, 200.0m, "ml"), (BananaProductId, 100.0m, "g") }
            ),
            (
                new Recipe
                {
                    Id = SpinachOmeletteRecipeId,
                    Title = "Омлет зі шпинатом та помідорами",
                    Instructions = "1. Збити яйця з молоком та дрібкою солі. 2. Злегка обсмажити шпинат і нарізані помідори. 3. Залити яєчною сумішшю та готувати під кришкою 5 хвилин.",
                    TotalCalories = 283.0m,
                    TotalProtein = 22.8m,
                    TotalFat = 18.1m,
                    TotalCarbs = 8.5m,
                    PrepTimeMinutes = 12,
                    HouseholdId = null,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                },
                new[] { (EggsProductId, 150.0m, "g"), (MilkProductId, 50.0m, "ml"), (SpinachProductId, 40.0m, "g"), (TomatoProductId, 80.0m, "g") }
            ),
            (
                new Recipe
                {
                    Id = SyrnykyBananaRecipeId,
                    Title = "Сирники з бананом",
                    Instructions = "1. Розім'яти банан і змішати з кисломолочним сиром, яйцем та вівсяними пластівцями. 2. Сформувати сирники та обсмажити з обох боків до золотистої скоринки.",
                    TotalCalories = 496.0m,
                    TotalProtein = 45.0m,
                    TotalFat = 17.5m,
                    TotalCarbs = 41.0m,
                    PrepTimeMinutes = 20,
                    HouseholdId = null,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                },
                new[] { (CottageCheeseProductId, 200.0m, "g"), (EggsProductId, 50.0m, "g"), (BananaProductId, 80.0m, "g"), (OatmealProductId, 30.0m, "g") }
            ),
            (
                new Recipe
                {
                    Id = SalmonRiceRecipeId,
                    Title = "Лосось запечений з рисом та броколі",
                    Instructions = "1. Запекти філе лосося в духовці 15–18 хвилин при 190°C. 2. Відварити рис басматі. 3. Приготувати броколі на пару 5 хвилин і подавати разом.",
                    TotalCalories = 704.0m,
                    TotalProtein = 46.2m,
                    TotalFat = 24.5m,
                    TotalCarbs = 72.1m,
                    PrepTimeMinutes = 30,
                    HouseholdId = null,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                },
                new[] { (SalmonProductId, 180.0m, "g"), (RiceProductId, 80.0m, "g"), (BroccoliProductId, 150.0m, "g") }
            ),
            (
                new Recipe
                {
                    Id = ChickenPastaRecipeId,
                    Title = "Паста з курячим філе та томатами",
                    Instructions = "1. Відварити макарони аль денте. 2. Обсмажити куряче філе смужками, додати помідори та шпинат. 3. Перемішати соус із гарячою пастою.",
                    TotalCalories = 508.0m,
                    TotalProtein = 48.0m,
                    TotalFat = 3.5m,
                    TotalCarbs = 69.6m,
                    PrepTimeMinutes = 22,
                    HouseholdId = null,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                },
                new[] { (PastaProductId, 90.0m, "g"), (ChickenProductId, 150.0m, "g"), (TomatoProductId, 120.0m, "g"), (SpinachProductId, 30.0m, "g") }
            ),
            (
                new Recipe
                {
                    Id = BuckwheatBowlRecipeId,
                    Title = "Гречана боул-тарілка з яйцем та броколі",
                    Instructions = "1. Відварити гречку до готовності. 2. Відварити яйця некруто та бланшувати броколі. 3. Викласти в миску з нарізаними свіжими помідорами.",
                    TotalCalories = 474.0m,
                    TotalProtein = 27.1m,
                    TotalFat = 14.3m,
                    TotalCarbs = 62.2m,
                    PrepTimeMinutes = 18,
                    HouseholdId = null,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                },
                new[] { (BuckwheatProductId, 80.0m, "g"), (EggsProductId, 100.0m, "g"), (BroccoliProductId, 120.0m, "g"), (TomatoProductId, 80.0m, "g") }
            )
        };

        foreach (var (rec, ings) in additionalRecipes)
        {
            if (!await db.Recipes.AnyAsync(r => r.Id == rec.Id))
            {
                db.Recipes.Add(rec);
                await db.SaveChangesAsync();

                db.RecipeIngredients.AddRange(ings.Select(i => new RecipeIngredient
                {
                    Id = Guid.NewGuid(),
                    RecipeId = rec.Id,
                    ProductId = i.ProductId,
                    Quantity = i.Quantity,
                    Unit = i.Unit,
                    IsOptional = false
                }));
                await db.SaveChangesAsync();
            }
        }

    // 6. Цільові норми КБЖВ
        if (!await db.NutritionTargets.AnyAsync(t => t.UserId == OlegUserId))
        {
            db.NutritionTargets.Add(new NutritionTarget
            {
                Id = Guid.NewGuid(),
                UserId = OlegUserId,
                TargetCalories = 2200.0m,
                TargetProtein = 160.0m,
                TargetFat = 65.0m,
                TargetCarbs = 240.0m,
                EffectiveFrom = DateOnly.FromDateTime(DateTime.UtcNow),
                CreatedAt = DateTime.UtcNow
            });
            await db.SaveChangesAsync();
        }

        // 7. Складські запаси (Inventory Items) - FEFO облік з різними строками придатності
        if (!await db.InventoryItems.AnyAsync(i => i.HouseholdId == MainHouseholdId))
        {
            var isRelational = db.Database.IsRelational();
            var inMemoryVersion = isRelational ? 0u : 1u;

            db.InventoryItems.AddRange(
                // 1) Expired (< 0 годин): Шпинат прострочений на 2 дні
                new InventoryItem
                {
                    Id = Guid.Parse("0192e2b2-0000-7000-8000-000000000001"),
                    HouseholdId = MainHouseholdId,
                    ProductId = SpinachProductId,
                    Location = "Fridge",
                    Quantity = 50.0m,
                    Unit = "g",
                    ExpiresAt = DateTime.UtcNow.AddDays(-2),
                    OpenedAt = DateTime.UtcNow.AddDays(-3),
                    CreatedAt = DateTime.UtcNow.AddDays(-3),
                    UpdatedAt = DateTime.UtcNow.AddDays(-3),
                    Version = inMemoryVersion
                },
                // 2) Critical (< 24 годин): Молоко збігає через 14 годин
                new InventoryItem
                {
                    Id = Guid.Parse("0192e2b2-0000-7000-8000-000000000002"),
                    HouseholdId = MainHouseholdId,
                    ProductId = MilkProductId,
                    Location = "Fridge",
                    Quantity = 800.0m,
                    Unit = "ml",
                    ExpiresAt = DateTime.UtcNow.AddHours(14),
                    OpenedAt = DateTime.UtcNow.AddDays(-2),
                    CreatedAt = DateTime.UtcNow.AddDays(-2),
                    UpdatedAt = DateTime.UtcNow.AddDays(-2),
                    Version = inMemoryVersion
                },
                // 3) Expiring Soon (1-3 дні): Куряче філе збігає через 2 дні (150г)
                new InventoryItem
                {
                    Id = Guid.Parse("0192e2b2-0000-7000-8000-000000000003"),
                    HouseholdId = MainHouseholdId,
                    ProductId = ChickenProductId,
                    Location = "Fridge",
                    Quantity = 150.0m,
                    Unit = "g",
                    ExpiresAt = DateTime.UtcNow.AddDays(2),
                    OpenedAt = null,
                    CreatedAt = DateTime.UtcNow.AddDays(-1),
                    UpdatedAt = DateTime.UtcNow.AddDays(-1),
                    Version = inMemoryVersion
                },
                // 4) Fresh (Pantry, 3 місяці): Вівсяні пластівці
                new InventoryItem
                {
                    Id = Guid.Parse("0192e2b2-0000-7000-8000-000000000004"),
                    HouseholdId = MainHouseholdId,
                    ProductId = OatmealProductId,
                    Location = "Pantry",
                    Quantity = 500.0m,
                    Unit = "g",
                    ExpiresAt = DateTime.UtcNow.AddMonths(3),
                    OpenedAt = null,
                    CreatedAt = DateTime.UtcNow.AddDays(-5),
                    UpdatedAt = DateTime.UtcNow.AddDays(-5),
                    Version = inMemoryVersion
                },
                // 5) Fresh (Pantry, 6 місяців): Гречана крупа (100г)
                new InventoryItem
                {
                    Id = Guid.Parse("0192e2b2-0000-7000-8000-000000000005"),
                    HouseholdId = MainHouseholdId,
                    ProductId = BuckwheatProductId,
                    Location = "Pantry",
                    Quantity = 100.0m,
                    Unit = "g",
                    ExpiresAt = DateTime.UtcNow.AddMonths(6),
                    OpenedAt = null,
                    CreatedAt = DateTime.UtcNow.AddDays(-5),
                    UpdatedAt = DateTime.UtcNow.AddDays(-5),
                    Version = inMemoryVersion
                }
            );
            await db.SaveChangesAsync();
        }

        // 8. Базовий список покупок (Shopping List Items)
        if (!await db.ShoppingListItems.AnyAsync(s => s.HouseholdId == MainHouseholdId))
        {
            db.ShoppingListItems.AddRange(
                new ShoppingListItem
                {
                    Id = Guid.Parse("0192e2b5-0000-7000-8000-000000000001"),
                    HouseholdId = MainHouseholdId,
                    ProductName = "Грецький йогурт 2%",
                    Quantity = 3.0m,
                    Unit = "pcs",
                    IsPurchased = false,
                    AddedByUserId = OlegUserId,
                    Version = 1,
                    CreatedAt = DateTime.UtcNow.AddHours(-12),
                    UpdatedAt = DateTime.UtcNow.AddHours(-12)
                },
                new ShoppingListItem
                {
                    Id = Guid.Parse("0192e2b5-0000-7000-8000-000000000002"),
                    HouseholdId = MainHouseholdId,
                    ProductName = "Оливкова олія Extra Virgin",
                    Quantity = 1.0m,
                    Unit = "pcs",
                    IsPurchased = false,
                    AddedByUserId = AnnaUserId,
                    Version = 1,
                    CreatedAt = DateTime.UtcNow.AddHours(-6),
                    UpdatedAt = DateTime.UtcNow.AddHours(-6)
                },
                new ShoppingListItem
                {
                    Id = Guid.Parse("0192e2b5-0000-7000-8000-000000000003"),
                    HouseholdId = MainHouseholdId,
                    ProductName = "Курячі яйця C0",
                    Quantity = 10.0m,
                    Unit = "pcs",
                    IsPurchased = true,
                    AddedByUserId = OlegUserId,
                    Version = 1,
                    CreatedAt = DateTime.UtcNow.AddDays(-1),
                    UpdatedAt = DateTime.UtcNow.AddHours(-2)
                },
                new ShoppingListItem
                {
                    Id = Guid.Parse("0192e2b5-0000-7000-8000-000000000004"),
                    HouseholdId = MainHouseholdId,
                    ProductName = "Банани свіжі",
                    Quantity = 1.5m,
                    Unit = "kg",
                    IsPurchased = false,
                    AddedByUserId = AnnaUserId,
                    Version = 1,
                    CreatedAt = DateTime.UtcNow.AddHours(-1),
                    UpdatedAt = DateTime.UtcNow.AddHours(-1)
                }
            );
            await db.SaveChangesAsync();
        }
    }
}
