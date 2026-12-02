using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ediens.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddGeminiAiReceiptAliasesAndPhotoMealLog : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_meal_log_items_products_ProductId",
                table: "meal_log_items");

            migrationBuilder.AddColumn<bool>(
                name: "IsImportedToInventory",
                table: "shopping_list_items",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AlterColumn<Guid>(
                name: "ProductId",
                table: "meal_log_items",
                type: "uuid",
                nullable: true,
                oldClrType: typeof(Guid),
                oldType: "uuid");

            migrationBuilder.AddColumn<string>(
                name: "CustomProductName",
                table: "meal_log_items",
                type: "character varying(255)",
                maxLength: 255,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "product_receipt_aliases",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    HouseholdId = table.Column<Guid>(type: "uuid", nullable: false),
                    NormalizedReceiptText = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    RawReceiptText = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    ProductId = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    LastUsedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_product_receipt_aliases", x => x.Id);
                    table.ForeignKey(
                        name: "FK_product_receipt_aliases_households_HouseholdId",
                        column: x => x.HouseholdId,
                        principalTable: "households",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_product_receipt_aliases_products_ProductId",
                        column: x => x.ProductId,
                        principalTable: "products",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "idx_product_receipt_aliases_product",
                table: "product_receipt_aliases",
                column: "ProductId");

            migrationBuilder.CreateIndex(
                name: "uq_product_receipt_aliases_household_text",
                table: "product_receipt_aliases",
                columns: new[] { "HouseholdId", "NormalizedReceiptText" },
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "FK_meal_log_items_products_ProductId",
                table: "meal_log_items",
                column: "ProductId",
                principalTable: "products",
                principalColumn: "Id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_meal_log_items_products_ProductId",
                table: "meal_log_items");

            migrationBuilder.DropTable(
                name: "product_receipt_aliases");

            migrationBuilder.DropColumn(
                name: "IsImportedToInventory",
                table: "shopping_list_items");

            migrationBuilder.DropColumn(
                name: "CustomProductName",
                table: "meal_log_items");

            migrationBuilder.AlterColumn<Guid>(
                name: "ProductId",
                table: "meal_log_items",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("00000000-0000-0000-0000-000000000000"),
                oldClrType: typeof(Guid),
                oldType: "uuid",
                oldNullable: true);

            migrationBuilder.AddForeignKey(
                name: "FK_meal_log_items_products_ProductId",
                table: "meal_log_items",
                column: "ProductId",
                principalTable: "products",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
        }
    }
}
