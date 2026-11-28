using Ediens.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ediens.Api.Data.Migrations
{
    [DbContext(typeof(EdiensDbContext))]
    [Migration("20261128161800_RemoveRecipeDescription")]
    public partial class RemoveRecipeDescription : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Description",
                table: "recipes");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Description",
                table: "recipes",
                type: "text",
                nullable: false,
                defaultValue: "");
        }
    }
}
