import { ShoppingListView } from '../features/shopping/ShoppingListView';

export interface ShoppingListPageProps {
  householdId?: string;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function ShoppingListPage({ householdId, onShowToast }: ShoppingListPageProps) {
  return <ShoppingListView householdId={householdId} onShowToast={onShowToast} />;
}
