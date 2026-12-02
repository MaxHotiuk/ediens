export type HouseholdRole = 'Owner' | 'Member' | 'Guest';

export const HOUSEHOLD_ROLE_OPTIONS: ReadonlyArray<{ value: HouseholdRole; label: string }> = [
  { value: 'Owner', label: 'Власник' },
  { value: 'Member', label: 'Учасник' },
  { value: 'Guest', label: 'Гість' },
];

export function getHouseholdRoleLabel(role?: string | null): string {
  switch ((role || '').toLowerCase()) {
    case 'owner':
      return 'Власник';
    case 'guest':
      return 'Гість';
    case 'member':
      return 'Учасник';
    default:
      return role || 'Учасник';
  }
}

export function isHouseholdOwner(role?: string | null): boolean {
  return (role || '').toLowerCase() === 'owner';
}

export function isHouseholdGuest(role?: string | null): boolean {
  return (role || '').toLowerCase() === 'guest';
}
