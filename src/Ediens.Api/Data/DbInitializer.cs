using Ediens.Api.Features.Auth;
using Ediens.Api.Features.Common;

namespace Ediens.Api.Data;

/// <summary>
/// Ініціалізатор схеми та базових даних платформи ēdiens у PostgreSQL.
/// Забезпечує фізичне наповнення таблиць продуктами, рецептами, цільовими нормами КБЖВ
/// та складськими запасами при першому старті.
/// </summary>
public static class DbInitializer
{
    public static async Task SeedAsync(EdiensDbContext db, IPasswordHashingService? passwordHasher = null)
    {
        // Делегуємо до єдиного джерела демо-даних платформи
        await DatabaseSeeder.SeedAsync(db, passwordHasher);
    }
}
