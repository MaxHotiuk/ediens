import { FormEvent, useEffect, useState } from 'react';
import { Lock, Mail, User, Ticket, LogIn, UserPlus, Clock, AlertCircle, Sparkles } from 'lucide-react';
import { EdiensApiError } from '../../api/errorHandler';
import { ProblemDetails, ValidationErrorField } from '../../types/api';
import { useAuth } from './AuthContext';
import { Button } from '../../components/ui/Button';
import { Input, FormField, FormLabel, FormError } from '../../components/ui/Input';

type AuthMode = 'login' | 'register';

interface FieldErrors {
  email?: string;
  password?: string;
  displayName?: string;
  inviteCode?: string;
}

function extractFieldErrors(problem: ProblemDetails): FieldErrors {
  const mapped: FieldErrors = {};
  const raw = problem.errors ?? problem.extensions?.errors;

  if (Array.isArray(raw)) {
    for (const item of raw as ValidationErrorField[]) {
      const key = item.field?.toLowerCase();
      if (key === 'email') mapped.email = item.message;
      if (key === 'password') mapped.password = item.message;
      if (key === 'displayname') mapped.displayName = item.message;
      if (key === 'invitecode') mapped.inviteCode = item.message;
    }
  } else if (raw && typeof raw === 'object') {
    for (const [rawKey, messages] of Object.entries(raw)) {
      const firstMsg = Array.isArray(messages) ? messages[0] : String(messages);
      if (!firstMsg) continue;
      const key = rawKey.toLowerCase();
      if (key === 'email') mapped.email = firstMsg;
      if (key === 'password') mapped.password = firstMsg;
      if (key === 'displayname') mapped.displayName = firstMsg;
      if (key === 'invitecode') mapped.inviteCode = firstMsg;
    }
  }

  const invalidParams = problem.extensions?.invalidParams;
  if (Array.isArray(invalidParams)) {
    for (const param of invalidParams) {
      const key = param.name?.toLowerCase();
      if (key === 'email' && !mapped.email) mapped.email = param.reason;
      if (key === 'password' && !mapped.password) mapped.password = param.reason;
      if (key === 'displayname' && !mapped.displayName) mapped.displayName = param.reason;
      if (key === 'invitecode' && !mapped.inviteCode) mapped.inviteCode = param.reason;
    }
  }

  return mapped;
}

export function AuthPage() {
  const { login, register } = useAuth();

  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [inviteCode, setInviteCode] = useState('');

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(0);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSeconds]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setFieldErrors({});
    setFormError(null);
  };

  const applyDemoCredentials = (demoEmail: string, demoPassword: string) => {
    setMode('login');
    setEmail(demoEmail);
    setPassword(demoPassword);
    setFieldErrors({});
    setFormError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (cooldownSeconds > 0 || isSubmitting) return;

    setFieldErrors({});
    setFormError(null);

    const localErrors: FieldErrors = {};
    if (!email.trim()) {
      localErrors.email = 'Введіть email адресу.';
    }
    if (!password) {
      localErrors.password = 'Введіть пароль.';
    } else if (mode === 'register' && password.length < 8) {
      localErrors.password = 'Пароль повинен містити щонайменше 8 символів, літеру та цифру.';
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === 'login') {
        await login({
          email: email.trim(),
          password,
        });
      } else {
        await register({
          email: email.trim(),
          password,
          displayName: displayName.trim() || null,
          inviteCode: inviteCode.trim() || null,
        });
      }
    } catch (err: unknown) {
      if (err instanceof EdiensApiError) {
        if (err.status === 429) {
          const retryAfter = Number(err.problem.extensions?.retryAfterSeconds) || 30;
          setCooldownSeconds(retryAfter);
          setFormError(`Забагато спроб входу. Спробуйте повторно через ${retryAfter} с.`);
          return;
        }

        const extracted = extractFieldErrors(err.problem);
        if (Object.keys(extracted).length > 0) {
          setFieldErrors(extracted);
        }

        if (err.errorCode === 'EMAIL_ALREADY_EXISTS') {
          setFieldErrors((prev) => ({
            ...prev,
            email: 'Обліковий запис із цим email уже зареєстрований.',
          }));
          return;
        }

        if (err.errorCode === 'INVALID_CREDENTIALS' || err.status === 401) {
          setFormError('Невірний email або пароль.');
          return;
        }

        if (Object.keys(extracted).length === 0) {
          setFormError(err.problem.detail || err.message || 'Не вдалося виконати запит.');
        }
      } else {
        setFormError('Не вдалося зʼєднатися із сервером. Спробуйте пізніше.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0D0B] text-[#F3F6F4] obsidian-ambient-glow flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-md space-y-6 animate-fade-in">
        {/* Brand Header */}
        <div className="text-center space-y-2.5">
          <div className="mx-auto h-13 w-13 h-[52px] w-[52px] rounded-2xl bg-[#181E1B] border border-white/[0.08] text-[#C8F560] flex items-center justify-center font-bold font-mono text-2xl shadow-[0_14px_40px_-10px_rgba(82,214,168,0.22)]">
            ē
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#F3F6F4]">ēdiens</h1>
            <p className="mt-1 text-xs text-[#7E8B84] max-w-xs mx-auto leading-relaxed">
              Керування запасами, планування рецептів та підрахунок макросів
            </p>
          </div>
        </div>

        {/* Frosted Obsidian Card */}
        <div className="rounded-[28px] bg-[#141916]/90 backdrop-blur-2xl border border-white/[0.06] shadow-[0_24px_80px_-16px_rgba(0,0,0,0.85)] p-6 sm:p-7 space-y-5">
          {/* Pill Segment Switcher */}
          <div
            role="tablist"
            aria-label="Режим авторизації"
            className="grid grid-cols-2 gap-1 p-1 rounded-full bg-[#0D110F] border border-white/[0.06]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => switchMode('login')}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-full text-xs font-semibold transition-all ${
                mode === 'login'
                  ? 'bg-[#181E1B] text-[#F3F6F4] border border-white/[0.08] shadow-sm'
                  : 'text-[#7E8B84] hover:text-[#F3F6F4] border border-transparent'
              }`}
            >
              <LogIn
                className={`h-3.5 w-3.5 ${
                  mode === 'login' ? 'text-[#C8F560]' : 'text-[#7E8B84]'
                }`}
              />
              <span>Вхід</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => switchMode('register')}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-full text-xs font-semibold transition-all ${
                mode === 'register'
                  ? 'bg-[#181E1B] text-[#F3F6F4] border border-white/[0.08] shadow-sm'
                  : 'text-[#7E8B84] hover:text-[#F3F6F4] border border-transparent'
              }`}
            >
              <UserPlus
                className={`h-3.5 w-3.5 ${
                  mode === 'register' ? 'text-[#52D6A8]' : 'text-[#7E8B84]'
                }`}
              />
              <span>Реєстрація</span>
            </button>
          </div>

          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#F3F6F4]">
              {mode === 'login' ? 'Вхід до облікового запису' : 'Створення облікового запису'}
            </h2>
            <p className="mt-1 text-xs text-[#7E8B84] leading-relaxed">
              {mode === 'login'
                ? 'Увійдіть, щоб відкрити запаси та плани вашого домогосподарства.'
                : 'Створіть профіль або приєднайтесь до сімʼї за кодом запрошення.'}
            </p>
          </div>

          {cooldownSeconds > 0 && (
            <div
              role="alert"
              className="rounded-2xl bg-[#EAB34B]/[0.10] border border-[#EAB34B]/25 px-3.5 py-2.5 text-xs text-[#EAB34B] flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 shrink-0" />
                <span>Тимчасове обмеження спроб</span>
              </div>
              <span className="font-mono font-semibold shrink-0 tabular-nums">
                {cooldownSeconds} с
              </span>
            </div>
          )}

          {formError && (
            <div
              role="alert"
              className="rounded-2xl bg-[#E85D5D]/[0.10] border border-[#E85D5D]/25 px-3.5 py-2.5 text-xs text-[#F3A2A2] flex items-start gap-2"
            >
              <AlertCircle className="h-4 w-4 text-[#E85D5D] shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <FormField>
              <FormLabel htmlFor="auth-email" required uppercase>
                Email
              </FormLabel>
              <Input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: undefined }));
                }}
                placeholder="name@example.com"
                prefixIcon={<Mail className="h-4 w-4" />}
                error={fieldErrors.email}
                disabled={isSubmitting}
              />
              <FormError message={fieldErrors.email} />
            </FormField>

            <FormField>
              <FormLabel htmlFor="auth-password" required uppercase>
                Пароль
              </FormLabel>
              <Input
                id="auth-password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: undefined }));
                }}
                placeholder={
                  mode === 'register' ? 'Мінімум 8 символів (літера і цифра)' : '••••••••'
                }
                prefixIcon={<Lock className="h-4 w-4" />}
                error={fieldErrors.password}
                disabled={isSubmitting}
              />
              <FormError message={fieldErrors.password} />
            </FormField>

            {mode === 'register' && (
              <>
                <FormField>
                  <FormLabel htmlFor="auth-display-name" uppercase>
                    Ім&apos;я для відображення
                  </FormLabel>
                  <Input
                    id="auth-display-name"
                    type="text"
                    autoComplete="name"
                    value={displayName}
                    onChange={(e) => {
                      setDisplayName(e.target.value);
                      if (fieldErrors.displayName) {
                        setFieldErrors((p) => ({ ...p, displayName: undefined }));
                      }
                    }}
                    placeholder="Необов'язково, напр. Олег"
                    prefixIcon={<User className="h-4 w-4" />}
                    error={fieldErrors.displayName}
                    disabled={isSubmitting}
                  />
                  <FormError message={fieldErrors.displayName} />
                </FormField>

                <FormField>
                  <FormLabel htmlFor="auth-invite-code" uppercase>
                    Код запрошення до сім&apos;ї
                  </FormLabel>
                  <Input
                    id="auth-invite-code"
                    type="text"
                    value={inviteCode}
                    onChange={(e) => {
                      setInviteCode(e.target.value);
                      if (fieldErrors.inviteCode) {
                        setFieldErrors((p) => ({ ...p, inviteCode: undefined }));
                      }
                    }}
                    placeholder="Необов'язково (якщо вас запросили)"
                    className="uppercase font-mono"
                    prefixIcon={<Ticket className="h-4 w-4" />}
                    error={fieldErrors.inviteCode}
                    disabled={isSubmitting}
                  />
                  <FormError message={fieldErrors.inviteCode} />
                </FormField>
              </>
            )}

            <Button
              type="submit"
              variant="primary"
              size="pill-lg"
              loading={isSubmitting}
              disabled={isSubmitting || cooldownSeconds > 0}
              className="w-full"
            >
              {cooldownSeconds > 0
                ? `Зачекайте ${cooldownSeconds} с`
                : mode === 'login'
                  ? 'Увійти'
                  : 'Створити акаунт'}
            </Button>
          </form>

          {/* Understated DEV quick-fill pills */}
          {import.meta.env.DEV && (
            <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
              <div className="flex items-center justify-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7E8B84]">
                <Sparkles className="h-3 w-3 text-[#C8F560]" />
                <span>Швидкий вхід (DEV)</span>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => applyDemoCredentials('oleg@ediens.app', 'EdiensOleg2026!')}
                  disabled={isSubmitting}
                  className="px-3.5 py-1.5 rounded-full bg-[#151A17] border border-white/[0.07] text-[11px] font-medium text-[#A8B5AE] hover:text-[#F3F6F4] hover:border-[#C8F560]/35 transition-colors disabled:opacity-50"
                >
                  Олег · Власник
                </button>
                <button
                  type="button"
                  onClick={() => applyDemoCredentials('anna@ediens.app', 'EdiensAnna2026!')}
                  disabled={isSubmitting}
                  className="px-3.5 py-1.5 rounded-full bg-[#151A17] border border-white/[0.07] text-[11px] font-medium text-[#A8B5AE] hover:text-[#F3F6F4] hover:border-[#52D6A8]/35 transition-colors disabled:opacity-50"
                >
                  Анна · Учасник
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
