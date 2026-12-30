'use client';

import { useRouter } from 'next/navigation';
import { Mic, MicOff, PhoneOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { CallSessionData } from '@/hooks/use-incoming-calls';
import { initials } from '@/lib/initials';

interface ActiveCallBarProps {
  session: CallSessionData;
  durationSeconds: number;
  isMuted: boolean;
  onToggleMute: () => void;
  onHangup: () => void;
  connecting: boolean;
  onResumeAudio?: () => void;
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function ActiveCallBar({
  session,
  durationSeconds,
  isMuted,
  onToggleMute,
  onHangup,
  connecting,
  onResumeAudio,
}: ActiveCallBarProps) {
  const t = useTranslations('Calls');
  const router = useRouter();
  const contactName =
    session.contact?.name || session.contact?.phone || t('contact');
  const initial = initials(contactName);

  const handleContactClick = () => {
    if (session.conversationId) {
      // Was `/dashboard/inbox?conversationId=…`, which never worked:
      // `(dashboard)` is a route group and does not appear in the URL,
      // and the inbox never read a `conversationId` query param. Two
      // separate reasons the same link went nowhere.
      router.push(`/inbox/${session.conversationId}`);
    }
  };

  return (
    <div className="bg-success text-success-foreground w-full shadow-md transition-all duration-200">
      <div className="mx-auto flex min-h-11 items-center justify-between gap-2 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] text-xs sm:px-6 sm:text-sm">
        {/* Left: Avatar + Name (Click jumps to conversation) */}
        <button
          type="button"
          onClick={handleContactClick}
          className="flex items-center gap-2.5 rounded-md transition-opacity outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-current pointer-coarse:min-h-11"
        >
          <div className="bg-success-foreground/15 flex h-7 w-7 items-center justify-center rounded-full font-semibold">
            {session.contact?.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={session.contact.avatarUrl}
                alt={contactName}
                className="h-7 w-7 rounded-full object-cover"
              />
            ) : (
              <span>{initial}</span>
            )}
          </div>
          <span className="max-w-[150px] truncate font-medium sm:max-w-[250px]">
            {contactName}
          </span>
          <span className="hidden text-xs sm:inline-block">
            ({t('clickToViewChat')})
          </span>
        </button>

        {/* Center: Live Call Duration Timer */}
        <div className="flex items-center gap-2 font-mono font-semibold tracking-wider">
          <span className="motion-waiting h-2 w-2 rounded-full bg-current" />
          <span>
            {!connecting
              ? formatTimer(durationSeconds)
              : t(
                  session.direction === 'BUSINESS_INITIATED'
                    ? 'calling'
                    : 'connecting'
                )}
          </span>
        </div>

        {/* Right: Controls (Mute & Hangup) */}
        <div className="flex items-center gap-1.5">
          {onResumeAudio && (
            <Button
              size="sm"
              variant="outline"
              onClick={onResumeAudio}
              className="text-foreground"
            >
              {t('enableAudio')}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={onToggleMute}
            className={`text-success-foreground hover:bg-success-foreground/15 hover:text-success-foreground h-8 px-2.5 ${
              isMuted ? 'bg-success-foreground/20' : ''
            }`}
            title={isMuted ? t('unmuteMic') : t('muteMic')}
            aria-label={isMuted ? t('unmuteMic') : t('muteMic')}
          >
            {isMuted ? (
              <MicOff className="h-4 w-4" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </Button>

          <Button
            size="sm"
            onClick={onHangup}
            className="bg-destructive text-destructive-foreground hover:bg-destructive-hover h-8 px-3 font-medium shadow-sm"
          >
            <PhoneOff className="mr-1 h-3.5 w-3.5" />
            <span>{t('hangup')}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
