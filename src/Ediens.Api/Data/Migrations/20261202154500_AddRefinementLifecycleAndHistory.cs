using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ediens.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddRefinementLifecycleAndHistory : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                ALTER TABLE recipe_ingredients ADD COLUMN IF NOT EXISTS "GroupLabel" character varying(100);
                ALTER TABLE recipe_ingredients ADD COLUMN IF NOT EXISTS "OptionGroupKey" character varying(64);
                ALTER TABLE recipe_ingredients ADD COLUMN IF NOT EXISTS "SortOrder" integer NOT NULL DEFAULT 0;
                CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_recipe_group ON recipe_ingredients ("RecipeId", "OptionGroupKey");

                ALTER TABLE planned_recipes ADD COLUMN IF NOT EXISTS "ChosenIngredientsJson" jsonb;

                ALTER TABLE meal_logs ADD COLUMN IF NOT EXISTS "HouseholdId" uuid;
                ALTER TABLE meal_logs ADD COLUMN IF NOT EXISTS "Servings" numeric(8,2);
                ALTER TABLE meal_logs ADD COLUMN IF NOT EXISTS "SourceId" uuid;
                ALTER TABLE meal_logs ADD COLUMN IF NOT EXISTS "SourceType" character varying(32);
                CREATE INDEX IF NOT EXISTS idx_meal_logs_household ON meal_logs ("HouseholdId");

                DO $$
                BEGIN
                    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_meal_logs_households_HouseholdId') THEN
                        ALTER TABLE meal_logs ADD CONSTRAINT "FK_meal_logs_households_HouseholdId" FOREIGN KEY ("HouseholdId") REFERENCES households ("Id") ON DELETE SET NULL;
                    END IF;
                END $$;

                CREATE TABLE IF NOT EXISTS prepared_dishes (
                    "Id" uuid NOT NULL,
                    "HouseholdId" uuid NOT NULL,
                    "RecipeId" uuid NULL,
                    "Name" character varying(255) NOT NULL,
                    "TotalServings" integer NOT NULL,
                    "RemainingServings" integer NOT NULL,
                    "CaloriesPerServing" numeric(7,2) NOT NULL,
                    "ProteinPerServing" numeric(6,2) NOT NULL,
                    "FatPerServing" numeric(6,2) NOT NULL,
                    "CarbsPerServing" numeric(6,2) NOT NULL,
                    "ChosenIngredientsJson" jsonb NOT NULL,
                    "PreparedAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    "ExpiresAt" timestamp with time zone NOT NULL,
                    "PreparedByUserId" uuid NULL,
                    "CreatedAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    "UpdatedAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    CONSTRAINT "PK_prepared_dishes" PRIMARY KEY ("Id"),
                    CONSTRAINT chk_prepared_dishes_remaining_servings CHECK ("RemainingServings" >= 0 AND "RemainingServings" <= "TotalServings"),
                    CONSTRAINT chk_prepared_dishes_total_servings CHECK ("TotalServings" > 0),
                    CONSTRAINT "FK_prepared_dishes_households_HouseholdId" FOREIGN KEY ("HouseholdId") REFERENCES households ("Id") ON DELETE CASCADE,
                    CONSTRAINT "FK_prepared_dishes_recipes_RecipeId" FOREIGN KEY ("RecipeId") REFERENCES recipes ("Id") ON DELETE SET NULL,
                    CONSTRAINT "FK_prepared_dishes_users_PreparedByUserId" FOREIGN KEY ("PreparedByUserId") REFERENCES users ("Id") ON DELETE SET NULL
                );

                CREATE INDEX IF NOT EXISTS idx_prepared_dishes_household_active ON prepared_dishes ("HouseholdId", "RemainingServings") WHERE "RemainingServings" > 0;
                CREATE INDEX IF NOT EXISTS "IX_prepared_dishes_PreparedByUserId" ON prepared_dishes ("PreparedByUserId");
                CREATE INDEX IF NOT EXISTS "IX_prepared_dishes_RecipeId" ON prepared_dishes ("RecipeId");

                CREATE TABLE IF NOT EXISTS daily_nutrition_summaries (
                    "Id" uuid NOT NULL,
                    "UserId" uuid NOT NULL,
                    "Date" date NOT NULL,
                    "TotalCalories" numeric(8,2) NOT NULL,
                    "TotalProtein" numeric(7,2) NOT NULL,
                    "TotalFat" numeric(7,2) NOT NULL,
                    "TotalCarbs" numeric(7,2) NOT NULL,
                    "MealsCount" integer NOT NULL,
                    "TargetCalories" numeric(8,2) NOT NULL,
                    "TargetProtein" numeric(7,2) NOT NULL,
                    "TargetFat" numeric(7,2) NOT NULL,
                    "TargetCarbs" numeric(7,2) NOT NULL,
                    "UpdatedAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    CONSTRAINT "PK_daily_nutrition_summaries" PRIMARY KEY ("Id"),
                    CONSTRAINT "FK_daily_nutrition_summaries_users_UserId" FOREIGN KEY ("UserId") REFERENCES users ("Id") ON DELETE CASCADE
                );

                CREATE UNIQUE INDEX IF NOT EXISTS uq_daily_nutrition_summaries_user_date ON daily_nutrition_summaries ("UserId", "Date");
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "daily_nutrition_summaries");

            migrationBuilder.DropTable(
                name: "prepared_dishes");

            migrationBuilder.DropForeignKey(
                name: "FK_meal_logs_households_HouseholdId",
                table: "meal_logs");

            migrationBuilder.DropIndex(
                name: "idx_meal_logs_household",
                table: "meal_logs");

            migrationBuilder.DropIndex(
                name: "idx_recipe_ingredients_recipe_group",
                table: "recipe_ingredients");

            migrationBuilder.DropColumn(
                name: "HouseholdId",
                table: "meal_logs");

            migrationBuilder.DropColumn(
                name: "Servings",
                table: "meal_logs");

            migrationBuilder.DropColumn(
                name: "SourceId",
                table: "meal_logs");

            migrationBuilder.DropColumn(
                name: "SourceType",
                table: "meal_logs");

            migrationBuilder.DropColumn(
                name: "ChosenIngredientsJson",
                table: "planned_recipes");

            migrationBuilder.DropColumn(
                name: "GroupLabel",
                table: "recipe_ingredients");

            migrationBuilder.DropColumn(
                name: "OptionGroupKey",
                table: "recipe_ingredients");

            migrationBuilder.DropColumn(
                name: "SortOrder",
                table: "recipe_ingredients");
        }
    }
}
