namespace Ediens.Api.Common.Domain;

/// <summary>
/// Shared unit normalization, base-unit conversion (kg->g, l->ml), and piece-weight ratio helper.
/// </summary>
public static class UnitHelper
{
    public static readonly string[] CanonicalInventoryUnits = ["g", "ml", "pcs"];
    public static readonly string[] SupportedShoppingUnits = ["g", "kg", "ml", "l", "pcs"];
    public static readonly string[] CanonicalLocations = ["Fridge", "Freezer", "Pantry"];

    public static bool TryNormalizeInventoryUnit(string? unit, out string normalized)
    {
        switch ((unit ?? string.Empty).Trim().ToLowerInvariant())
        {
            case "g":
                normalized = "g";
                return true;
            case "ml":
                normalized = "ml";
                return true;
            case "pcs":
                normalized = "pcs";
                return true;
            default:
                normalized = string.Empty;
                return false;
        }
    }

    public static bool TryNormalizeToBaseUnit(string? unit, decimal quantity, out string baseUnit, out decimal baseQuantity)
    {
        switch ((unit ?? string.Empty).Trim().ToLowerInvariant())
        {
            case "g":
                baseUnit = "g";
                baseQuantity = quantity;
                return true;
            case "kg":
                baseUnit = "g";
                baseQuantity = Math.Round(quantity * 1000m, 2);
                return true;
            case "ml":
                baseUnit = "ml";
                baseQuantity = quantity;
                return true;
            case "l":
                baseUnit = "ml";
                baseQuantity = Math.Round(quantity * 1000m, 2);
                return true;
            case "pcs":
                baseUnit = "pcs";
                baseQuantity = quantity;
                return true;
            default:
                baseUnit = string.Empty;
                baseQuantity = 0m;
                return false;
        }
    }

    public static bool TryConvertQuantity(decimal quantity, string? fromUnit, string? toUnit, out decimal converted)
    {
        var from = (fromUnit ?? string.Empty).Trim().ToLowerInvariant();
        var to = (toUnit ?? string.Empty).Trim().ToLowerInvariant();

        if (string.IsNullOrEmpty(from) || string.IsNullOrEmpty(to))
        {
            converted = 0m;
            return false;
        }

        if (from == to)
        {
            converted = quantity;
            return true;
        }

        if (from == "kg" && to == "g")
        {
            converted = quantity * 1000m;
            return true;
        }
        if (from == "g" && to == "kg")
        {
            converted = quantity / 1000m;
            return true;
        }
        if (from == "l" && to == "ml")
        {
            converted = quantity * 1000m;
            return true;
        }
        if (from == "ml" && to == "l")
        {
            converted = quantity / 1000m;
            return true;
        }

        converted = 0m;
        return false;
    }

    public static bool TryNormalizeLocation(string? location, out string normalized)
    {
        switch ((location ?? string.Empty).Trim().ToLowerInvariant())
        {
            case "fridge":
                normalized = "Fridge";
                return true;
            case "freezer":
                normalized = "Freezer";
                return true;
            case "pantry":
                normalized = "Pantry";
                return true;
            default:
                normalized = string.Empty;
                return false;
        }
    }

    public static decimal GetPieceWeightRatio(string productName)
    {
        var name = (productName ?? string.Empty).ToLowerInvariant();
        if (name.Contains("яйц") || name.Contains("egg")) return 0.55m;
        if (name.Contains("банан") || name.Contains("banana")) return 1.20m;
        if (name.Contains("яблук") || name.Contains("apple")) return 1.50m;
        if (name.Contains("апельсин") || name.Contains("orange")) return 1.50m;
        if (name.Contains("авокадо") || name.Contains("avocado")) return 1.50m;
        if (name.Contains("йогурт") || name.Contains("yogurt")) return 1.25m;
        if (name.Contains("батончик") || name.Contains("bar")) return 0.50m;
        if (name.Contains("скибк") || name.Contains("хліб") || name.Contains("bread") || name.Contains("toast")) return 0.35m;
        return 1.0m;
    }
}

