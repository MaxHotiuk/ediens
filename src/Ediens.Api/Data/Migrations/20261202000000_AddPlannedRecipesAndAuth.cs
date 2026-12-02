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
            if (migrationBuilder.ActiveProvider == "Npgsql.EntityFrameworkCore.PostgreSQL")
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
                        "PlannedDate" timestamp with time zone,
                        "Notes" character varying(500),
                        "CreatedAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        "UpdatedAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        CONSTRAINT "PK_planned_recipes" PRIMARY KEY ("Id"),
                        CONSTRAINT "FK_planned_recipes_households_HouseholdId" FOREIGN KEY ("HouseholdId") REFERENCES households ("Id") ON DELETE CASCADE,
                        CONSTRAINT "FK_planned_recipes_recipes_RecipeId" FOREIGN KEY ("RecipeId") REFERENCES recipes ("Id") ON DELETE CASCADE
                    );

                    CREATE INDEX IF NOT EXISTS idx_planned_recipes_household_recipe
                        ON planned_recipes ("HouseholdId", "RecipeId");
                    CREATE INDEX IF NOT EXISTS "IX_planned_recipes_RecipeId"
                        ON planned_recipes ("RecipeId");

                    CREATE TABLE IF NOT EXISTS refresh_tokens (
                        "Id" uuid NOT NULL,
                        "UserId" uuid NOT NULL,
                        "FamilyId" uuid NOT NULL,
                        "TokenHash" character varying(64) NOT NULL,
                        "ExpiresAt" timestamp with time zone NOT NULL,
                        "CreatedAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        "CreatedByIp" character varying(45),
                        "UserAgent" character varying(512),
                        "RevokedAt" timestamp with time zone,
                        "RevokedReason" character varying(64),
                        "ReplacedByTokenHash" character varying(64),
                        CONSTRAINT "PK_refresh_tokens" PRIMARY KEY ("Id"),
                        CONSTRAINT "FK_refresh_tokens_users_UserId" FOREIGN KEY ("UserId") REFERENCES users ("Id") ON DELETE CASCADE
                    );

                    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expires
                        ON refresh_tokens ("ExpiresAt");
                    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_family
                        ON refresh_tokens ("UserId", "FamilyId");
                    CREATE UNIQUE INDEX IF NOT EXISTS uq_refresh_tokens_token_hash
                        ON refresh_tokens ("TokenHash");

                    DROP INDEX IF EXISTS uq_meal_logs_idempotency;
                    CREATE UNIQUE INDEX IF NOT EXISTS uq_meal_logs_idempotency
                        ON meal_logs ("UserId", "IdempotencyKey")
                        WHERE "IdempotencyKey" IS NOT NULL;

                    UPDATE inventory_items
                    SET "Quantity" = ROUND("Quantity" * 1000, 2),
                        "Unit" = 'g'
                    WHERE LOWER(TRIM("Unit")) = 'kg';

                    UPDATE inventory_items
                    SET "Quantity" = ROUND("Quantity" * 1000, 2),
                        "Unit" = 'ml'
                    WHERE LOWER(TRIM("Unit")) = 'l';

                    UPDATE inventory_items
                    SET "Unit" = LOWER(TRIM("Unit"))
                    WHERE "Unit" <> LOWER(TRIM("Unit"));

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

                return;
            }

            migrationBuilder.AddColumn<string>(
                name: "DisplayName",
                table: "users",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "FailedLoginAttempts",
                table: "users",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<DateTime>(
                name: "LastLoginAt",
                table: "users",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "LockoutEndUtc",
                table: "users",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "SecurityStamp",
                table: "users",
                type: "character varying(64)",
                maxLength: 64,
                nullable: false,
                defaultValueSql: "replace(gen_random_uuid()::text, '-', '')");

            migrationBuilder.AddColumn<decimal>(
                name: "PlannedQuantity",
                table: "shopping_list_items",
                type: "numeric(10,2)",
                precision: 10,
                scale: 2,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.CreateTable(
                name: "planned_recipes",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    HouseholdId = table.Column<Guid>(type: "uuid", nullable: false),
                    RecipeId = table.Column<Guid>(type: "uuid", nullable: false),
                    Servings = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    PlannedDate = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    Notes = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_planned_recipes", x => x.Id);
                    table.ForeignKey(
                        name: "FK_planned_recipes_households_HouseholdId",
                        column: x => x.HouseholdId,
                        principalTable: "households",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_planned_recipes_recipes_RecipeId",
                        column: x => x.RecipeId,
                        principalTable: "recipes",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "refresh_tokens",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    FamilyId = table.Column<Guid>(type: "uuid", nullable: false),
                    TokenHash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    ExpiresAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    CreatedByIp = table.Column<string>(type: "character varying(45)", maxLength: 45, nullable: true),
                    UserAgent = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    RevokedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    RevokedReason = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    ReplacedByTokenHash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_refresh_tokens", x => x.Id);
                    table.ForeignKey(
                        name: "FK_refresh_tokens_users_UserId",
                        column: x => x.UserId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "idx_planned_recipes_household_recipe",
                table: "planned_recipes",
                columns: new[] { "HouseholdId", "RecipeId" });

            migrationBuilder.CreateIndex(
                name: "IX_planned_recipes_RecipeId",
                table: "planned_recipes",
                column: "RecipeId");

            migrationBuilder.CreateIndex(
                name: "idx_refresh_tokens_expires",
                table: "refresh_tokens",
                column: "ExpiresAt");

            migrationBuilder.CreateIndex(
                name: "idx_refresh_tokens_user_family",
                table: "refresh_tokens",
                columns: new[] { "UserId", "FamilyId" });

            migrationBuilder.CreateIndex(
                name: "uq_refresh_tokens_token_hash",
                table: "refresh_tokens",
                column: "TokenHash",
                unique: true);

            migrationBuilder.DropIndex(
                name: "uq_meal_logs_idempotency",
                table: "meal_logs");

            migrationBuilder.CreateIndex(
                name: "uq_meal_logs_idempotency",
                table: "meal_logs",
                columns: new[] { "UserId", "IdempotencyKey" },
                unique: true,
                filter: "\"IdempotencyKey\" IS NOT NULL");

            migrationBuilder.AddCheckConstraint(
                name: "chk_household_members_role",
                table: "household_members",
                sql: "\"Role\" IN ('Owner', 'Member', 'Guest')");

            migrationBuilder.DropIndex(
                name: "uq_meal_logs_idempotency",
                table: "meal_logs");

            migrationBuilder.CreateIndex(
                name: "uq_meal_logs_idempotency",
                table: "meal_logs",
                columns: new[] { "UserId", "IdempotencyKey" },
                unique: true,
                filter: "\"IdempotencyKey\" IS NOT NULL");

            migrationBuilder.AddCheckConstraint(
                name: "chk_inventory_items_location",
                table: "inventory_items",
                sql: "\"Location\" IN ('Fridge', 'Freezer', 'Pantry')");

            migrationBuilder.DropIndex(
                name: "uq_meal_logs_idempotency",
                table: "meal_logs");

            migrationBuilder.CreateIndex(
                name: "uq_meal_logs_idempotency",
                table: "meal_logs",
                columns: new[] { "UserId", "IdempotencyKey" },
                unique: true,
                filter: "\"IdempotencyKey\" IS NOT NULL");

            migrationBuilder.AddCheckConstraint(
                name: "chk_inventory_items_quantity",
                table: "inventory_items",
                sql: "\"Quantity\" >= 0");

            migrationBuilder.DropIndex(
                name: "uq_meal_logs_idempotency",
                table: "meal_logs");

            migrationBuilder.CreateIndex(
                name: "uq_meal_logs_idempotency",
                table: "meal_logs",
                columns: new[] { "UserId", "IdempotencyKey" },
                unique: true,
                filter: "\"IdempotencyKey\" IS NOT NULL");

            migrationBuilder.AddCheckConstraint(
                name: "chk_inventory_items_unit",
                table: "inventory_items",
                sql: "\"Unit\" IN ('g', 'ml', 'pcs')");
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
