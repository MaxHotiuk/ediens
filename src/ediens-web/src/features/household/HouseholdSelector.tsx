import { useState, useEffect, useRef, useCallback } from 'react';
import { ediensApi, HouseholdSummary, EdiensApiError } from '../../api/client';
import { Home, Users, ChevronDown, Check, Settings } from 'lucide-react';
import { cn } from '../../lib/utils';
import { getHouseholdRoleLabel, isHouseholdOwner } from './householdRoles';

export interface HouseholdSelectorProps {
  activeHouseholdId: string;
  onSelectHousehold: (household: HouseholdSummary) => void;
  onOpenManageModal: () => void;
  onShowToast?: (
    title: string,
    desc: string,
    variant?: 'info' | 'success' | 'warning' | 'error'
  ) => void;
  className?: string;
  refreshTrigger?: number;
}

export function HouseholdSelector({
  activeHouseholdId,
  onSelectHousehold,
  onOpenManageModal,
  onShowToast,
  className,
  refreshTrigger = 0,
}: HouseholdSelectorProps) {
  const [households, setHouseholds] = useState<HouseholdSummary[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const activeHouseholdIdRef = useRef(activeHouseholdId);
  activeHouseholdIdRef.current = activeHouseholdId;

  const onSelectHouseholdRef = useRef(onSelectHousehold);
  onSelectHouseholdRef.current = onSelectHousehold;

  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;

  const fetchHouseholds = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await ediensApi.households.getHouseholds();
      setHouseholds(data);

      if (data.length > 0) {
        const current = data.find((h) => h.id === activeHouseholdIdRef.current);
        if (!current && data[0]) {
          onSelectHouseholdRef.current(data[0]);
        }
      }
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося завантажити перелік домогосподарств';
      onShowToastRef.current?.('Помилка домогосподарств', msg, 'error');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchHouseholds();
  }, [fetchHouseholds, refreshTrigger]);

  useEffect(() => {
    const handleHouseholdsUpdated = () => {
      fetchHouseholds();
    };
    window.addEventListener('ediens:households-updated', handleHouseholdsUpdated);
    return () => {
      window.removeEventListener('ediens:households-updated', handleHouseholdsUpdated);
    };
  }, [fetchHouseholds]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const activeHousehold = households.find((h) => h.id === activeHouseholdId) || households[0];

  return (
    <div className={cn('relative min-w-0', className)} ref={dropdownRef}>
      {/* Sleek Dark Glass Pill Trigger */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        className={cn(
          'flex items-center gap-2 text-xs text-[#D7DFDA] bg-[#151A17]/95 backdrop-blur-md hover:bg-[#181E1B] border border-white/[0.07] hover:border-white/[0.14] px-3 py-1.5 rounded-full transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50 select-none max-w-full',
          isOpen && 'border-[#52D6A8]/45 bg-[#181E1B] ring-2 ring-[#52D6A8]/15'
        )}
        title="Перемкнути домогосподарство або керувати учасниками"
      >
        <Home className="h-3.5 w-3.5 text-[#52D6A8] shrink-0" />
        <span className="font-medium text-[#F3F6F4] max-w-[112px] sm:max-w-[180px] truncate">
          {isLoading
            ? 'Завантаження...'
            : activeHousehold
              ? activeHousehold.name
              : 'Домогосподарство'}
        </span>

        {activeHousehold && (
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={cn(
                'hidden sm:inline-flex text-[10px] px-2 py-0.5 rounded-full font-medium border',
                isHouseholdOwner(activeHousehold.role)
                  ? 'bg-[#C8F560]/10 text-[#C8F560] border-[#C8F560]/25'
                  : 'bg-[#181E1B] text-[#8D9B93] border-white/[0.07]'
              )}
            >
              {getHouseholdRoleLabel(activeHousehold.role)}
            </span>
            <span className="flex items-center gap-1 text-[11px] text-[#7E8B84] font-mono tabular-nums">
              <Users className="h-3 w-3 text-[#7E8B84]" />
              <span>{activeHousehold.membersCount}</span>
            </span>
          </div>
        )}

        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 text-[#7E8B84] transition-transform duration-150 shrink-0',
            isOpen && 'rotate-180 text-[#F3F6F4]'
          )}
        />
      </button>

      {/* Frosted Obsidian Dropdown */}
      {isOpen && (
        <div className="absolute left-0 mt-2 w-72 sm:w-80 rounded-[22px] bg-[#141916]/95 backdrop-blur-2xl border border-white/[0.08] shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85)] z-50 p-2 animate-fade-in text-xs">
          <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between text-[#7E8B84]">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#A8B5AE]">
              Домогосподарства
            </span>
            <span className="text-[11px] font-mono text-[#7E8B84] tabular-nums">
              {households.length} {households.length === 1 ? 'сімʼя' : 'сімей'}
            </span>
          </div>

          <div className="py-1.5 space-y-1 max-h-60 overflow-y-auto">
            {households.map((h) => {
              const isSelected = h.id === activeHousehold?.id;
              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => {
                    onSelectHousehold(h);
                    setIsOpen(false);
                  }}
                  className={cn(
                    'w-full flex items-center justify-between px-2.5 py-2 rounded-2xl text-left transition-colors group border',
                    isSelected
                      ? 'bg-[#181E1B] border-white/[0.09] text-[#F3F6F4]'
                      : 'hover:bg-[#181E1B]/70 text-[#A8B5AE] border-transparent'
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0 pr-2">
                    <div
                      className={cn(
                        'h-8 w-8 rounded-xl flex items-center justify-center shrink-0 border',
                        isSelected
                          ? 'bg-[#52D6A8]/15 border-[#52D6A8]/30 text-[#52D6A8]'
                          : 'bg-[#151A17] border-white/[0.06] text-[#7E8B84] group-hover:text-[#F3F6F4]'
                      )}
                    >
                      <Home className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="font-semibold truncate text-[#F3F6F4]">{h.name}</div>
                      <div className="text-[11px] text-[#7E8B84] flex items-center gap-1.5 mt-0.5">
                        <span>{getHouseholdRoleLabel(h.role)}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Users className="h-2.5 w-2.5" />
                          {h.membersCount} {h.membersCount === 1 ? 'учасник' : 'учасники'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 flex items-center">
                    {isSelected && <Check className="h-4 w-4 text-[#C8F560]" />}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-1.5 mt-1 border-t border-white/[0.06]">
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                onOpenManageModal();
              }}
              className="w-full flex items-center gap-2 px-3 py-2.5 rounded-2xl text-[#D7DFDA] hover:text-[#F3F6F4] hover:bg-[#181E1B] text-left transition-colors font-medium"
            >
              <Settings className="h-3.5 w-3.5 text-[#C8F560]" />
              <span>Керування домогосподарствами</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
