import { withCron } from '@/lib/observability/cron';
import { sendDueScheduledMessages } from '@/lib/scheduled-messages/sweep';

export const maxDuration = 60;

/** Every minute: sends the scheduled messages that are due. */
export const GET = withCron('scheduled-messages', () =>
  sendDueScheduledMessages()
);
