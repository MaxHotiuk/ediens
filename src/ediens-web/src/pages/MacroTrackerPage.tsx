import { MacroTrackerView } from '../features/macros/MacroTrackerView';
import { getActiveHouseholdId } from '../api/client';

export interface MacroTrackerPageProps {
  householdId?: string;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function MacroTrackerPage({ householdId, onShowToast }: MacroTrackerPageProps) {
  const resolvedHouseholdId = householdId || getActiveHouseholdId();
  return <MacroTrackerView householdId={resolvedHouseholdId} onShowToast={onShowToast} />;
}
