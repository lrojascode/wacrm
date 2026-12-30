'use client';

import { useEffect, useState } from 'react';
import { Phone, PhoneOff, MessageSquare } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { CallSessionData } from '@/hooks/use-incoming-calls';
import { initials } from '@/lib/initials';

interface IncomingCallOverlayProps {
  session: CallSessionData;
  onAnswer: (skipTranscription: boolean) => void;
  onReject: () => void;
}

export function IncomingCallOverlay({
  session,
  onAnswer,
  onReject,
}: IncomingCallOverlayProps) {
  const t = useTranslations('Calls');
  const [skipTranscription, setSkipTranscription] = useState(false);
  const remaining = () =>
    Math.max(
      0,
      Math.ceil((new Date(session.expiresAt).getTime() - Date.now()) / 1000)
    );
  const [secondsLeft, setSecondsLeft] = useState(remaining);
  useEffect(() => {
    const deadline = new Date(session.expiresAt).getTime();
    const timer = window.setInterval(() => {
      setSecondsLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    }, 250);
    return () => window.clearInterval(timer);
  }, [session.expiresAt]);

  const contactName =
    session.contact?.name || session.contact?.phone || t('unknownContact');
  const contactPhone = session.contact?.phone || '';
  const contextLine = session.contact?.lastMessageText;
  const initial = initials(contactName);

  const formattedSeconds = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`;
  const strokeDashoffset = 125.6 * (1 - Math.min(secondsLeft, 60) / 60);

  return (
    <div className="animate-in fade-in slide-in-from-top-4 fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 duration-300 sm:right-4 sm:left-auto sm:w-96">
      <div className="border-border bg-card relative overflow-hidden rounded-2xl border p-5 shadow-2xl backdrop-blur-md">
        <div className="flex items-start gap-4">
          {/* Pulsing Ring & Circular Countdown Progress Arc */}
          <div className="relative flex-shrink-0">
            <span className="motion-ping bg-success/30 absolute -inset-1.5 rounded-full" />
            <div className="bg-success/10 text-success relative flex h-14 w-14 items-center justify-center rounded-full">
              <svg
                className="absolute inset-0 h-14 w-14 -rotate-90 transform"
                viewBox="0 0 48 48"
              >
                <circle
                  cx="24"
                  cy="24"
                  r="20"
                  className="stroke-muted/30"
                  strokeWidth="3"
                  fill="none"
                />
                <circle
                  cx="24"
                  cy="24"
                  r="20"
                  className="stroke-success transition-[stroke-dashoffset] duration-1000 ease-linear"
                  strokeWidth="3"
                  strokeDasharray="125.6"
                  strokeDashoffset={strokeDashoffset}
                  strokeLinecap="round"
                  fill="none"
                />
              </svg>
              {session.contact?.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={session.contact.avatarUrl}
                  alt={contactName}
                  className="h-10 w-10 rounded-full object-cover"
                />
              ) : (
                <span className="text-lg font-bold">{initial}</span>
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between">
              <span className="text-success inline-flex items-center gap-1.5 text-xs font-semibold tracking-wider uppercase">
                <span className="bg-success motion-waiting h-2 w-2 rounded-full" />
                {t('incomingCall')}
              </span>
              <span className="text-muted-foreground font-mono text-xs">
                {formattedSeconds}
              </span>
            </div>

            <h4 className="text-foreground mt-1 truncate text-base font-semibold">
              {contactName}
            </h4>
            {contactPhone && contactPhone !== contactName && (
              <p className="text-muted-foreground truncate text-xs">
                {contactPhone}
              </p>
            )}

            {/* Context line — last message or thread topic */}
            {contextLine && (
              <div className="bg-muted/60 text-muted-foreground mt-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs">
                <MessageSquare className="text-muted-foreground h-3.5 w-3.5 flex-shrink-0" />
                <span className="truncate italic">
                  &quot;{contextLine}&quot;
                </span>
              </div>
            )}
          </div>
        </div>

        <label className="mt-3 flex min-h-6 items-center gap-2 text-xs pointer-coarse:min-h-11">
          <input
            type="checkbox"
            checked={skipTranscription}
            onChange={(event) => setSkipTranscription(event.target.checked)}
          />
          {t('skipTranscription')}
        </label>
        {/* Action Buttons */}
        <div className="border-border/50 mt-4 flex items-center justify-end gap-2 border-t pt-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={onReject}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive min-h-11 flex-1"
          >
            <PhoneOff className="mr-1.5 h-4 w-4" />
            {t('reject')}
          </Button>

          <Button
            size="sm"
            onClick={() => onAnswer(skipTranscription)}
            disabled={secondsLeft === 0}
            className="bg-success text-success-foreground hover:bg-success/90 shadow-success/30 min-h-11 flex-1 shadow-md"
          >
            <Phone className="mr-1.5 h-4 w-4" />
            {t('answer')}
          </Button>
        </div>
      </div>
    </div>
  );
}
