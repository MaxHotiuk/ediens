import { InventoryDashboard } from '../features/inventory/InventoryDashboard';

export interface InventoryPageProps {
  householdId?: string;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function InventoryPage({ householdId, onShowToast }: InventoryPageProps) {
  return <InventoryDashboard householdId={householdId} onShowToast={onShowToast} />;
}
