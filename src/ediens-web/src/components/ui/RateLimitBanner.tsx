import { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/utils';
import { Clock, ShieldAlert } from 'lucide-react';

export interface RateLimitBannerProps {
  retryAfterSeconds: number;
  onTimerExpired?: () => void;
  message?: string;
  className?: string;
  isSticky?: boolean;
}

export function RateLimitBanner({
  retryAfterSeconds,
  onTimerExpired,
  message = 'Забагато запитів. Зачекайте трохи перед наступною спробою.',
  className,
  isSticky = true,
}: RateLimitBannerProps) {
  const [timeLeft, setTimeLeft] = useState<number>(retryAfterSeconds);
  const [initialSeconds, setInitialSeconds] = useState<number>(retryAfterSeconds || 30);
  const expiredRef = useRef(onTimerExpired);
  expiredRef.current = onTimerExpired;

  useEffect(() => {
    setTimeLeft(retryAfterSeconds);
    if (retryAfterSeconds > 0) {
      setInitialSeconds(retryAfterSeconds);
    }
  }, [retryAfterSeconds]);

  useEffect(() => {
    if (retryAfterSeconds <= 0) {
      return;
    }

    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          expiredRef.current?.();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [retryAfterSeconds]);

  if (timeLeft <= 0) {
    return null;
  }

  const progressPercent = Math.max(0, Math.min(100, (timeLeft / (initialSeconds || 1)) * 100));

  return (
    <div
      role="alert"
      className={cn(
        'w-full bg-[#181E1B]/95 border-b border-[#EAB34B]/25 text-[#F3F6F4] px-4 py-3 backdrop-blur-xl z-40 transition-all duration-200 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.7)]',
        isSticky && 'sticky top-0',
        className
      )}
    >
      <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-full bg-[#EAB34B]/[0.12] border border-[#EAB34B]/25 flex items-center justify-center shrink-0">
            <ShieldAlert className="h-4 w-4 text-[#EAB34B]" />
          </div>
          <div className="text-xs sm:text-sm">
            <span className="font-semibold text-[#F3F6F4]">{message}</span>
            <span className="text-[#8D9B93] ml-1.5 hidden sm:inline">
              Зачекайте кілька секунд, перш ніж повторити дію.
            </span>
          </div>
        </div>

        {/* Countdown Pill */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#EAB34B]/[0.12] border border-[#EAB34B]/25 font-mono text-xs font-semibold text-[#EAB34B]">
            <Clock className="h-3.5 w-3.5 animate-spin" style={{ animationDuration: '4s' }} />
            <span>Зачекайте {timeLeft} с</span>
          </div>
        </div>
      </div>

      {/* Dynamic Linear Progress Bar */}
      <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white/[0.06]">
        <div
          className="h-full bg-[#EAB34B] transition-all duration-1000 ease-linear"
          style={{ width: `${progressPercent}%` }}
        />
      </div>
    </div>
  );
}
