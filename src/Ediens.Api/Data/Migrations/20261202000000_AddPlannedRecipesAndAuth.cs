using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ediens.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddPlannedRecipesAndAuth : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                ALTER TABLE users ADD COLUMN IF NOT EXISTS "DisplayName" character varying(100);
                ALTER TABLE users ADD COLUMN IF NOT EXISTS "FailedLoginAttempts" integer NOT NULL DEFAULT 0;
                ALTER TABLE users ADD COLUMN IF NOT EXISTS "LastLoginAt" timestamp with time zone;
                ALTER TABLE users ADD COLUMN IF NOT EXISTS "LockoutEndUtc" timestamp with time zone;
                ALTER TABLE users ADD COLUMN IF NOT EXISTS "SecurityStamp" character varying(64) NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', '');

                ALTER TABLE shopping_list_items ADD COLUMN IF NOT EXISTS "PlannedQuantity" numeric(10,2) NOT NULL DEFAULT 0;

                CREATE TABLE IF NOT EXISTS planned_recipes (
                    "Id" uuid NOT NULL,
                    "HouseholdId" uuid NOT NULL,
                    "RecipeId" uuid NOT NULL,
                    "Servings" integer NOT NULL DEFAULT 1,
                    "PlannedDate" timestamp with time zone NULL,
                    "Notes" character varying(500) NULL,
                    "CreatedAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    "UpdatedAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    CONSTRAINT "PK_planned_recipes" PRIMARY KEY ("Id"),
                    CONSTRAINT "FK_planned_recipes_households_HouseholdId" FOREIGN KEY ("HouseholdId") REFERENCES households ("Id") ON DELETE CASCADE,
                    CONSTRAINT "FK_planned_recipes_recipes_RecipeId" FOREIGN KEY ("RecipeId") REFERENCES recipes ("Id") ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS refresh_tokens (
                    "Id" uuid NOT NULL,
                    "UserId" uuid NOT NULL,
                    "FamilyId" uuid NOT NULL,
                    "TokenHash" character varying(64) NOT NULL,
                    "ExpiresAt" timestamp with time zone NOT NULL,
                    "CreatedAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    "CreatedByIp" character varying(45) NULL,
                    "UserAgent" character varying(512) NULL,
                    "RevokedAt" timestamp with time zone NULL,
                    "RevokedReason" character varying(64) NULL,
                    "ReplacedByTokenHash" character varying(64) NULL,
                    CONSTRAINT "PK_refresh_tokens" PRIMARY KEY ("Id"),
                    CONSTRAINT "FK_refresh_tokens_users_UserId" FOREIGN KEY ("UserId") REFERENCES users ("Id") ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_planned_recipes_household_recipe ON planned_recipes ("HouseholdId", "RecipeId");
                CREATE INDEX IF NOT EXISTS "IX_planned_recipes_RecipeId" ON planned_recipes ("RecipeId");
                CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expires ON refresh_tokens ("ExpiresAt");
                CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_family ON refresh_tokens ("UserId", "FamilyId");
                CREATE UNIQUE INDEX IF NOT EXISTS uq_refresh_tokens_token_hash ON refresh_tokens ("TokenHash");

                DROP INDEX IF EXISTS uq_meal_logs_idempotency;
                CREATE UNIQUE INDEX IF NOT EXISTS uq_meal_logs_idempotency ON meal_logs ("UserId", "IdempotencyKey") WHERE "IdempotencyKey" IS NOT NULL;

                DO $$
                BEGIN
                    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_household_members_role') THEN
                        ALTER TABLE household_members ADD CONSTRAINT chk_household_members_role CHECK ("Role" IN ('Owner', 'Member', 'Guest'));
                    END IF;
                    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_inventory_items_location') THEN
                        ALTER TABLE inventory_items ADD CONSTRAINT chk_inventory_items_location CHECK ("Location" IN ('Fridge', 'Freezer', 'Pantry'));
                    END IF;
                    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_inventory_items_quantity') THEN
                        ALTER TABLE inventory_items ADD CONSTRAINT chk_inventory_items_quantity CHECK ("Quantity" >= 0);
                    END IF;
                    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_inventory_items_unit') THEN
                        ALTER TABLE inventory_items ADD CONSTRAINT chk_inventory_items_unit CHECK ("Unit" IN ('g', 'ml', 'pcs'));
                    END IF;
                END $$;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "planned_recipes");

            migrationBuilder.DropTable(
                name: "refresh_tokens");

            migrationBuilder.DropCheckConstraint(
                name: "chk_household_members_role",
                table: "household_members");

            migrationBuilder.DropCheckConstraint(
                name: "chk_inventory_items_location",
                table: "inventory_items");

            migrationBuilder.DropCheckConstraint(
                name: "chk_inventory_items_quantity",
                table: "inventory_items");

            migrationBuilder.DropCheckConstraint(
                name: "chk_inventory_items_unit",
                table: "inventory_items");

            migrationBuilder.DropColumn(
                name: "DisplayName",
                table: "users");

            migrationBuilder.DropColumn(
                name: "FailedLoginAttempts",
                table: "users");

            migrationBuilder.DropColumn(
                name: "LastLoginAt",
                table: "users");

            migrationBuilder.DropColumn(
                name: "LockoutEndUtc",
                table: "users");

            migrationBuilder.DropColumn(
                name: "SecurityStamp",
                table: "users");

            migrationBuilder.DropColumn(
                name: "PlannedQuantity",
                table: "shopping_list_items");
        }
    }
}
