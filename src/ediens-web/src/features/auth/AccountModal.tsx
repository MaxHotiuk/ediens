import React, { useEffect, useState } from 'react';
import { LogOut, Mail, User as UserIcon } from 'lucide-react';
import { EdiensApiError } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { useAuth } from './AuthContext';

export interface AccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLogout: () => Promise<void> | void;
  onShowToast?: (
    title: string,
    desc: string,
    variant?: 'info' | 'success' | 'warning' | 'error'
  ) => void;
}

export function AccountModal({
  isOpen,
  onClose,
  onLogout,
  onShowToast,
}: AccountModalProps) {
  const { user, updateProfile } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    if (isOpen && user) {
      setDisplayName(user.displayName ?? '');
      setEmail(user.email ?? '');
      setErrorMessage(null);
    }
  }, [isOpen, user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const trimmedEmail = email.trim();
    const trimmedName = displayName.trim();

    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMessage('Введіть коректну адресу електронної пошти.');
      return;
    }

    if (trimmedName.length > 100) {
      setErrorMessage("Ім'я не може перевищувати 100 символів.");
      return;
    }

    setIsSaving(true);
    try {
      await updateProfile({
        email: trimmedEmail,
        displayName: trimmedName,
      });
      onShowToast?.('Профіль оновлено', 'Ваші персональні дані збережено.', 'success');
      onClose();
    } catch (err: unknown) {
      if (err instanceof EdiensApiError) {
        if (err.problem?.errorCode === 'EMAIL_ALREADY_EXISTS' || err.status === 409) {
          setErrorMessage('Ця електронна пошта вже використовується іншим акаунтом.');
        } else {
          setErrorMessage(err.problem?.detail || err.message);
        }
      } else {
        setErrorMessage('Не вдалося оновити профіль. Спробуйте ще раз.');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleLogoutClick = async () => {
    setIsLoggingOut(true);
    try {
      onClose();
      await onLogout();
    } finally {
      setIsLoggingOut(false);
    }
  };

  const isBusy = isSaving || isLoggingOut;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Обліковий запис"
      description="Редагуйте персональні дані або керуйте поточною сесією."
      maxWidth="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="account-display-name"
            className="block text-xs font-medium text-[#A8B5AE]"
          >
            Ім&apos;я
          </label>
          <Input
            id="account-display-name"
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Ваше ім'я"
            maxLength={100}
            prefixIcon={<UserIcon className="h-4 w-4" />}
            disabled={isBusy}
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="account-email"
            className="block text-xs font-medium text-[#A8B5AE]"
          >
            Електронна пошта
          </label>
          <Input
            id="account-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.com"
            required
            maxLength={255}
            prefixIcon={<Mail className="h-4 w-4" />}
            disabled={isBusy}
          />
        </div>

        {errorMessage && (
          <div className="rounded-2xl border border-[#E85D5D]/30 bg-[#E85D5D]/10 px-3.5 py-2.5 text-xs text-[#F3A2A2]">
            {errorMessage}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="ghost"
            size="md"
            onClick={onClose}
            disabled={isBusy}
          >
            Скасувати
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="md"
            loading={isSaving}
            disabled={isBusy}
          >
            Зберегти
          </Button>
        </div>

        <div className="pt-3 border-t border-white/[0.06]">
          <Button
            type="button"
            variant="danger"
            size="md"
            className="w-full"
            icon={<LogOut className="h-4 w-4" />}
            loading={isLoggingOut}
            disabled={isBusy}
            onClick={handleLogoutClick}
          >
            Вийти з облікового запису
          </Button>
        </div>
      </form>
    </Modal>
  );
}
