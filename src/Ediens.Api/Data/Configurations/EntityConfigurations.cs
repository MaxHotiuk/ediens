using Ediens.Api.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Ediens.Api.Data.Configurations;

public class UserConfiguration : IEntityTypeConfiguration<User>
{
    public void Configure(EntityTypeBuilder<User> builder)
    {
        builder.ToTable("users");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.Email).HasMaxLength(255).IsRequired();
        builder.HasIndex(e => e.Email).IsUnique().HasDatabaseName("uq_users_email");

        builder.Property(e => e.PasswordHash).IsRequired();
        builder.Property(e => e.DisplayName).HasMaxLength(100);
        builder.Property(e => e.SecurityStamp).HasMaxLength(64).IsRequired();
        builder.Property(e => e.FailedLoginAttempts).HasDefaultValue(0).IsRequired();
        builder.Property(e => e.LockoutEndUtc);
        builder.Property(e => e.LastLoginAt);
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.UpdatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
    }
}

public class RefreshTokenConfiguration : IEntityTypeConfiguration<RefreshToken>
{
    public void Configure(EntityTypeBuilder<RefreshToken> builder)
    {
        builder.ToTable("refresh_tokens");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.FamilyId).IsRequired();
        builder.Property(e => e.TokenHash).HasMaxLength(64).IsRequired();
        builder.HasIndex(e => e.TokenHash).IsUnique().HasDatabaseName("uq_refresh_tokens_token_hash");

        builder.Property(e => e.ExpiresAt).IsRequired();
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.CreatedByIp).HasMaxLength(45);
        builder.Property(e => e.UserAgent).HasMaxLength(512);
        builder.Property(e => e.RevokedAt);
        builder.Property(e => e.RevokedReason).HasMaxLength(64);
        builder.Property(e => e.ReplacedByTokenHash).HasMaxLength(64);

        builder.HasOne(e => e.User)
            .WithMany(u => u.RefreshTokens)
            .HasForeignKey(e => e.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(e => new { e.UserId, e.FamilyId }).HasDatabaseName("idx_refresh_tokens_user_family");
        builder.HasIndex(e => e.ExpiresAt).HasDatabaseName("idx_refresh_tokens_expires");
    }
}

public class HouseholdConfiguration : IEntityTypeConfiguration<Household>
{
    public void Configure(EntityTypeBuilder<Household> builder)
    {
        builder.ToTable("households");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.Name).HasMaxLength(150).IsRequired();
        builder.Property(e => e.InviteCode).HasMaxLength(16).IsRequired();
        builder.HasIndex(e => e.InviteCode).IsUnique().HasDatabaseName("uq_households_invite_code");

        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.UpdatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
    }
}

public class HouseholdMemberConfiguration : IEntityTypeConfiguration<HouseholdMember>
{
    public void Configure(EntityTypeBuilder<HouseholdMember> builder)
    {
        builder.ToTable("household_members", t =>
            t.HasCheckConstraint("chk_household_members_role", "\"Role\" IN ('Owner', 'Member', 'Guest')"));
        builder.HasKey(e => new { e.HouseholdId, e.UserId });

        builder.Property(e => e.Role).HasMaxLength(20).IsRequired();
        builder.Property(e => e.JoinedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

        builder.HasOne(e => e.Household)
            .WithMany(h => h.Members)
            .HasForeignKey(e => e.HouseholdId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(e => e.User)
            .WithMany(u => u.HouseholdMembers)
            .HasForeignKey(e => e.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(e => e.UserId).HasDatabaseName("idx_household_members_user");
    }
}

public class ProductConfiguration : IEntityTypeConfiguration<Product>
{
    public void Configure(EntityTypeBuilder<Product> builder)
    {
        builder.ToTable("products");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.Name).HasMaxLength(255).IsRequired();
        builder.Property(e => e.Barcode).HasMaxLength(13);
        builder.HasIndex(e => e.Barcode)
            .IsUnique()
            .HasFilter("\"Barcode\" IS NOT NULL")
            .HasDatabaseName("idx_products_barcode");

        builder.Property(e => e.Brand).HasMaxLength(150);
        builder.Property(e => e.CaloriesPer100g).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.ProteinPer100g).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.FatPer100g).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.CarbsPer100g).HasPrecision(6, 2).IsRequired();

        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.UpdatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
    }
}

public class InventoryItemConfiguration : IEntityTypeConfiguration<InventoryItem>
{
    public void Configure(EntityTypeBuilder<InventoryItem> builder)
    {
        builder.ToTable("inventory_items", t =>
        {
            t.HasCheckConstraint("chk_inventory_items_quantity", "\"Quantity\" >= 0");
            t.HasCheckConstraint("chk_inventory_items_location", "\"Location\" IN ('Fridge', 'Freezer', 'Pantry')");
            t.HasCheckConstraint("chk_inventory_items_unit", "\"Unit\" IN ('g', 'ml', 'pcs')");
        });
        builder.HasKey(e => e.Id);

        builder.Property(e => e.Location).HasMaxLength(20).IsRequired();
        builder.Property(e => e.Quantity).HasPrecision(10, 2).IsRequired();
        builder.Property(e => e.Unit).HasMaxLength(10).IsRequired();
        builder.Property(e => e.ExpiresAt).IsRequired();
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.UpdatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

        // PostgreSQL xmin Concurrency Token (RowVersion)
        builder.Property(e => e.Version).IsRowVersion();

        builder.HasOne(e => e.Household)
            .WithMany(h => h.InventoryItems)
            .HasForeignKey(e => e.HouseholdId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(e => e.Product)
            .WithMany(p => p.InventoryItems)
            .HasForeignKey(e => e.ProductId)
            .OnDelete(DeleteBehavior.Restrict);

        // FEFO partial composite index
        builder.HasIndex(e => new { e.HouseholdId, e.ExpiresAt })
            .HasFilter("\"Quantity\" > 0")
            .HasDatabaseName("idx_inventory_fefo");

        builder.HasIndex(e => e.ProductId).HasDatabaseName("idx_inventory_product");
    }
}

public class NutritionTargetConfiguration : IEntityTypeConfiguration<NutritionTarget>
{
    public void Configure(EntityTypeBuilder<NutritionTarget> builder)
    {
        builder.ToTable("nutrition_targets");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.TargetCalories).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.TargetProtein).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.TargetFat).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.TargetCarbs).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.EffectiveFrom).IsRequired();
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

        builder.HasOne(e => e.User)
            .WithMany(u => u.NutritionTargets)
            .HasForeignKey(e => e.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(e => new { e.UserId, e.EffectiveFrom }).HasDatabaseName("idx_nutrition_targets_user");
    }
}

public class MealLogConfiguration : IEntityTypeConfiguration<MealLog>
{
    public void Configure(EntityTypeBuilder<MealLog> builder)
    {
        builder.ToTable("meal_logs");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.MealType).HasMaxLength(20).IsRequired();
        builder.Property(e => e.Calories).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.Protein).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.Fat).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.Carbs).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.SourceType).HasMaxLength(32);
        builder.Property(e => e.Servings).HasPrecision(8, 2);
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.LoggedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

        builder.HasIndex(e => new { e.UserId, e.IdempotencyKey })
            .IsUnique()
            .HasFilter("\"IdempotencyKey\" IS NOT NULL")
            .HasDatabaseName("uq_meal_logs_idempotency");

        builder.HasOne(e => e.User)
            .WithMany(u => u.MealLogs)
            .HasForeignKey(e => e.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(e => e.Household)
            .WithMany()
            .HasForeignKey(e => e.HouseholdId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasIndex(e => new { e.UserId, e.LoggedAt }).HasDatabaseName("idx_meal_logs_user_date");
        builder.HasIndex(e => e.HouseholdId).HasDatabaseName("idx_meal_logs_household");
    }
}

public class MealLogItemConfiguration : IEntityTypeConfiguration<MealLogItem>
{
    public void Configure(EntityTypeBuilder<MealLogItem> builder)
    {
        builder.ToTable("meal_log_items");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.Quantity).HasPrecision(10, 2).IsRequired();
        builder.Property(e => e.Unit).HasMaxLength(10).IsRequired();
        builder.Property(e => e.CustomProductName).HasMaxLength(255);
        builder.Property(e => e.Calories).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.Protein).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.Fat).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.Carbs).HasPrecision(6, 2).IsRequired();

        builder.HasOne(e => e.MealLog)
            .WithMany(m => m.Items)
            .HasForeignKey(e => e.MealLogId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(e => e.Product)
            .WithMany(p => p.MealLogItems)
            .HasForeignKey(e => e.ProductId)
            .IsRequired(false)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasIndex(e => e.MealLogId).HasDatabaseName("idx_meal_log_items_parent");
    }
}

public class RecipeConfiguration : IEntityTypeConfiguration<Recipe>
{
    public void Configure(EntityTypeBuilder<Recipe> builder)
    {
        builder.ToTable("recipes");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.Title).HasMaxLength(255).IsRequired();
        builder.Property(e => e.Instructions).IsRequired();
        builder.Property(e => e.TotalCalories).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.TotalProtein).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.TotalFat).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.TotalCarbs).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.PrepTimeMinutes).HasDefaultValue(15);
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.UpdatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

        builder.HasOne(e => e.Household)
            .WithMany(h => h.Recipes)
            .HasForeignKey(e => e.HouseholdId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(e => e.HouseholdId).HasDatabaseName("idx_recipes_household");
    }
}

public class RecipeIngredientConfiguration : IEntityTypeConfiguration<RecipeIngredient>
{
    public void Configure(EntityTypeBuilder<RecipeIngredient> builder)
    {
        builder.ToTable("recipe_ingredients");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.Quantity).HasPrecision(10, 2).IsRequired();
        builder.Property(e => e.Unit).HasMaxLength(10).IsRequired();
        builder.Property(e => e.OptionGroupKey).HasMaxLength(64);
        builder.Property(e => e.GroupLabel).HasMaxLength(100);
        builder.Property(e => e.SortOrder).HasDefaultValue(0).IsRequired();

        builder.HasOne(e => e.Recipe)
            .WithMany(r => r.Ingredients)
            .HasForeignKey(e => e.RecipeId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(e => e.Product)
            .WithMany(p => p.RecipeIngredients)
            .HasForeignKey(e => e.ProductId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(e => e.RecipeId).HasDatabaseName("idx_recipe_ingredients_recipe");
        builder.HasIndex(e => e.ProductId).HasDatabaseName("idx_recipe_ingredients_product");
        builder.HasIndex(e => new { e.RecipeId, e.OptionGroupKey }).HasDatabaseName("idx_recipe_ingredients_recipe_group");
    }
}

public class ShoppingListItemConfiguration : IEntityTypeConfiguration<ShoppingListItem>
{
    public void Configure(EntityTypeBuilder<ShoppingListItem> builder)
    {
        builder.ToTable("shopping_list_items");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.ProductName).HasMaxLength(255).IsRequired();
        builder.Property(e => e.Quantity).HasPrecision(10, 2).IsRequired();
        builder.Property(e => e.PlannedQuantity).HasPrecision(10, 2).HasDefaultValue(0m).IsRequired();
        builder.Property(e => e.Unit).HasMaxLength(10).IsRequired();
        builder.Property(e => e.IsImportedToInventory).HasDefaultValue(false).IsRequired();
        builder.Property(e => e.Version).HasDefaultValue(1);
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.UpdatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

        builder.HasOne(e => e.Household)
            .WithMany(h => h.ShoppingListItems)
            .HasForeignKey(e => e.HouseholdId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(e => e.AddedByUser)
            .WithMany(u => u.ShoppingListItems)
            .HasForeignKey(e => e.AddedByUserId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasOne(e => e.Product)
            .WithMany(p => p.ShoppingListItems)
            .HasForeignKey(e => e.ProductId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasIndex(e => new { e.HouseholdId, e.IsPurchased })
            .HasDatabaseName("idx_shopping_list_household");
    }
}

public class OutboxMessageConfiguration : IEntityTypeConfiguration<OutboxMessage>
{
    public void Configure(EntityTypeBuilder<OutboxMessage> builder)
    {
        builder.ToTable("outbox_messages");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.EventType).HasMaxLength(100).IsRequired();
        builder.Property(e => e.Payload).HasColumnType("jsonb").IsRequired();
        builder.Property(e => e.Status).HasMaxLength(20).IsRequired().HasDefaultValue("PENDING");
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

        builder.HasIndex(e => e.CreatedAt)
            .HasFilter("\"Status\" = 'PENDING'")
            .HasDatabaseName("idx_outbox_pending");
    }
}

public class IdempotencyRecordConfiguration : IEntityTypeConfiguration<IdempotencyRecord>
{
    public void Configure(EntityTypeBuilder<IdempotencyRecord> builder)
    {
        builder.ToTable("idempotency_records");
        builder.HasKey(e => e.IdempotencyKey);

        builder.Property(e => e.IdempotencyKey).HasMaxLength(64);
        builder.Property(e => e.RequestPath).HasMaxLength(255).IsRequired();
        builder.Property(e => e.ResponseBody).HasColumnType("jsonb").IsRequired();
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.ExpiresAt).IsRequired();

        builder.HasOne(e => e.User)
            .WithMany(u => u.IdempotencyRecords)
            .HasForeignKey(e => e.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(e => e.ExpiresAt).HasDatabaseName("idx_idempotency_expiry");
    }
}

public class PlannedRecipeConfiguration : IEntityTypeConfiguration<PlannedRecipe>
{
    public void Configure(EntityTypeBuilder<PlannedRecipe> builder)
    {
        builder.ToTable("planned_recipes");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.Servings).IsRequired().HasDefaultValue(1);
        builder.Property(e => e.Notes).HasMaxLength(500);
        builder.Property(e => e.ChosenIngredientsJson).HasColumnType("jsonb");
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.UpdatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

        builder.HasOne(e => e.Household)
            .WithMany()
            .HasForeignKey(e => e.HouseholdId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(e => e.Recipe)
            .WithMany()
            .HasForeignKey(e => e.RecipeId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(e => new { e.HouseholdId, e.RecipeId })
            .HasDatabaseName("idx_planned_recipes_household_recipe");
    }
}

public class PreparedDishConfiguration : IEntityTypeConfiguration<PreparedDish>
{
    public void Configure(EntityTypeBuilder<PreparedDish> builder)
    {
        builder.ToTable("prepared_dishes", t =>
        {
            t.HasCheckConstraint("chk_prepared_dishes_total_servings", "\"TotalServings\" > 0");
            t.HasCheckConstraint("chk_prepared_dishes_remaining_servings", "\"RemainingServings\" >= 0 AND \"RemainingServings\" <= \"TotalServings\"");
        });
        builder.HasKey(e => e.Id);

        builder.Property(e => e.Name).HasMaxLength(255).IsRequired();
        builder.Property(e => e.TotalServings).IsRequired();
        builder.Property(e => e.RemainingServings).IsRequired();
        builder.Property(e => e.CaloriesPerServing).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.ProteinPerServing).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.FatPerServing).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.CarbsPerServing).HasPrecision(6, 2).IsRequired();
        builder.Property(e => e.ChosenIngredientsJson).HasColumnType("jsonb").IsRequired();
        builder.Property(e => e.PreparedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.ExpiresAt).IsRequired();
        builder.Property(e => e.Version).IsRowVersion();
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.UpdatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

        builder.HasOne(e => e.Household)
            .WithMany()
            .HasForeignKey(e => e.HouseholdId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(e => e.Recipe)
            .WithMany()
            .HasForeignKey(e => e.RecipeId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasOne(e => e.PreparedByUser)
            .WithMany()
            .HasForeignKey(e => e.PreparedByUserId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasIndex(e => new { e.HouseholdId, e.RemainingServings })
            .HasFilter("\"RemainingServings\" > 0")
            .HasDatabaseName("idx_prepared_dishes_household_active");
    }
}

public class DailyNutritionSummaryConfiguration : IEntityTypeConfiguration<DailyNutritionSummary>
{
    public void Configure(EntityTypeBuilder<DailyNutritionSummary> builder)
    {
        builder.ToTable("daily_nutrition_summaries");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.Date).IsRequired();
        builder.Property(e => e.TotalCalories).HasPrecision(8, 2).IsRequired();
        builder.Property(e => e.TotalProtein).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.TotalFat).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.TotalCarbs).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.MealsCount).IsRequired();
        builder.Property(e => e.TargetCalories).HasPrecision(8, 2).IsRequired();
        builder.Property(e => e.TargetProtein).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.TargetFat).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.TargetCarbs).HasPrecision(7, 2).IsRequired();
        builder.Property(e => e.UpdatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

        builder.HasOne(e => e.User)
            .WithMany()
            .HasForeignKey(e => e.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(e => new { e.UserId, e.Date })
            .IsUnique()
            .HasDatabaseName("uq_daily_nutrition_summaries_user_date");
    }
}

public class ProductReceiptAliasConfiguration : IEntityTypeConfiguration<ProductReceiptAlias>
{
    public void Configure(EntityTypeBuilder<ProductReceiptAlias> builder)
    {
        builder.ToTable("product_receipt_aliases");
        builder.HasKey(e => e.Id);

        builder.Property(e => e.NormalizedReceiptText).HasMaxLength(255).IsRequired();
        builder.Property(e => e.RawReceiptText).HasMaxLength(255).IsRequired();
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        builder.Property(e => e.LastUsedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

        builder.HasOne(e => e.Household)
            .WithMany()
            .HasForeignKey(e => e.HouseholdId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(e => e.Product)
            .WithMany()
            .HasForeignKey(e => e.ProductId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(e => new { e.HouseholdId, e.NormalizedReceiptText })
            .IsUnique()
            .HasDatabaseName("uq_product_receipt_aliases_household_text");

        builder.HasIndex(e => e.ProductId)
            .HasDatabaseName("idx_product_receipt_aliases_product");
    }
}
