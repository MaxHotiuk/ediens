import { useState, useEffect, useCallback, useRef, FormEvent } from 'react';
import {
  ediensApi,
  HouseholdSummary,
  HouseholdMember,
  EdiensApiError,
} from '../../api/client';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { Input, FormField, FormLabel, FormError } from '../../components/ui/Input';
import { CompactItemRow } from '../../components/viz/CompactItemRow';
import {
  Copy,
  Check,
  Users,
  Shield,
  PlusCircle,
  Loader2,
  Share2,
  RefreshCw,
  Pencil,
  Trash2,
  LogOut,
  UserMinus,
  Home,
  Lock,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  HOUSEHOLD_ROLE_OPTIONS,
  HouseholdRole,
  getHouseholdRoleLabel,
  isHouseholdGuest,
  isHouseholdOwner,
} from './householdRoles';

export interface HouseholdModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeHousehold: HouseholdSummary | null;
  currentUserId?: string;
  onHouseholdJoined: (newHousehold: HouseholdSummary) => void;
  onHouseholdCreated?: (newHousehold: HouseholdSummary) => void;
  onHouseholdUpdated?: (updatedHousehold: HouseholdSummary) => void;
  onHouseholdDeleted?: (deletedHouseholdId: string) => void;
  onHouseholdLeft?: (leftHouseholdId: string) => void;
  onShowToast: (
    title: string,
    desc: string,
    variant?: 'info' | 'success' | 'warning' | 'error'
  ) => void;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof EdiensApiError) {
    return err.problem?.detail || err.message || fallback;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

function getRolePillClasses(role?: string | null): string {
  const normalized = (role || '').toLowerCase();
  if (normalized === 'owner') {
    return 'bg-[#C8F560]/12 text-[#C8F560] border-[#C8F560]/25';
  }
  if (normalized === 'guest') {
    return 'bg-[#181E1B] text-[#8D9B93] border-white/[0.08]';
  }
  return 'bg-[#52D6A8]/12 text-[#52D6A8] border-[#52D6A8]/25';
}

export function HouseholdModal({
  isOpen,
  onClose,
  activeHousehold,
  currentUserId,
  onHouseholdJoined,
  onHouseholdCreated,
  onHouseholdUpdated,
  onHouseholdDeleted,
  onHouseholdLeft,
  onShowToast,
}: HouseholdModalProps) {
  const [displayHousehold, setDisplayHousehold] = useState<HouseholdSummary | null>(activeHousehold);
  const [resolvedUserId, setResolvedUserId] = useState<string | null>(currentUserId ?? null);

  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [isLoadingMembers, setIsLoadingMembers] = useState<boolean>(false);

  const [hasCopied, setHasCopied] = useState<boolean>(false);
  const [isRegeneratingCode, setIsRegeneratingCode] = useState<boolean>(false);

  const [renameInput, setRenameInput] = useState<string>('');
  const [isRenaming, setIsRenaming] = useState<boolean>(false);

  const [updatingRoleUserId, setUpdatingRoleUserId] = useState<string | null>(null);
  const [confirmRemoveUserId, setConfirmRemoveUserId] = useState<string | null>(null);
  const [removingUserId, setRemovingUserId] = useState<string | null>(null);

  const [isConfirmingDelete, setIsConfirmingDelete] = useState<boolean>(false);
  const [isDeletingHousehold, setIsDeletingHousehold] = useState<boolean>(false);
  const [isConfirmingLeave, setIsConfirmingLeave] = useState<boolean>(false);
  const [isLeavingHousehold, setIsLeavingHousehold] = useState<boolean>(false);

  const [newHouseholdName, setNewHouseholdName] = useState<string>('');
  const [isCreatingHousehold, setIsCreatingHousehold] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [inviteCodeInput, setInviteCodeInput] = useState<string>('');
  const [isJoining, setIsJoining] = useState<boolean>(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;

  useEffect(() => {
    setDisplayHousehold(activeHousehold);
    setRenameInput(activeHousehold?.name || '');
    setIsConfirmingDelete(false);
    setIsConfirmingLeave(false);
    setConfirmRemoveUserId(null);
  }, [activeHousehold, isOpen]);

  useEffect(() => {
    if (currentUserId) {
      setResolvedUserId(currentUserId);
      return;
    }
    if (!isOpen) return;

    let cancelled = false;
    ediensApi.auth
      .me()
      .then((res) => {
        if (cancelled) return;
        const uid = res?.user?.id || null;
        if (uid) setResolvedUserId(uid);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [currentUserId, isOpen]);

  const loadMembers = useCallback(async () => {
    if (!activeHousehold?.id) return;
    setIsLoadingMembers(true);
    try {
      const data = await ediensApi.households.getMembers(activeHousehold.id);
      setMembers(data);
    } catch (err: unknown) {
      onShowToastRef.current(
        'Помилка завантаження',
        getErrorMessage(err, 'Не вдалося завантажити перелік учасників'),
        'error'
      );
    } finally {
      setIsLoadingMembers(false);
    }
  }, [activeHousehold?.id]);

  useEffect(() => {
    if (isOpen && activeHousehold?.id) {
      loadMembers();
    }
  }, [isOpen, activeHousehold?.id, loadMembers]);

  const notifyHouseholdsUpdated = () => {
    window.dispatchEvent(new CustomEvent('ediens:households-updated'));
  };

  const handleCopyCode = async () => {
    if (!displayHousehold?.inviteCode) return;
    try {
      await navigator.clipboard.writeText(displayHousehold.inviteCode);
      setHasCopied(true);
      onShowToast(
        'Код скопійовано',
        `Код запрошення "${displayHousehold.inviteCode}" збережено в буфер обміну.`,
        'success'
      );
      setTimeout(() => setHasCopied(false), 2500);
    } catch {
      onShowToast('Помилка буфера', 'Не вдалося скопіювати код у буфер обміну', 'warning');
    }
  };

  const handleRegenerateInviteCode = async () => {
    if (!displayHousehold?.id) return;
    setIsRegeneratingCode(true);
    try {
      const updated = await ediensApi.households.regenerateInviteCode(displayHousehold.id);
      setDisplayHousehold(updated);
      onHouseholdUpdated?.(updated);
      notifyHouseholdsUpdated();
      onShowToast('Код оновлено', `Новий код запрошення: ${updated.inviteCode}`, 'success');
    } catch (err: unknown) {
      onShowToast(
        'Помилка',
        getErrorMessage(err, 'Не вдалося згенерувати новий код запрошення'),
        'error'
      );
    } finally {
      setIsRegeneratingCode(false);
    }
  };

  const handleRenameSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!displayHousehold?.id) return;
    const cleanName = renameInput.trim();
    if (!cleanName || cleanName === displayHousehold.name) return;

    setIsRenaming(true);
    try {
      const updated = await ediensApi.households.update(displayHousehold.id, cleanName);
      setDisplayHousehold(updated);
      setRenameInput(updated.name);
      onHouseholdUpdated?.(updated);
      notifyHouseholdsUpdated();
      onShowToast(
        'Назву оновлено',
        `Домогосподарство перейменовано на «${updated.name}».`,
        'success'
      );
    } catch (err: unknown) {
      onShowToast(
        'Помилка перейменування',
        getErrorMessage(err, 'Не вдалося змінити назву домогосподарства'),
        'error'
      );
    } finally {
      setIsRenaming(false);
    }
  };

  const handleMemberRoleChange = async (memberUserId: string, nextRole: HouseholdRole) => {
    if (!displayHousehold?.id) return;
    setUpdatingRoleUserId(memberUserId);
    try {
      const updated = await ediensApi.households.updateMemberRole(
        displayHousehold.id,
        memberUserId,
        nextRole
      );
      setMembers((prev) =>
        prev.map((m) => (m.userId === memberUserId ? { ...m, role: updated.role } : m))
      );
      notifyHouseholdsUpdated();
      onShowToast(
        'Роль змінено',
        `Нова роль учасника: ${getHouseholdRoleLabel(updated.role)}.`,
        'success'
      );
    } catch (err: unknown) {
      onShowToast(
        'Помилка зміни ролі',
        getErrorMessage(err, 'Не вдалося оновити роль учасника'),
        'error'
      );
    } finally {
      setUpdatingRoleUserId(null);
    }
  };

  const handleRemoveMember = async (memberUserId: string) => {
    if (!displayHousehold?.id) return;
    setRemovingUserId(memberUserId);
    try {
      await ediensApi.households.removeMember(displayHousehold.id, memberUserId);
      setMembers((prev) => prev.filter((m) => m.userId !== memberUserId));
      setConfirmRemoveUserId(null);
      notifyHouseholdsUpdated();
      onShowToast('Учасника видалено', 'Доступ учасника до домогосподарства припинено.', 'info');
    } catch (err: unknown) {
      onShowToast('Помилка видалення', getErrorMessage(err, 'Не вдалося видалити учасника'), 'error');
    } finally {
      setRemovingUserId(null);
    }
  };

  const handleDeleteHousehold = async () => {
    if (!displayHousehold?.id) return;
    const deletedId = displayHousehold.id;
    const deletedName = displayHousehold.name;
    setIsDeletingHousehold(true);
    try {
      await ediensApi.households.remove(deletedId);
      setIsConfirmingDelete(false);
      onHouseholdDeleted?.(deletedId);
      notifyHouseholdsUpdated();
      onShowToast('Домогосподарство видалено', `«${deletedName}» видалено.`, 'info');
      onClose();
    } catch (err: unknown) {
      onShowToast(
        'Помилка видалення',
        getErrorMessage(err, 'Не вдалося видалити домогосподарство'),
        'error'
      );
    } finally {
      setIsDeletingHousehold(false);
    }
  };

  const handleLeaveHousehold = async () => {
    if (!displayHousehold?.id || !resolvedUserId) return;
    const leftId = displayHousehold.id;
    const leftName = displayHousehold.name;
    setIsLeavingHousehold(true);
    try {
      await ediensApi.households.removeMember(leftId, resolvedUserId);
      setIsConfirmingLeave(false);
      onHouseholdLeft?.(leftId);
      notifyHouseholdsUpdated();
      onShowToast('Ви вийшли з домогосподарства', `Ви покинули «${leftName}».`, 'info');
      onClose();
    } catch (err: unknown) {
      onShowToast(
        'Помилка виходу',
        getErrorMessage(err, 'Не вдалося вийти з домогосподарства'),
        'error'
      );
    } finally {
      setIsLeavingHousehold(false);
    }
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    const cleanName = newHouseholdName.trim();
    if (!cleanName) {
      setCreateError('Введіть назву нового домогосподарства.');
      return;
    }

    setIsCreatingHousehold(true);
    try {
      const created = await ediensApi.households.create(cleanName);
      setNewHouseholdName('');
      if (onHouseholdCreated) {
        onHouseholdCreated(created);
      } else {
        onHouseholdJoined(created);
      }
      notifyHouseholdsUpdated();
      onShowToast(
        'Домогосподарство створено',
        `Створено «${created.name}» з вашим статусом Власника.`,
        'success'
      );
      onClose();
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Не вдалося створити домогосподарство');
      setCreateError(msg);
      onShowToast('Помилка створення', msg, 'error');
    } finally {
      setIsCreatingHousehold(false);
    }
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setJoinError(null);

    const cleanCode = inviteCodeInput.trim();
    if (!cleanCode) {
      setJoinError('Будь ласка, введіть код запрошення.');
      return;
    }

    setIsJoining(true);
    try {
      const joinedHousehold = await ediensApi.households.joinHousehold(cleanCode);
      onShowToast(
        'Успішне приєднання',
        `Ви успішно приєдналися до сім'ї «${joinedHousehold.name}».`,
        'success'
      );
      setInviteCodeInput('');
      onHouseholdJoined(joinedHousehold);
      notifyHouseholdsUpdated();
      onClose();
    } catch (err: unknown) {
      const msg = getErrorMessage(
        err,
        'Не вдалося приєднатися до сімʼї. Перевірте правильність коду.'
      );
      setJoinError(msg);
      onShowToast('Помилка приєднання', msg, 'error');
    } finally {
      setIsJoining(false);
    }
  };

  const formatDate = (dateStr: string) => {
    try {
      const date = new Date(dateStr);
      return date.toLocaleDateString('uk-UA', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return dateStr;
    }
  };

  const ownerMode = isHouseholdOwner(displayHousehold?.role);
  const guestMode = isHouseholdGuest(displayHousehold?.role);
  const showInviteCode = Boolean(displayHousehold && !guestMode && displayHousehold.inviteCode);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title={
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-xl bg-[#52D6A8]/15 border border-[#52D6A8]/25 text-[#52D6A8] flex items-center justify-center shrink-0">
            <Users className="h-4 w-4" />
          </div>
          <span className="truncate">
            {displayHousehold ? displayHousehold.name : 'Домогосподарство'}
          </span>
        </div>
      }
      description="Керування учасниками, налаштуваннями домогосподарства та приєднання за кодом"
      footer={
        <Button variant="secondary" size="sm" onClick={onClose}>
          Закрити
        </Button>
      }
    >
      <div className="space-y-5 pt-1 max-h-[72vh] overflow-y-auto pr-1">
        {/* SECTION 1: Active Household Details, Rename & Invite Code */}
        {displayHousehold && (
          <div className="rounded-[20px] bg-[#151A17] border border-white/[0.06] p-4 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Share2 className="h-4 w-4 text-[#52D6A8]" />
                <span className="text-xs font-semibold text-[#F3F6F4]">
                  {ownerMode ? 'Налаштування та код запрошення' : 'Код запрошення до сімʼї'}
                </span>
              </div>
              <span
                className={cn(
                  'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border',
                  getRolePillClasses(displayHousehold.role)
                )}
              >
                {getHouseholdRoleLabel(displayHousehold.role)}
              </span>
            </div>

            {ownerMode && (
              <form onSubmit={handleRenameSubmit} className="flex flex-col sm:flex-row gap-2">
                <Input
                  value={renameInput}
                  onChange={(e) => setRenameInput(e.target.value)}
                  placeholder="Назва домогосподарства"
                  disabled={isRenaming}
                  aria-label="Назва домогосподарства"
                  pill
                />
                <Button
                  type="submit"
                  variant="secondary"
                  size="md"
                  loading={isRenaming}
                  disabled={!renameInput.trim() || renameInput.trim() === displayHousehold.name}
                  icon={<Pencil className="h-3.5 w-3.5" />}
                  className="shrink-0 text-xs"
                >
                  Перейменувати
                </Button>
              </form>
            )}

            {showInviteCode ? (
              <div className="space-y-2.5">
                <p className="text-xs text-[#7E8B84] leading-relaxed">
                  Поділіться кодом із родичами або співмешканцями для спільного доступу до запасів:
                </p>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <div className="flex-1 bg-[#0D110F] border border-white/[0.07] rounded-2xl px-4 py-2.5 font-mono text-sm font-bold tracking-wider text-[#C8F560] flex items-center justify-between select-all">
                    <span>{displayHousehold.inviteCode}</span>
                    <span className="text-[10px] text-[#7E8B84] font-sans font-semibold uppercase tracking-[0.12em]">
                      Код
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant={hasCopied ? 'secondary' : 'primary'}
                      size="sm"
                      onClick={handleCopyCode}
                      icon={
                        hasCopied ? (
                          <Check className="h-3.5 w-3.5 text-[#52D6A8]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )
                      }
                      className="text-xs"
                    >
                      {hasCopied ? 'Скопійовано' : 'Скопіювати'}
                    </Button>

                    {ownerMode && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        loading={isRegeneratingCode}
                        onClick={handleRegenerateInviteCode}
                        icon={<RefreshCw className="h-3.5 w-3.5" />}
                        title="Згенерувати новий код запрошення"
                        className="text-xs"
                      >
                        Оновити
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-[#0D110F] border border-white/[0.06] px-3.5 py-2.5 text-xs text-[#7E8B84] flex items-center gap-2">
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Код запрошення приховано для ролі «{getHouseholdRoleLabel(displayHousehold.role)}».
                </span>
              </div>
            )}
          </div>
        )}

        {/* SECTION 2: Members List with CompactItemRow */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7E8B84]">
              Учасники ({members.length})
            </span>
            {isLoadingMembers && (
              <span className="text-[11px] text-[#7E8B84] flex items-center gap-1.5">
                <Loader2 className="h-3 w-3 animate-spin text-[#52D6A8]" />
                Оновлення...
              </span>
            )}
          </div>

          {isLoadingMembers && members.length === 0 ? (
            <div className="rounded-[20px] border border-white/[0.06] bg-[#151A17] p-6 text-center text-xs text-[#7E8B84] flex flex-col items-center justify-center gap-2">
              <Loader2 className="h-5 w-5 animate-spin text-[#52D6A8]" />
              <span>Завантаження списку учасників...</span>
            </div>
          ) : members.length === 0 ? (
            <div className="rounded-[20px] border border-white/[0.06] bg-[#151A17] p-6 text-center text-xs text-[#7E8B84]">
              Немає зареєстрованих учасників
            </div>
          ) : (
            <div className="space-y-2">
              {members.map((member) => {
                const memberIsOwner = isHouseholdOwner(member.role);
                const isSelf = Boolean(resolvedUserId && member.userId === resolvedUserId);
                const isConfirmingRemove = confirmRemoveUserId === member.userId;
                const initial = member.email ? member.email[0].toUpperCase() : 'U';

                const memberTitle = isSelf ? `${member.email} (Ви)` : member.email;

                return (
                  <CompactItemRow
                    key={member.userId}
                    title={memberTitle}
                    subtitle={`Приєднався ${formatDate(member.joinedAt)}`}
                    icon={
                      memberIsOwner ? (
                        <Shield className="h-4 w-4 text-[#C8F560]" />
                      ) : (
                        <span className="text-xs font-bold text-[#52D6A8]">{initial}</span>
                      )
                    }
                    iconContainerClassName={
                      memberIsOwner
                        ? 'bg-[#C8F560]/10 border-[#C8F560]/25'
                        : 'bg-[#52D6A8]/10 border-[#52D6A8]/20'
                    }
                    trailingValue={
                      ownerMode ? (
                        <div className="flex items-center gap-1.5">
                          <select
                            value={member.role}
                            disabled={updatingRoleUserId === member.userId}
                            onChange={(e) =>
                              handleMemberRoleChange(member.userId, e.target.value as HouseholdRole)
                            }
                            aria-label={`Роль для ${member.email}`}
                            className="rounded-full bg-[#181E1B] border border-white/[0.08] hover:border-white/[0.15] focus:border-[#52D6A8]/50 px-2.5 py-1 text-[11px] font-medium text-[#F3F6F4] outline-none cursor-pointer"
                          >
                            {HOUSEHOLD_ROLE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value} className="bg-[#141916]">
                                {opt.label}
                              </option>
                            ))}
                          </select>

                          {!isSelf &&
                            (isConfirmingRemove ? (
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="danger"
                                  size="sm"
                                  loading={removingUserId === member.userId}
                                  onClick={() => handleRemoveMember(member.userId)}
                                  className="h-7 px-2.5 text-[11px]"
                                >
                                  Так
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setConfirmRemoveUserId(null)}
                                  className="h-7 px-2 text-[11px]"
                                >
                                  Ні
                                </Button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveUserId(member.userId)}
                                title="Видалити учасника"
                                aria-label={`Видалити ${member.email}`}
                                className="h-8 w-8 rounded-full flex items-center justify-center text-[#7E8B84] hover:text-[#E85D5D] hover:bg-[#E85D5D]/10 transition-colors"
                              >
                                <UserMinus className="h-3.5 w-3.5" />
                              </button>
                            ))}
                        </div>
                      ) : (
                        <span
                          className={cn(
                            'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border',
                            getRolePillClasses(member.role)
                          )}
                        >
                          {getHouseholdRoleLabel(member.role)}
                        </span>
                      )
                    }
                  />
                );
              })}
            </div>
          )}
        </div>

        {/* SECTION 3: Create New Household */}
        <div className="rounded-[20px] bg-[#151A17] border border-white/[0.06] p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F3F6F4]">
            <Home className="h-4 w-4 text-[#52D6A8]" />
            <span>Створити нове домогосподарство</span>
          </div>

          <form onSubmit={handleCreateSubmit} className="space-y-2">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <FormField className="flex-1">
                <FormLabel htmlFor="new-household-name" className="sr-only">
                  Назва домогосподарства
                </FormLabel>
                <Input
                  id="new-household-name"
                  value={newHouseholdName}
                  onChange={(e) => {
                    setNewHouseholdName(e.target.value);
                    if (createError) setCreateError(null);
                  }}
                  placeholder="Назва, напр. Дача або Квартира"
                  disabled={isCreatingHousehold}
                  pill
                />
              </FormField>

              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={isCreatingHousehold}
                disabled={!newHouseholdName.trim() || isCreatingHousehold}
                className="shrink-0 text-xs"
              >
                Створити
              </Button>
            </div>

            {createError && <FormError message={createError} />}
          </form>
        </div>

        {/* SECTION 4: Join Household by Code Input */}
        <div className="rounded-[20px] bg-[#151A17] border border-white/[0.06] p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F3F6F4]">
            <PlusCircle className="h-4 w-4 text-[#C8F560]" />
            <span>Приєднатися до сім&apos;ї за кодом</span>
          </div>

          <p className="text-xs text-[#7E8B84] leading-relaxed">
            Введіть отриманий код запрошення, щоб отримати доступ до запасів та списку покупок:
          </p>

          <form onSubmit={handleJoinSubmit} className="space-y-2">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <FormField className="flex-1">
                <FormLabel htmlFor="invite-code-input" className="sr-only">
                  Код запрошення
                </FormLabel>
                <Input
                  id="invite-code-input"
                  value={inviteCodeInput}
                  onChange={(e) => {
                    setInviteCodeInput(e.target.value);
                    if (joinError) setJoinError(null);
                  }}
                  placeholder="Введіть код"
                  className="font-mono uppercase tracking-wide"
                  disabled={isJoining}
                  pill
                />
              </FormField>

              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={isJoining}
                disabled={!inviteCodeInput.trim() || isJoining}
                className="shrink-0 text-xs"
              >
                Приєднатися
              </Button>
            </div>

            {joinError && <FormError message={joinError} />}
          </form>
        </div>

        {/* SECTION 5: Delete or Leave Household */}
        {displayHousehold && (
          <div className="rounded-[20px] border border-[#E85D5D]/20 bg-[#E85D5D]/[0.06] p-4 space-y-3">
            {ownerMode ? (
              isConfirmingDelete ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-xs text-[#F3A2A2]">
                    Видалити «{displayHousehold.name}» назавжди? Усі запаси та списки буде втрачено.
                  </p>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isDeletingHousehold}
                      onClick={() => setIsConfirmingDelete(false)}
                    >
                      Скасувати
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      loading={isDeletingHousehold}
                      onClick={handleDeleteHousehold}
                    >
                      Підтвердити видалення
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-[#F3A2A2]">
                      Видалити домогосподарство
                    </div>
                    <div className="text-[11px] text-[#7E8B84]">
                      Доступно лише власнику домогосподарства.
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => setIsConfirmingDelete(true)}
                  >
                    Видалити
                  </Button>
                </div>
              )
            ) : isConfirmingLeave ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-[#F3A2A2]">
                  Вийти з домогосподарства «{displayHousehold.name}»?
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isLeavingHousehold}
                    onClick={() => setIsConfirmingLeave(false)}
                  >
                    Скасувати
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    loading={isLeavingHousehold}
                    onClick={handleLeaveHousehold}
                  >
                    Підтвердити вихід
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-[#F3F6F4]">
                    Вийти з домогосподарства
                  </div>
                  <div className="text-[11px] text-[#7E8B84]">
                    Ви втратите доступ до спільних запасів і списку покупок.
                  </div>
                </div>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={!resolvedUserId}
                  icon={<LogOut className="h-3.5 w-3.5" />}
                  onClick={() => setIsConfirmingLeave(true)}
                >
                  Вийти
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
