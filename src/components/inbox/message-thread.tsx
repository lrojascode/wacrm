'use client';

import {
  memo,
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { createClient } from '@/lib/supabase/client';
import { CallActions } from '@/components/calls/call-actions';
import { ContactAvatar } from './contact-avatar';
import { NoteText } from './note-text';
import {
  MobileChatSheets,
  type ChatOwner,
  type ChatSheet,
} from './mobile-chat-sheets';
import { MobileContactProfile } from './mobile-contact-profile';
import { useAiAutoReply } from '@/hooks/use-ai-auto-reply';
import { useAiStatus } from '@/hooks/use-ai-status';
import { useContactDeal } from '@/hooks/use-contact-deal';
import { DealStatusBar } from '@/components/deals/deal-status-bar';
import {
  useDealActions,
  type DealTarget,
} from '@/components/deals/use-deal-actions';
import { useMediaQuery } from '@/hooks/use-media-query';
import { SnoozeDialog } from './snooze-dialog';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { useAuth } from '@/hooks/use-auth';
import { usePresence } from '@/hooks/use-presence';
import { useBackToClose } from '@/lib/inbox/back-layers';
import {
  normalizeSearchQuery,
  type MessageSearchHit,
  type MessageJump,
} from '@/lib/inbox/message-search';
import { useThreadSearch } from '@/hooks/use-thread-search';
import {
  ScheduleMessageDialog,
  type ScheduleInitial,
} from './schedule-message-dialog';
import { ScheduledMessagesStrip } from './scheduled-messages-strip';
import { ThreadSearchBar } from './thread-search-bar';
import { useMessageSync } from '@/hooks/use-message-sync';
import { ThreadSkeleton } from './thread-skeleton';
import type { ReadingPosition } from '@/hooks/use-message-scroll';
import { usePresentedInboxMessages } from '@/hooks/use-presented-inbox-messages';
import { useMessageScroll } from '@/hooks/use-message-scroll';
import {
  PresenceDot,
  usePresenceLabel,
} from '@/components/presence/presence-dot';
import {
  findStored,
  isOutgoing,
  postMessage,
  type OutgoingMessage,
  type SendRequest,
} from '@/lib/inbox/outgoing';
import { sendTarget } from '@/lib/whatsapp/recipient';
import {
  lastCustomerMessageAt,
  sessionWindow,
} from '@/lib/inbox/session-window';
import type { ThreadPage } from '@/lib/inbox/store';
import { hasMinRole } from '@/lib/auth/roles';
import { cn } from '@/lib/utils';
import type { ConversationAd } from '@/lib/attribution/conversation-ads';
import type {
  Conversation,
  Message,
  MessageReaction,
  Contact,
  ContactNote,
  ConversationStatus,
  MessageTemplate,
  Profile,
  ScheduledMessage,
  InteractiveMessagePayload,
} from '@/types';
import {
  MessageSquare,
  ChevronDown,
  UserPlus,
  Check,
  Clock,
  ArrowLeft,
  RefreshCw,
  Search,
  PanelRightOpen,
  PanelRightClose,
  CircleCheck,
  MoreHorizontal,
  Bot,
  StickyNote,
  UserRound,
  Zap,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { CLOCK } from '@/lib/i18n/date-locale';
import { dayKey } from '@/lib/i18n/time-zone';
import { daysAgoStart } from '@/lib/dashboard/date-utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { MessageBubble } from './message-bubble';
import { MessageActions } from './message-actions';
import {
  MessageComposer,
  CHAT_MEDIA_BUCKET,
  type SendMediaPayload,
} from './message-composer';
import { deleteAccountMedia } from '@/lib/storage/upload-media';
import { initials } from '@/lib/initials';
import { TemplatePicker } from './template-picker';
import dynamic from 'next/dynamic';
import { AiThreadBanner } from './ai-thread-banner';
import { useInboxReadQueue } from './inbox-read-provider';
import { useInboxStore } from './inbox-data-provider';
import { ChatTagPicker } from './chat-tag-picker';
import { useConversationAds } from './use-conversation-ads';
import { useContactNotes } from './use-contact-notes';
import { MAX_MENTIONS_PER_NOTE } from '@/lib/notes/mentions';
import { useMessageReactions } from './use-message-reactions';
import { useQuotedMessages } from './use-quoted-messages';
import { buildReplyPreview } from './reply-quote';
import { toast } from 'sonner';

/** Start reading the earlier page before the reader reaches the top. */
const OLDER_AHEAD_PX = 800;

interface ReplyDraft {
  id: string;
  authorLabel: string;
  preview: string;
}

function renderTemplateBody(body: string, params: string[]): string {
  return body.replace(/\{\{(\d+)\}\}/g, (_, raw) => {
    const idx = Number(raw) - 1;
    return params[idx] ?? `{{${raw}}}`;
  });
}

const NO_SCHEDULED: ScheduledMessage[] = [];

const QuoteBuilderDialog = dynamic(
  () =>
    import('@/components/quotes/quote-builder-dialog').then(
      (m) => m.QuoteBuilderDialog
    ),
  { ssr: false }
);

interface MessageThreadProps {
  jumpRequest?: MessageJump | null;
  onJumpHandled?: (jump: MessageJump) => void;
  scheduled?: ScheduledMessage[];
  onScheduledChanged?: () => void;
  initialLookupError?: boolean;
  requestedConversationId?: string | null;
  draft?: string;
  onDraftChange?: (text: string) => void;
  readingPositions?: RefObject<Map<string, ReadingPosition>>;
  conversation: Conversation | null;
  contact: Contact | null;
  messages: Message[];
  messagesLoaded: boolean;
  /** Earlier messages exist; `onOlderMessages` receives them when read. */
  hasOlder?: boolean;
  olderUnread?: string[];
  lastCustomerAt?: string | null;
  onMessagesLoaded: (
    conversationId: string,
    messages: Message[],
    baseline: Message[],
    page?: ThreadPage
  ) => void;
  onOlderMessages?: (
    conversationId: string,
    messages: Message[],
    hasOlder: boolean
  ) => void;
  onNewMessage: (message: Message) => void;
  onUpdateMessage: (
    id: string,
    updates: Partial<OutgoingMessage>,
    conversationId?: string
  ) => void;
  onRemoveMessage?: (conversationId: string, id: string) => void;
  onStatusChange: (
    conversationId: string,
    status: ConversationStatus,
    snoozedUntil?: string | null
  ) => void;
  onAssignChange: (
    conversationId: string,
    assignedAgentId: string | null,
    /** Set when the change also paused or resumed the AI on this thread. */
    aiDisabled?: boolean
  ) => void;
  /**
   * On mobile, the thread is shown full-screen with the conversation list
   * hidden. This callback lets the page deselect the active conversation
   * and reveal the list again. Rendered as a back-arrow in the header on
   * mobile only.
   */
  onBack?: () => void;
  /** Only for who may delete conversations. */
  onDelete?: () => void;
  /**
   * Increment to force the messages + reactions fetch effects to refire.
   * Parent bumps this on realtime reconnect / tab visibility → visible
   * so the open thread catches up on any events sent while the WS was
   * disconnected or the tab was throttled. Optional so existing callers
   * keep working.
   */
  resyncToken?: number;
  /**
   * Fired by the manual-refresh button in the thread header. The parent
   * typically bumps the same `resyncToken` it controls — this gives the
   * user a way to force a refetch when they suspect realtime missed an
   * event (or they're impatient). Optional so existing callers keep
   * working; the button is only rendered when this is provided.
   */
  onRefresh?: () => void;
  /**
   * Desktop-only contact-panel toggle. The page owns the open/closed
   * state (it's the one that renders the sidebar), so the thread just
   * reflects it and asks the page to flip it. Both optional so existing
   * callers keep working; the toggle button only renders when
   * `onToggleContactPanel` is wired up.
   */
  contactPanelOpen?: boolean;
  onToggleContactPanel?: () => void;
}

function formatDateSeparator(
  dateStr: string,
  t: ReturnType<typeof useTranslations>,
  format: ReturnType<typeof useFormatter>
): string {
  const date = new Date(dateStr);
  const day = dayKey(date);
  if (day === dayKey(new Date())) return t('today');
  if (day === dayKey(daysAgoStart(1))) return t('yesterday');
  return format.dateTime(date, { dateStyle: 'long' });
}

type TimelineItem =
  { at: string; message: Message } | { at: string; note: ContactNote };

/**
 * Messages by day with the contact's internal notes slotted in by time.
 * Message order is never changed: realtime and optimistic rows arrive
 * already ordered.
 */
function groupTimelineByDate(messages: Message[], notes: ContactNote[]) {
  const groups: {
    day: string;
    date: string;
    items: TimelineItem[];
    notesOnly: boolean;
  }[] = [];
  const push = (item: TimelineItem) => {
    const day = dayKey(new Date(item.at));
    let group = groups.at(-1);
    if (group?.day !== day) {
      group = { day, date: item.at, items: [], notesOnly: true };
      groups.push(group);
    }
    group.items.push(item);
    if ('message' in item) group.notesOnly = false;
  };
  let next = 0;
  for (const message of messages) {
    while (
      next < notes.length &&
      new Date(notes[next].created_at) < new Date(message.created_at)
    ) {
      push({ at: notes[next].created_at, note: notes[next] });
      next += 1;
    }
    push({ at: message.created_at, message });
  }
  for (const note of notes.slice(next)) push({ at: note.created_at, note });
  return groups;
}

const STATUS_OPTIONS: {
  label: string;
  value: ConversationStatus;
  color: string;
}[] = [
  { label: 'Open', value: 'open', color: 'text-primary' },
  { label: 'Pending', value: 'pending', color: 'text-warning' },
  { label: 'Closed', value: 'closed', color: 'text-muted-foreground' },
];

/**
 * WhatsApp-style doodle background applied to the chat area (both the
 * active thread and the empty state). The SVG tile lives at
 * `/public/inbox-doodle.svg`; the slate-950 colour sits underneath so
 * the doodles read as a subtle pattern rather than a stark grid.
 *
 * Defined once at module scope so the two render paths can't drift —
 * if we ever switch the asset, both spots update together.
 */
const DOODLE_BG_CLASSES =
  "bg-background bg-[url('/inbox-doodle.svg')] bg-repeat";

export function MessageThread({
  jumpRequest,
  onJumpHandled,
  conversation: resolvedConversation,
  requestedConversationId,
  initialLookupError = false,
  draft,
  onDraftChange,
  scheduled = NO_SCHEDULED,
  onScheduledChanged,
  readingPositions,
  contact,
  messages,
  messagesLoaded: threadLoaded,
  hasOlder = false,
  olderUnread,
  lastCustomerAt = null,
  onMessagesLoaded,
  onOlderMessages,
  onNewMessage,
  onUpdateMessage,
  onRemoveMessage,
  onStatusChange,
  onAssignChange,
  onBack,
  onDelete,
  resyncToken = 0,
  onRefresh,
  contactPanelOpen,
  onToggleContactPanel,
}: MessageThreadProps) {
  const t = useTranslations('Inbox.messageThread');
  const format = useFormatter();
  const tTimer = useTranslations('Inbox.sessionTimer');
  const tQuote = useTranslations('Inbox.replyQuote');

  const { user, accountId, profile, account, accountRole } = useAuth();
  const { can } = useWorkspacePermissions();
  const canWrite = can('conversations.write');
  const canViewContact = can('contacts.read');
  const mobile = useTranslations('Mobile');
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [sheet, setSheet] = useState<ChatSheet>(null);
  const isMobile = useMediaQuery('(max-width: 63.99rem)');
  const aiAvailable = useAiAutoReply(accountId);
  const presenceLabel = usePresenceLabel();
  const canReadPipeline = can('pipeline.read');
  const contactDeal = useContactDeal(contact?.id, canReadPipeline);
  const canMoveDeal = can('pipeline.write');
  const dealActions = useDealActions({ onChanged: contactDeal.reload });
  const { getPresence, getRow, now } = usePresence();
  const hasSelection = !!(resolvedConversation || requestedConversationId);
  const conversation = useMemo(
    () =>
      resolvedConversation ??
      ({
        id: requestedConversationId ?? '',
        status: 'open',
        unread_count: 0,
      } as Conversation),
    [resolvedConversation, requestedConversationId]
  );
  const conversationId = hasSelection ? conversation.id : undefined;
  const messagesLoaded = threadLoaded && !!resolvedConversation;
  const updateCurrentMessage = useCallback(
    (id: string, updates: Partial<OutgoingMessage>) => {
      onUpdateMessage(id, updates, conversationId);
    },
    [onUpdateMessage, conversationId]
  );
  const {
    syncing,
    error: loadError,
    retry,
    loadOlder,
    loadOlderUntil,
    loadingOlder,
    olderError,
  } = useMessageSync(
    conversationId,
    messages,
    onMessagesLoaded,
    resyncToken,
    onOlderMessages,
    threadLoaded
  );
  const { scrollRef, onScroll, followOwnSend, scrollToMessage } =
    useMessageScroll(
      conversationId,
      messages,
      messagesLoaded,
      readingPositions
    );
  usePresentedInboxMessages(
    conversationId,
    messages,
    messagesLoaded,
    scrollRef
  );
  // The screen shows the newest messages. Once those are read, so are the
  // unread ones before them, as when the whole thread was on screen.
  const readQueue = useInboxReadQueue();
  const inbox = useInboxStore();
  useEffect(() => {
    if (!readQueue || !conversationId || !olderUnread?.length) return;
    // Those before may be on screen already, if someone went straight up.
    const before = new Set(olderUnread);
    if (
      !messages.some(
        (message) => message.inbox_unread === true && !before.has(message.id)
      )
    )
      readQueue.add(conversationId, olderUnread);
  }, [readQueue, conversationId, olderUnread, messages]);
  const handleThreadScroll = () => {
    onScroll();
    const element = scrollRef.current;
    if (
      hasOlder &&
      !olderError &&
      element &&
      element.scrollTop < OLDER_AHEAD_PX
    )
      void loadOlder();
  };
  const handleOwnMessage = useCallback(
    (message: Message) => {
      followOwnSend();
      onNewMessage(message);
    },
    [followOwnSend, onNewMessage]
  );
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [quoteBuilder, setQuoteBuilder] = useState<{
    quoteId: string | null;
    fromMessageId: string | null;
  } | null>(null);
  // Messages that gave the open quote its proposed lines: ringed in the thread.
  const [quoteSourceIds, setQuoteSourceIds] = useState<string[]>([]);
  const openQuoteFromMessage = useCallback(
    (message: Message) =>
      setQuoteBuilder({ quoteId: null, fromMessageId: message.id }),
    []
  );
  // Mobile: pixels the half-height quote sheet covers at the bottom.
  const [sheetCover, setSheetCover] = useState(0);
  const hadCover = useRef(false);
  useEffect(() => {
    // Opening the half sheet: keep the newest message just above it.
    if (sheetCover > 0 && !hadCover.current) {
      const thread = scrollRef.current;
      if (thread) thread.scrollTop = thread.scrollHeight;
    }
    hadCover.current = sheetCover > 0;
  }, [sheetCover, scrollRef]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const { reactions, react } = useMessageReactions(
    conversationId,
    user?.id,
    resyncToken
  );
  const ads = useConversationAds(
    conversationId,
    messages,
    hasOlder,
    resyncToken
  );
  const handleRefreshClick = useCallback(() => {
    if (syncing) return;
    if (onRefresh) onRefresh();
    else retry();
  }, [syncing, onRefresh, retry]);
  const [replyTo, setReplyTo] = useState<ReplyDraft | null>(null);
  // The message the arrow keys are on; the last one until then.
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const tSearch = useTranslations('Inbox.search');
  const searchInput = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [scheduling, setScheduling] = useState<{
    initial: ScheduleInitial;
    clear?: () => void;
  } | null>(null);
  const [outsideSearchPage, setOutsideSearchPage] = useState<string | null>(
    null
  );
  const [handledJump, setHandledJump] = useState<MessageJump | null>(null);
  const [wanted, setWanted] = useState<MessageJump | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentMatch, setCurrentMatch] = useState(0);
  const [jumping, setJumping] = useState(false);
  const [scrollTarget, setScrollTarget] = useState<string | null>(null);
  const searchOperation = useRef(0);
  const [localConversationId, setLocalConversationId] =
    useState(conversationId);
  if (localConversationId !== conversationId) {
    setLocalConversationId(conversationId);
    setReplyTo(null);
    setTemplateModalOpen(false);
    setFocusedId(null);
    setScheduling(null);
    setWanted(null);
    setOutsideSearchPage(null);
    setSearchOpen(false);
    setSearchQuery('');
    setCurrentMatch(0);
    setJumping(false);
    setScrollTarget(null);
  }

  if (
    jumpRequest &&
    jumpRequest !== handledJump &&
    messagesLoaded &&
    jumpRequest.conversationId === conversationId
  ) {
    setHandledJump(jumpRequest);
    setWanted(jumpRequest);
    setSearchOpen(true);
    setSearchQuery(jumpRequest.query);
    setCurrentMatch(0);
  }
  useEffect(() => {
    if (handledJump) onJumpHandled?.(handledJump);
  }, [handledJump, onJumpHandled]);

  useEffect(
    () => () => {
      searchOperation.current += 1;
    },
    [conversationId]
  );

  const openSearch = () => {
    setSearchOpen(true);
    requestAnimationFrame(() => {
      searchInput.current?.focus();
      searchInput.current?.select();
    });
  };

  const updateSearch = (value: string) => {
    setSearchQuery(value);
    setWanted(null);
    setOutsideSearchPage(null);
    if (normalizeSearchQuery(value) === normalizeSearchQuery(searchQuery))
      return;
    searchOperation.current += 1;
    setCurrentMatch(0);
    setJumping(false);
    setScrollTarget(null);
  };

  const closeSearch = () => {
    updateSearch('');
    setSearchOpen(false);
    if (searchButton.current?.getClientRects().length)
      searchButton.current.focus();
    else scrollRef.current?.focus();
  };
  useBackToClose(searchOpen, closeSearch);

  const goToMatch = async (
    hit: Pick<MessageSearchHit, 'id' | 'created_at'>,
    index: number
  ) => {
    const operation = ++searchOperation.current;
    if (outsideSearchPage && outsideSearchPage !== hit.id)
      setOutsideSearchPage(null);
    setCurrentMatch(index);
    setScrollTarget(null);
    if (scrollToMessage(hit.id)) {
      setJumping(false);
      return;
    }
    setJumping(true);
    const result = await loadOlderUntil(hit);
    if (operation !== searchOperation.current) return;
    setJumping(false);
    if (result === 'found') setScrollTarget(hit.id);
    else if (result === 'missing') toast.error(tSearch('messageGone'));
    else if (result === 'too_far') {
      toast.error(
        tSearch('tooFar', {
          date: format.dateTime(new Date(hit.created_at), {
            dateStyle: 'medium',
          }),
        })
      );
    } else if (result === 'error') toast.error(tSearch('error'));
  };

  const threadSearch = useThreadSearch(
    conversationId,
    searchQuery,
    searchOpen,
    (hits) => {
      if (!wanted && hits[0]) void goToMatch(hits[0], 0);
    }
  );
  useEffect(() => {
    if (
      !wanted ||
      threadSearch.status !== 'ready' ||
      wanted.conversationId !== conversationId
    )
      return;
    const timer = setTimeout(() => {
      const index = threadSearch.hits.findIndex(
        (hit) => hit.id === wanted.messageId
      );
      setWanted(null);
      void goToMatch(
        { id: wanted.messageId, created_at: wanted.createdAt },
        Math.max(0, index)
      );
      setOutsideSearchPage(index < 0 ? wanted.messageId : null);
    }, 0);
    return () => clearTimeout(timer);
  });
  const hitIds = useMemo(
    () => new Set(threadSearch.hits.map((hit) => hit.id)),
    [threadSearch.hits]
  );
  const activeHit = searchOpen
    ? (outsideSearchPage ?? threadSearch.hits[currentMatch]?.id)
    : undefined;
  const highlightQuery = normalizeSearchQuery(searchQuery);
  useLayoutEffect(() => {
    if (scrollTarget && scrollToMessage(scrollTarget)) {
      // Isolate the update from the layout effect and consume this exact jump.
      queueMicrotask(() =>
        setScrollTarget((current) =>
          current === scrollTarget ? null : current
        )
      );
    }
  }, [scrollTarget, messages, scrollToMessage]);

  // Profiles are bounded by RLS to rows the current user is allowed to
  // see — today that's just the current user, but the dropdown keeps the
  // shape ready for shared-team workspaces without a refactor.
  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    supabase
      .from('profiles')
      .select('*')
      .order('full_name')
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error('Failed to fetch profiles:', error);
          return;
        }
        setProfiles((data as Profile[]) ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Internal notes shown inline on mobile, where the composer writes them.
  const notesFor = isMobile && canViewContact ? contact?.id : undefined;
  // The profile can add notes too, so closing it refreshes the thread.
  const { notes, addNote } = useContactNotes(
    notesFor,
    `${resyncToken}:${profileOpen}`
  );

  const mentions = useTranslations('Inbox.mentions');
  const handleSaveNote = useCallback(
    async (text: string) => {
      const result = await addNote(text);
      if (!result.ok) {
        toast.error(
          result.reason === 'too_many_mentions'
            ? mentions('tooMany', { count: MAX_MENTIONS_PER_NOTE })
            : mobile('noteError')
        );
        return false;
      }
      if (result.mentionsFailed) toast.warning(mentions('notifyFailed'));
      else if (result.skipped.length)
        toast.warning(mentions('skipped', { count: result.skipped.length }));
      requestAnimationFrame(() => {
        const thread = scrollRef.current;
        if (thread) thread.scrollTop = thread.scrollHeight;
      });
      return true;
    },
    [addNote, mentions, mobile, scrollRef]
  );

  // 24-hour window. `now` moves on its own, so it also closes on screen.
  const windowAnchor = lastCustomerMessageAt(messages, lastCustomerAt);
  const session = sessionWindow(messages, lastCustomerAt, now);
  const sessionExpired =
    session.state === 'never' || session.state === 'expired';
  const sessionLabel =
    session.state === 'open'
      ? session.hours >= 1
        ? tTimer('xhRemaining', { hours: session.hours })
        : tTimer('xmRemaining', { minutes: session.minutes })
      : session.state === 'never'
        ? tTimer('noCustomerMessages')
        : session.state === 'expired'
          ? tTimer('expired')
          : '';
  const sessionTimer = sessionLabel && (
    <span
      data-testid="session-timer"
      title={tTimer('title')}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap',
        sessionExpired
          ? 'text-destructive'
          : session.state === 'open' && session.soon
            ? 'text-warning font-semibold'
            : 'text-muted-foreground'
      )}
    >
      <Clock aria-hidden className="size-3" />
      <span className="sr-only">{tTimer('title')}: </span>
      {sessionLabel}
    </span>
  );

  const deliver = useCallback(
    async (message: OutgoingMessage) => {
      if (!message.request) return;
      const result = await postMessage(message.request);
      if (result.ok) {
        // The realtime INSERT may have brought the stored row already; then
        // this only removes the temporary one.
        // The date is the database's: this clock may be ahead or behind, and
        // both the order and the search in `findStored` go by it.
        updateCurrentMessage(message.id, {
          status: 'sent',
          id: result.id ?? message.id,
          ...(result.createdAt && { created_at: result.createdAt }),
        });
        return;
      }
      console.error('Failed to send message:', result.failure, result.detail);
      updateCurrentMessage(message.id, {
        status: 'failed',
        failure: result.failure,
        failureDetail: result.detail,
        failureCode: result.code,
      });
      if (result.failure === 'unconfirmed') toast.warning(t('sendUnconfirmed'));
      else
        toast.error(
          t(result.failure === 'offline' ? 'sendOffline' : 'sendFailed')
        );
    },
    [updateCurrentMessage, t]
  );

  /** Show the message at once, then send it. */
  const send = useCallback(
    (
      content: Pick<Message, 'content_type'> & Partial<Message>,
      request: Omit<SendRequest, 'conversation_id'>,
      mediaPath?: string
    ) => {
      if (!conversationId || !messagesLoaded) return;
      const message: OutgoingMessage = {
        id: `temp-${crypto.randomUUID()}`,
        conversation_id: conversationId,
        sender_type: 'agent',
        sender_id: user?.id,
        status: 'sending',
        created_at: new Date().toISOString(),
        ...content,
        // Kept with the request: a retry carries the same key and cannot
        // send the message twice.
        request: {
          ...request,
          conversation_id: conversationId,
          idempotency_key: crypto.randomUUID(),
        },
        mediaPath,
        after: messages.findLast((row) => !isOutgoing(row))?.created_at ?? null,
        attemptedAt: Date.now(),
      };
      handleOwnMessage(message);
      setReplyTo(null);
      void deliver(message);
    },
    [
      conversationId,
      messagesLoaded,
      user?.id,
      messages,
      handleOwnMessage,
      deliver,
    ]
  );

  /**
   * After a cut the message may have gone out: look before it can go again.
   * False when it was stored, or when that cannot be known yet.
   */
  const canGoAgain = useCallback(
    async (message: OutgoingMessage): Promise<boolean> => {
      if (message.failure !== 'no_answer') return true;
      updateCurrentMessage(message.id, { status: 'sending' });
      try {
        const stored = await findStored(createClient(), message);
        if (!stored) return true;
        updateCurrentMessage(message.id, stored);
        toast.success(t('sendWasStored'));
      } catch {
        updateCurrentMessage(message.id, { status: 'failed' });
        toast.error(t('sendOffline'));
      }
      return false;
    },
    [updateCurrentMessage, t]
  );

  const retrySend = useCallback(
    async (message: OutgoingMessage) => {
      updateCurrentMessage(message.id, { status: 'sending' });
      if (!(await canGoAgain(message))) return;
      updateCurrentMessage(message.id, {
        attemptedAt: Date.now(),
        failure: undefined,
        failureDetail: undefined,
        failureCode: undefined,
      });
      await deliver(message);
    },
    [updateCurrentMessage, canGoAgain, deliver]
  );

  const discardSend = useCallback(
    (message: OutgoingMessage) => {
      onRemoveMessage?.(message.conversation_id, message.id);
      // Only when nobody can have received it: otherwise the file is in use.
      if (
        message.mediaPath &&
        (message.failure === 'rejected' || message.failure === 'offline')
      )
        void deleteAccountMedia(CHAT_MEDIA_BUCKET, message.mediaPath).catch(
          () => {}
        );
    },
    [onRemoveMessage]
  );

  const handleSend = useCallback(
    (text: string, replyToId?: string) =>
      send(
        {
          content_type: 'text',
          content_text: text,
          reply_to_message_id: replyToId,
        },
        {
          message_type: 'text',
          content_text: text,
          reply_to_message_id: replyToId,
        }
      ),
    [send]
  );

  const handleSendMedia = useCallback(
    (payload: SendMediaPayload) => {
      // Documents show their filename in our own bubble (and to the
      // recipient as the Meta caption when no caption was typed); other
      // kinds use the caption as-is. Audio carries no caption.
      const contentText =
        payload.kind === 'document'
          ? payload.caption || payload.filename || tQuote('document')
          : payload.caption;
      send(
        {
          content_type: payload.kind,
          content_text: contentText,
          media_url: payload.mediaUrl,
          reply_to_message_id: payload.replyToId,
        },
        {
          message_type: payload.kind,
          media_url: payload.mediaUrl,
          content_text: contentText,
          filename: payload.filename,
          reply_to_message_id: payload.replyToId,
        },
        payload.path
      );
    },
    [send, tQuote]
  );

  const handleSendInteractive = useCallback(
    (payload: InteractiveMessagePayload, replyToId?: string) =>
      send(
        {
          content_type: 'interactive',
          content_text: payload.body,
          interactive_payload: payload,
          reply_to_message_id: replyToId,
        },
        {
          message_type: 'interactive',
          interactive_payload: payload,
          reply_to_message_id: replyToId,
        }
      ),
    [send]
  );

  const handleStatusChange = useCallback(
    async (status: ConversationStatus) => {
      if (!canWrite || !hasSelection || !messagesLoaded || !accountId) return;
      try {
        const { data, error } = await createClient()
          .from('conversations')
          .update({ status, snoozed_until: null })
          .eq('id', conversation.id)
          .eq('account_id', accountId)
          .select('id')
          .maybeSingle();
        if (error || !data) throw new Error('not_updated');
        onStatusChange(conversation.id, status);
      } catch {
        toast.error(mobile('statusError'));
      }
    },
    [
      canWrite,
      hasSelection,
      messagesLoaded,
      accountId,
      conversation,
      onStatusChange,
      mobile,
    ]
  );

  const handleOpenTemplates = useCallback(() => {
    if (messagesLoaded) setTemplateModalOpen(true);
  }, [messagesLoaded]);

  const handleSendTemplate = useCallback(
    (
      template: MessageTemplate,
      values: {
        body: string[];
        headerText?: string;
        buttonParams?: Record<number, string>;
      }
    ) => {
      const renderedBody = renderTemplateBody(template.body_text, values.body);
      send(
        {
          content_type: 'template',
          content_text: renderedBody,
          template_name: template.name,
        },
        {
          message_type: 'template',
          template_name: template.name,
          template_language: template.language,
          // Structured params drive the new send-builder path
          // (header media + URL button substitution). Body values
          // are mirrored under both shapes so the route can fall
          // back if the template row isn't found locally.
          template_message_params: {
            body: values.body,
            headerText: values.headerText,
            buttonParams: values.buttonParams,
          },
          template_params: values.body,
          content_text: renderedBody,
        }
      );
    },
    [send]
  );

  const quoted = useQuotedMessages(conversationId, messages, hasOlder);

  const contactName =
    contact?.name || contact?.phone || (contact ? t('noPhone') : '');

  /** Whose message it is, for quotes and for whoever listens to the chat. */
  const authorOf = useCallback(
    (message: Message): string => {
      if (message.sender_type === 'customer')
        return contactName || t('customer');
      if (message.ai_generated) return mobile('aiAssistant');
      if (message.sender_type === 'bot') return t('automation');
      if (!message.sender_id || message.sender_id === user?.id)
        return mobile('me');
      return (
        profiles.find((profile) => profile.user_id === message.sender_id)
          ?.full_name || t('teammate')
      );
    },
    [contactName, profiles, user?.id, mobile, t]
  );

  const handleStartReply = useCallback(
    (msg: Message) => {
      setReplyTo({
        id: msg.id,
        authorLabel: authorOf(msg),
        preview: buildReplyPreview(msg, tQuote),
      });
    },
    [authorOf, tQuote]
  );

  const focusComposer = useCallback(() => {
    // Closed to free text, templates are what is left.
    const target =
      document.querySelector<HTMLElement>(
        '[data-composer-input]:not(:disabled)'
      ) ??
      document.querySelector<HTMLElement>(
        '[data-composer] button:not(:disabled)'
      );
    target?.focus();
  }, []);

  // Read when it is used, so that typing does not make new handlers.
  const latest = useRef({ draft, quoted, conversationId });
  useEffect(() => {
    latest.current = { draft, quoted, conversationId };
  });
  /** The text goes back to the field, above what was being written. */
  const editSend = useCallback(
    async (message: OutgoingMessage) => {
      if (!(await canGoAgain(message))) return;
      if (latest.current.conversationId !== message.conversation_id) {
        // Another chat was opened meanwhile: its field is not the place.
        updateCurrentMessage(message.id, { status: 'failed' });
        return;
      }
      const written = latest.current.draft;
      const text = message.content_text ?? '';
      onDraftChange?.(written ? `${text}\n${written}` : text);
      const parent =
        message.reply_to_message_id &&
        latest.current.quoted.get(message.reply_to_message_id);
      if (parent) handleStartReply(parent);
      discardSend(message);
      requestAnimationFrame(focusComposer);
    },
    [
      canGoAgain,
      updateCurrentMessage,
      onDraftChange,
      handleStartReply,
      discardSend,
      focusComposer,
    ]
  );

  // Say what comes in while the chat is open, once. The thread itself is not
  // a live region: it would read the history again when it loads.
  const log = useRef<HTMLDivElement>(null);
  const heard = useRef<{ id?: string; at: number }>({ at: 0 });
  useEffect(() => {
    if (!conversationId || !messagesLoaded) return;
    const before = heard.current;
    const same = before.id === conversationId;
    const stored = messages.filter((message) => !isOutgoing(message));
    const newest = stored.length
      ? Date.parse(stored[stored.length - 1].created_at)
      : 0;
    heard.current = {
      id: conversationId,
      at: same ? Math.max(before.at, newest) : newest,
    };
    if (!same) {
      log.current?.replaceChildren();
      return;
    }
    const fresh = stored.filter(
      (message) =>
        Date.parse(message.created_at) > before.at &&
        !(message.sender_type === 'agent' && message.sender_id === user?.id)
    );
    for (const message of fresh.slice(-3)) {
      const line = document.createElement('p');
      line.textContent = `${authorOf(message)}: ${buildReplyPreview(message, tQuote)}`;
      log.current?.append(line);
    }
    while (log.current && log.current.childElementCount > 5)
      log.current.firstElementChild?.remove();
  }, [conversationId, messagesLoaded, messages, authorOf, tQuote, user?.id]);

  const handleAssignChange = useCallback(
    async (agentId: string | null): Promise<boolean> => {
      if (!canWrite || !hasSelection || !messagesLoaded || !accountId)
        return false;
      const response = await fetch(
        `/api/conversations/${conversation.id}/assignment`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assignedAgentId: agentId }),
        }
      ).catch(() => null);
      if (!response?.ok) {
        toast.error(mobile('assignmentError'));
        return false;
      }

      onAssignChange(conversation.id, agentId);
      return true;
    },
    [
      canWrite,
      hasSelection,
      messagesLoaded,
      accountId,
      conversation,
      onAssignChange,
      mobile,
    ]
  );

  /** Pause or resume the AI here through the same endpoint as its banner. */
  const setAiPaused = useCallback(
    async (paused: boolean): Promise<boolean> => {
      const response = await fetch(`/api/ai/autoreply/${conversation.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused }),
      }).catch(() => null);
      if (!response?.ok) toast.error(mobile('assignmentError'));
      return response?.ok ?? false;
    },
    [conversation.id, mobile]
  );

  const aiDisabled = conversation.ai_autoreply_disabled ?? false;
  // What the server says about the AI here. An active automation keeps it
  // quiet in every chat without pausing any.
  const aiStatus = useAiStatus(
    aiAvailable && messagesLoaded ? conversationId : null,
    `${aiDisabled}:${conversation.assigned_agent_id ?? ''}`
  );
  const aiSilenced =
    !aiStatus || aiStatus.state === 'off' || Boolean(aiStatus.automation);
  const handleOwnerChange = useCallback(
    async (next: ChatOwner) => {
      if (!canWrite || !messagesLoaded) return;
      let saved: boolean;
      if (next.kind === 'ai') {
        // Resuming also releases any assignee: the AI stands down while a
        // person owns the conversation.
        saved = await setAiPaused(false);
        if (saved) onAssignChange(conversation.id, null, false);
      } else if (next.kind === 'agent') {
        saved = await handleAssignChange(next.userId);
      } else {
        // "Unassigned" must mean that nobody answers. Without the pause an
        // unassigned conversation goes straight back to the AI.
        saved = !aiAvailable || aiDisabled || (await setAiPaused(true));
        if (saved) {
          if (aiAvailable && !aiDisabled)
            onAssignChange(
              conversation.id,
              conversation.assigned_agent_id ?? null,
              true
            );
          saved = await handleAssignChange(null);
        }
      }
      if (saved) toast.success(mobile('assignmentUpdated'));
    },
    [
      canWrite,
      messagesLoaded,
      setAiPaused,
      onAssignChange,
      conversation,
      handleAssignChange,
      aiAvailable,
      aiDisabled,
      mobile,
    ]
  );

  const emptyState = (
    <div className="flex h-full flex-col items-center justify-center">
      <MessageSquare className="text-muted-foreground h-8 w-8" />
      <h2 className="text-muted-foreground mt-4 text-sm font-medium">
        {t('selectConversation')}
      </h2>
      <p className="text-muted-foreground mt-1 text-xs">
        {t('selectConversationHint')}
      </p>
    </div>
  );

  const displayName = contactName || t('loadingConversation');
  const dealTarget: DealTarget | null = contact
    ? {
        contactId: contact.id,
        contactName: displayName,
        conversationId: conversationId ?? null,
        openDeal: contactDeal.deal,
      }
    : null;
  // On phones the chat is the whole screen, and this its title.
  const Title = isMobile ? 'h1' : 'h2';
  const noPhone = Boolean(contact) && !contact?.phone;
  const unreachable = Boolean(contact) && !sendTarget(contact);
  const currentStatus = STATUS_OPTIONS.find(
    (s) => s.value === conversation.status
  );
  const assignedAgentId = conversation.assigned_agent_id ?? null;
  // Viewers cannot reply, so a chat is never handed to one.
  const assignable = profiles.filter(
    (p) => p.account_role && hasMinRole(p.account_role, 'agent')
  );
  const currentAssignee = profiles.find((p) => p.user_id === assignedAgentId);
  const assignLabel = assignedAgentId
    ? (currentAssignee?.full_name ?? t('assigned'))
    : t('assign');
  const owner: ChatOwner = assignedAgentId
    ? { kind: 'agent', userId: assignedAgentId }
    : aiAvailable && !aiDisabled
      ? { kind: aiSilenced ? 'ai-silenced' : 'ai' }
      : { kind: 'none' };
  const ownerLabel =
    owner.kind === 'agent'
      ? owner.userId === user?.id
        ? mobile('me')
        : (currentAssignee?.full_name ?? t('assigned'))
      : mobile(owner.kind === 'ai' ? 'aiAssistant' : 'unassigned');
  const OwnerIcon = owner.kind === 'ai' ? Bot : UserRound;

  const canReply = canWrite;
  const agentNames = useMemo(
    () => new Map(profiles.map((p) => [p.user_id, p.full_name])),
    [profiles]
  );
  // Typing renders this component: the thread must not follow.
  const timeline = useMemo(() => {
    const first = messages.find((message) => !isOutgoing(message));
    const visibleNotes =
      hasOlder && first
        ? notes.filter(
            (note) => new Date(note.created_at) >= new Date(first.created_at)
          )
        : notes;
    const lastId = messages.at(-1)?.id;
    const tabStop = messages.some((message) => message.id === focusedId)
      ? focusedId
      : lastId;
    return groupTimelineByDate(messages, visibleNotes).map((group) => (
      <div key={group.day} className={cn(group.notesOnly && 'lg:hidden')}>
        {/* Date separator */}
        <div className="mb-4 flex items-center justify-center">
          <span className="bg-muted text-muted-foreground rounded-full px-3 py-1 text-[11px] font-medium">
            {formatDateSeparator(group.date, t, format)}
          </span>
        </div>
        {/* Messages */}
        <div className="space-y-2">
          {group.items.map((item) => {
            if ('note' in item)
              return (
                <InlineNote
                  key={`note:${item.note.id}`}
                  note={item.note}
                  names={agentNames}
                  meId={user?.id}
                />
              );
            const { message } = item;
            const parent = message.reply_to_message_id
              ? quoted.get(message.reply_to_message_id)
              : undefined;
            const author = authorOf(message);
            return (
              <MessageRow
                key={message.id}
                message={message}
                searchQuery={
                  hitIds.has(message.id) || message.id === activeHit
                    ? highlightQuery
                    : undefined
                }
                searchCurrent={message.id === activeHit}
                author={author}
                contact={contact}
                parent={parent}
                parentAuthor={parent && authorOf(parent)}
                ad={ads.get(message.id)}
                reactions={reactions.get(message.id)}
                userId={user?.id}
                tabStop={message.id === tabStop}
                onQuote={contact && canWrite ? openQuoteFromMessage : undefined}
                highlighted={quoteSourceIds.includes(message.id)}
                onReply={handleStartReply}
                onReact={react}
                onRetry={canReply ? retrySend : undefined}
                onEdit={canReply ? editSend : undefined}
                onDiscard={discardSend}
              />
            );
          })}
        </div>
      </div>
    ));
  }, [
    messages,
    notes,
    hasOlder,
    focusedId,
    hitIds,
    activeHit,
    highlightQuery,
    t,
    format,
    quoted,
    authorOf,
    agentNames,
    contact,
    ads,
    reactions,
    user?.id,
    handleStartReply,
    react,
    canReply,
    retrySend,
    editSend,
    discardSend,
    canWrite,
    openQuoteFromMessage,
    quoteSourceIds,
  ]);

  /** One Tab stop for the thread: up and down between messages, sideways
   *  through the links and actions of one. */
  const handleThreadKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      !(event.target instanceof HTMLElement) ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return;
    const current = event.target.closest<HTMLElement>('[data-message-id]');
    if (
      !current ||
      (event.target !== current &&
        !event.target.closest('[data-message-toolbar], [data-message-link]'))
    )
      return;
    const rows = [
      ...event.currentTarget.querySelectorAll<HTMLElement>('[data-message-id]'),
    ];
    const stops = [
      current,
      ...current.querySelectorAll<HTMLElement>(
        '[data-message-link], [data-message-toolbar] button'
      ),
    ];
    const row = rows.indexOf(current);
    const stop = stops.indexOf(event.target);
    const next = {
      ArrowUp: rows[row - 1],
      ArrowDown: rows[row + 1],
      Home: rows[0],
      End: rows.at(-1),
      ArrowRight: stops[stop + 1],
      ArrowLeft: stops[stop - 1],
      Escape: stop > 0 ? current : undefined,
    }[event.key];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  return (
    // `min-w-0` is load-bearing: the page already puts min-w-0 on the
    // thread's flex *wrapper* (issue #165), but this root keeps the
    // default `min-width: auto`, so a single wide message (long unbroken
    // URL/word) expands the whole thread past its flex share and the chat
    // paints on top of the contact sidebar at lg+ — outgoing bubbles get
    // clipped and the hover toolbar overlaps the Tags panel. Letting the
    // root shrink lets the bubbles' break-words / max-w caps apply.
    // Issue #257.
    <div
      className={cn(
        'max-lg:bg-background flex min-h-0 min-w-0 flex-1 flex-col max-lg:bg-none!',
        DOODLE_BG_CLASSES
      )}
      onKeyDown={(event) => {
        if (
          messagesLoaded &&
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          event.key.toLowerCase() === 'f'
        ) {
          event.preventDefault();
          openSearch();
        }
      }}
    >
      {/* Header — solid card surface sits on top of the doodle so the
          name/avatar/dropdowns stay legible. */}
      {hasSelection && (
        <div className="border-border bg-background lg:bg-card short:landscape:max-lg:flex-nowrap short:landscape:max-lg:py-0 @container flex min-h-12 shrink-0 flex-wrap items-center justify-between border-b px-1 py-1 sm:px-2 lg:h-16 lg:flex-nowrap lg:gap-2 lg:px-4 lg:py-3">
          <div className="flex min-w-0 items-center max-lg:flex-1 sm:gap-1 lg:gap-3">
            {/* Back-to-list button — mobile only. Hidden on lg+ where the
              conversation list is always visible next to the thread. */}
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label={t('backToConversations')}
                className="text-muted-foreground hover:bg-muted hover:text-foreground flex size-11 flex-shrink-0 items-center justify-center rounded-md lg:hidden"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            )}
            <div className="relative flex min-w-0 items-center gap-2 sm:gap-3">
              <div className="bg-muted text-foreground flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-medium max-lg:hidden">
                {initials(displayName)}
              </div>
              <ContactAvatar
                contact={contact}
                name={displayName}
                channel={false}
                className="size-[34px] text-[11px] lg:hidden"
              />
              <div className="min-w-0">
                <Title className="text-foreground truncate text-sm font-semibold">
                  {displayName}
                </Title>
                <p className="text-muted-foreground truncate text-xs max-lg:hidden">
                  {noPhone ? t('noPhone') : (contact?.phone ?? '\u00a0')}
                </p>
                <p className="text-muted-foreground short:landscape:hidden flex items-center gap-1 text-[11px] lg:hidden">
                  {noPhone ? (
                    t('noPhone')
                  ) : (
                    <>
                      <span aria-hidden className="text-success">
                        ●
                      </span>{' '}
                      WhatsApp
                    </>
                  )}
                </p>
              </div>
              {canViewContact && contact && (
                <button
                  type="button"
                  onClick={() => setProfileOpen(true)}
                  aria-label={mobile('contactProfile')}
                  className="absolute inset-x-0 -inset-y-1 rounded-md lg:hidden"
                />
              )}
            </div>
            {/* Its usual place is next to the field, which has no room for it
                with the phone on its side. */}
            <span className="short:landscape:max-lg:inline-flex ml-2 hidden text-[11px]">
              {sessionTimer}
            </span>
          </div>

          {(canWrite || canReadPipeline) && contact && (
            <button
              type="button"
              disabled={!messagesLoaded}
              aria-label={mobile('quickActions')}
              onClick={() => setSheet('quick')}
              className="text-muted-foreground grid size-11 shrink-0 place-items-center disabled:opacity-40 max-[359px]:hidden lg:hidden"
            >
              <Zap className="size-5" />
            </button>
          )}
          <CallActions
            conversationId={conversation.id}
            contactId={unreachable ? null : (contact?.id ?? null)}
          />
          {canWrite && (
            <button
              type="button"
              disabled={!messagesLoaded}
              aria-label={mobile(
                conversation.status === 'closed' ? 'reopen' : 'resolve'
              )}
              className={cn(
                'grid size-11 shrink-0 place-items-center disabled:opacity-40 lg:hidden',
                conversation.status === 'closed'
                  ? 'text-primary'
                  : 'text-muted-foreground'
              )}
              onClick={() =>
                void handleStatusChange(
                  conversation.status === 'closed' ? 'open' : 'closed'
                )
              }
            >
              <CircleCheck className="size-5" />
            </button>
          )}
          <button
            type="button"
            disabled={!messagesLoaded}
            aria-label={mobile('chatActions')}
            aria-haspopup="menu"
            onClick={() => setSheet('menu')}
            className="text-muted-foreground grid size-11 shrink-0 place-items-center disabled:opacity-40 lg:hidden"
          >
            <MoreHorizontal className="size-5" />
          </button>
          <div className="short:landscape:max-lg:order-none short:landscape:max-lg:w-auto short:landscape:max-lg:border-t-0 short:landscape:max-lg:p-0 flex items-center gap-2 max-lg:order-last max-lg:w-full max-lg:flex-row-reverse max-lg:justify-between max-lg:border-t max-lg:px-2 max-lg:pt-1">
            {/* Contact-panel toggle — desktop only. The contact sidebar
              eats a chunk of horizontal width that crowds the thread on
              smaller laptops; this lets agents reclaim it when they just
              want to read and reply. Hidden on mobile, where the sidebar
              never renders as a permanent panel anyway. Issue #258. */}
            {onToggleContactPanel && (
              <button
                type="button"
                onClick={onToggleContactPanel}
                aria-label={
                  contactPanelOpen
                    ? t('hideContactPanel')
                    : t('showContactPanel')
                }
                title={contactPanelOpen ? t('hideContact') : t('showContact')}
                aria-pressed={contactPanelOpen}
                className={cn(
                  'hover:bg-muted hover:text-foreground hidden h-7 w-7 items-center justify-center rounded-md transition-colors xl:inline-flex',
                  contactPanelOpen ? 'text-primary' : 'text-muted-foreground'
                )}
              >
                {contactPanelOpen ? (
                  <PanelRightClose className="h-4 w-4" />
                ) : (
                  <PanelRightOpen className="h-4 w-4" />
                )}
              </button>
            )}

            <button
              type="button"
              ref={searchButton}
              onClick={openSearch}
              disabled={!messagesLoaded}
              aria-label={tSearch('openInChat')}
              title={tSearch('openInChat')}
              aria-expanded={searchOpen}
              className="text-muted-foreground hover:bg-muted hover:text-foreground hidden size-7 items-center justify-center rounded-md disabled:opacity-60 lg:inline-flex"
            >
              <Search className="size-4" />
            </button>
            {/* Manual refresh — forces a refetch of the messages + the
              conversation list (the parent bumps its resyncToken). Useful
              when realtime missed an event or the agent just wants to be
              sure nothing's stale. Only rendered when the parent wires
              up `onRefresh`. */}
            {onRefresh && (
              <button
                type="button"
                onClick={handleRefreshClick}
                disabled={syncing}
                aria-label={t('refreshConversation')}
                title={t('refresh')}
                className={cn(
                  'text-muted-foreground hover:bg-muted hover:text-foreground hidden h-7 w-7 items-center justify-center rounded-md transition-colors disabled:opacity-60 lg:inline-flex'
                )}
              >
                <RefreshCw
                  className={cn('h-3.5 w-3.5', syncing && 'animate-spin')}
                />
              </button>
            )}

            {inbox && contact?.tags && can('contacts.write') && (
              <ChatTagPicker key={contact.id} contact={contact} store={inbox} />
            )}

            {/* Status dropdown */}
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={!messagesLoaded || !canWrite}
                className={cn(
                  'hover:bg-muted inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs whitespace-nowrap pointer-coarse:min-h-11',
                  currentStatus?.color ?? 'text-muted-foreground'
                )}
              >
                {conversation.snoozed_until
                  ? mobile('statusSnoozed')
                  : currentStatus
                    ? t(`status${currentStatus.label}`)
                    : t('status')}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="border-border bg-popover"
              >
                {canWrite && messagesLoaded && (
                  <DropdownMenuItem onClick={() => setSnoozeOpen(true)}>
                    {mobile('snooze')}
                  </DropdownMenuItem>
                )}
                {STATUS_OPTIONS.map((opt) => (
                  <DropdownMenuItem
                    key={opt.value}
                    onClick={() => handleStatusChange(opt.value)}
                    className={cn('text-sm', opt.color)}
                  >
                    {t(`status${opt.label}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Who answers — opens the assignment sheet on mobile. */}
            <button
              type="button"
              disabled={!messagesLoaded || !canWrite}
              aria-haspopup="menu"
              onClick={() => setSheet('assign')}
              className={cn(
                'flex min-h-9 min-w-0 items-center gap-1.5 px-1 text-xs disabled:opacity-60 lg:hidden pointer-coarse:min-h-11',
                owner.kind === 'ai' ? 'text-primary' : 'text-muted-foreground'
              )}
            >
              <OwnerIcon className="size-4 shrink-0" />
              <span className="short:landscape:max-w-28 truncate">
                {ownerLabel}
              </span>
              <ChevronDown className="size-3.5 shrink-0" />
            </button>

            {/* Assign dropdown */}
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={!messagesLoaded || !canWrite}
                className={cn(
                  'hover:bg-muted hidden h-7 min-w-0 items-center justify-center gap-1 rounded-md px-2 text-xs lg:inline-flex',
                  assignedAgentId ? 'text-primary' : 'text-muted-foreground'
                )}
              >
                <UserPlus className="h-3 w-3" />
                <span className="inline max-w-42 truncate lg:max-w-none">
                  {assignLabel}
                </span>
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="border-border bg-popover"
              >
                {assignable.length === 0 ? (
                  <DropdownMenuItem
                    disabled
                    className="text-muted-foreground text-sm"
                  >
                    {t('noTeammates')}
                  </DropdownMenuItem>
                ) : (
                  assignable.map((p) => {
                    const isSelected = p.user_id === assignedAgentId;
                    const presence = getPresence(p.user_id);
                    return (
                      <DropdownMenuItem
                        key={p.id}
                        onClick={() => handleAssignChange(p.user_id)}
                        className={cn(
                          'text-sm',
                          isSelected
                            ? 'text-primary'
                            : 'text-popover-foreground'
                        )}
                      >
                        <PresenceDot
                          status={presence}
                          label={presenceLabel(
                            presence,
                            getRow(p.user_id)?.last_seen_at ?? null,
                            now
                          )}
                          className="mr-2"
                        />
                        <span className="flex-1">
                          {p.full_name}
                          {p.user_id === user?.id ? t('me') : ''}
                        </span>
                        {isSelected && <Check className="ml-2 h-3 w-3" />}
                      </DropdownMenuItem>
                    );
                  })
                )}
                {assignedAgentId && (
                  <>
                    <DropdownMenuSeparator className="bg-border" />
                    <DropdownMenuItem
                      onClick={() => handleAssignChange(null)}
                      className="text-muted-foreground text-sm"
                    >
                      {t('unassign')}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      )}

      {hasSelection && canReadPipeline && dealTarget && (
        <DealStatusBar
          contactDeal={contactDeal}
          canWrite={canMoveDeal}
          busy={dealActions.busy}
          onQuoting={() => void dealActions.markQuoting(dealTarget)}
          onWon={() => dealActions.askWon(dealTarget)}
          onLost={() => dealActions.askLost(dealTarget)}
        />
      )}

      {searchOpen && hasSelection && (
        <ThreadSearchBar
          inputRef={searchInput}
          query={searchQuery}
          onQueryChange={updateSearch}
          status={threadSearch.status}
          errorCode={threadSearch.errorCode}
          total={threadSearch.hits.length}
          current={currentMatch}
          capped={threadSearch.capped}
          jumping={jumping}
          onOlder={() =>
            void goToMatch(
              threadSearch.hits[currentMatch + 1],
              currentMatch + 1
            )
          }
          onNewer={() =>
            void goToMatch(
              threadSearch.hits[currentMatch - 1],
              currentMatch - 1
            )
          }
          onRetry={threadSearch.retry}
          onClose={closeSearch}
        />
      )}
      {/* Messages Area */}
      {/* `data-testid` because a conversation's last message renders in
          two places at once — here as a bubble, and in the list as the
          preview line — so E2E assertions have to be able to say which
          one they mean. */}
      <div
        ref={scrollRef}
        onScroll={handleThreadScroll}
        tabIndex={-1}
        role="region"
        aria-label={
          hasSelection
            ? t('threadLabel', { name: displayName })
            : t('selectConversation')
        }
        style={{
          overflowAnchor: 'none',
          paddingBottom: sheetCover > 0 ? sheetCover : undefined,
        }}
        data-testid="message-thread"
        data-conversation-id={conversationId ?? ''}
        aria-busy={hasSelection && !messagesLoaded}
        className="focus-visible:ring-ring short:landscape:max-lg:py-1 relative min-h-0 flex-1 overflow-y-auto px-4 py-4 contain-strict outline-none focus-visible:ring-2 focus-visible:ring-inset"
      >
        {hasSelection && messagesLoaded && canWrite && (
          <button
            type="button"
            onClick={focusComposer}
            className="bg-primary text-primary-foreground sr-only z-20 rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap focus-visible:not-sr-only focus-visible:absolute"
          >
            {t('goToReply')}
          </button>
        )}
        {!hasSelection ? (
          emptyState
        ) : !messagesLoaded && (loadError || initialLookupError) ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-12">
            <p className="text-muted-foreground text-sm">
              {t('loadMessagesError')}
            </p>
            <button
              type="button"
              onClick={handleRefreshClick}
              disabled={syncing}
              className="text-primary min-h-11 px-4 text-sm whitespace-nowrap hover:underline"
            >
              {t('retryLoadMessages')}
            </button>
          </div>
        ) : !messagesLoaded ? (
          <ThreadSkeleton />
        ) : messages.length === 0 && notes.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12">
            <p className="text-muted-foreground text-sm">
              {t('noMessagesYet')}
            </p>
            <p className="text-muted-foreground text-xs">
              {t('sendTemplateHint')}
            </p>
          </div>
        ) : (
          <div
            className="space-y-4"
            onKeyDown={handleThreadKeys}
            onFocus={(event) => {
              const row =
                event.target.closest<HTMLElement>('[data-message-id]');
              if (row?.dataset.messageId) setFocusedId(row.dataset.messageId);
            }}
          >
            {hasOlder ? (
              // Scrolling up loads them by itself; this is for the keyboard
              // and for when that failed.
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => void loadOlder()}
                  disabled={loadingOlder}
                  className="text-primary disabled:text-muted-foreground min-h-9 px-3 text-xs whitespace-nowrap hover:underline disabled:no-underline pointer-coarse:min-h-11"
                >
                  {t(
                    loadingOlder
                      ? 'loadingOlder'
                      : olderError
                        ? 'olderError'
                        : 'loadOlder'
                  )}
                </button>
              </div>
            ) : (
              conversation.created_at && (
                <p className="text-muted-foreground text-center text-[11px] lg:hidden">
                  {mobile('conversationStarted', {
                    date: format.dateTime(new Date(conversation.created_at), {
                      dateStyle: 'medium',
                    }),
                  })}
                </p>
              )
            )}
            {timeline}
          </div>
        )}
      </div>

      {/* New messages, for screen readers. */}
      <div
        ref={log}
        role="log"
        aria-label={t('newMessages')}
        className="sr-only"
        data-testid="message-log"
      />

      {/* AI auto-reply banner — take over an active bot, or resume it
          after a handoff. Renders nothing unless the account has
          auto-reply configured. */}
      {hasSelection && messagesLoaded && (
        <div className="short:landscape:max-lg:hidden">
          <AiThreadBanner
            key={`ai:${conversation.id}`}
            conversationId={conversation.id}
            disabled={conversation.ai_autoreply_disabled ?? false}
            handoffSummary={conversation.ai_handoff_summary}
            assignedAgentId={assignedAgentId}
            currentUserId={user?.id}
            onChange={(patch) => {
              if ('assigned_agent_id' in patch) {
                onAssignChange(
                  conversation.id,
                  patch.assigned_agent_id ?? null,
                  patch.ai_autoreply_disabled
                );
              } else {
                onAssignChange(
                  conversation.id,
                  assignedAgentId,
                  patch.ai_autoreply_disabled
                );
              }
            }}
          />
        </div>
      )}

      {hasSelection && messagesLoaded && scheduled.length > 0 && (
        <ScheduledMessagesStrip
          key={conversation.id}
          rows={scheduled}
          windowAnchor={windowAnchor}
          currentUserId={user?.id}
          canWrite={canWrite}
          canManageAll={!!accountRole && hasMinRole(accountRole, 'supervisor')}
          assignedAgentId={assignedAgentId}
          authorName={(id) =>
            assignable.find((person) => person.user_id === id)?.full_name
          }
          onEdit={(row) => setScheduling({ initial: { mode: 'edit', row } })}
          onUseText={(text) =>
            onDraftChange?.(draft ? `${draft}\n${text}` : text)
          }
          onChanged={onScheduledChanged}
        />
      )}
      {/* Composer */}
      {hasSelection && (
        <MessageComposer
          variables={{
            contact: canViewContact ? contact : null,
            agentName: profile?.full_name,
            accountName: account?.name,
          }}
          accountId={accountId}
          key={`composer:${conversation.id}`}
          loading={!messagesLoaded}
          writeAllowed={canWrite}
          draftText={draft}
          onDraftChange={onDraftChange}
          conversationId={conversation.id}
          sessionExpired={sessionExpired}
          sessionTimer={sessionTimer}
          unreachable={unreachable}
          continuesIn={
            (contact as { continues_in_contact_id?: string | null } | null)
              ?.continues_in_contact_id
          }
          onSend={handleSend}
          onSendMedia={handleSendMedia}
          onSendInteractive={handleSendInteractive}
          onOpenTemplates={handleOpenTemplates}
          onOpenQuote={
            contact && canWrite
              ? () => setQuoteBuilder({ quoteId: null, fromMessageId: null })
              : undefined
          }
          onSchedule={
            canWrite && messagesLoaded
              ? (text, clear) =>
                  setScheduling({ initial: { mode: 'create', text }, clear })
              : undefined
          }
          mentionScope={
            user?.id && accountId ? `${user.id}:${accountId}` : null
          }
          onSaveNote={
            contact && canViewContact && can('contacts.write')
              ? handleSaveNote
              : undefined
          }
          replyTo={replyTo}
          onClearReply={() => setReplyTo(null)}
        />
      )}

      {scheduling && hasSelection && (
        <ScheduleMessageDialog
          key={conversation.id}
          conversationId={conversation.id}
          windowAnchor={windowAnchor}
          initial={scheduling.initial}
          onClose={() =>
            setScheduling((current) =>
              current === scheduling ? null : current
            )
          }
          onSaved={() => {
            if (latest.current.conversationId === conversationId)
              scheduling.clear?.();
            onScheduledChanged?.();
          }}
        />
      )}
      {snoozeOpen && accountId && (
        <SnoozeDialog
          conversationId={conversation.id}
          accountId={accountId}
          onClose={() => setSnoozeOpen(false)}
          onScheduled={(date) =>
            onStatusChange(conversation.id, 'pending', date)
          }
        />
      )}
      {hasSelection && (
        <MobileChatSheets
          sheet={sheet}
          onSheetChange={setSheet}
          status={conversation.status}
          snoozed={Boolean(conversation.snoozed_until)}
          owner={owner}
          profiles={assignable}
          currentUserId={user?.id}
          getPresence={getPresence}
          aiAvailable={aiAvailable && !aiStatus?.automation}
          canWrite={canWrite}
          canViewContact={canViewContact && Boolean(contact)}
          canReadPipeline={canReadPipeline && Boolean(contact)}
          canMoveDeal={canMoveDeal}
          contactDeal={contactDeal}
          onQuoting={() =>
            dealTarget && void dealActions.markQuoting(dealTarget)
          }
          onWon={() => dealTarget && dealActions.askWon(dealTarget)}
          onLost={() => dealTarget && dealActions.askLost(dealTarget)}
          onAssign={(next) => void handleOwnerChange(next)}
          onSnooze={() => setSnoozeOpen(true)}
          onStatusChange={(next) => void handleStatusChange(next)}
          onViewContact={() => setProfileOpen(true)}
          onSearch={messagesLoaded ? openSearch : undefined}
          onRefresh={onRefresh ? handleRefreshClick : undefined}
          refreshing={syncing}
          onDelete={onDelete}
        />
      )}
      {profileOpen && contact && canViewContact && (
        <MobileContactProfile
          open
          onOpenChange={setProfileOpen}
          contact={contact}
          conversation={conversation}
          ownerLabel={ownerLabel}
          stageLabel={
            canReadPipeline
              ? (contactDeal.deal?.stage?.name ??
                (contactDeal.loaded ? mobile('noStage') : ''))
              : null
          }
          onAssign={canWrite ? () => setSheet('assign') : undefined}
          onChangeStage={() => setSheet('stage')}
          onDealSaved={contactDeal.reload}
          onMessage={
            canWrite
              ? () => {
                  setProfileOpen(false);
                  requestAnimationFrame(() =>
                    document
                      .querySelector<HTMLTextAreaElement>(
                        '[data-composer-input]'
                      )
                      ?.focus()
                  );
                }
              : undefined
          }
        />
      )}
      {dealActions.dialogs}
      <TemplatePicker
        open={templateModalOpen}
        onOpenChange={setTemplateModalOpen}
        onSelect={handleSendTemplate}
      />
      {quoteBuilder && contact && conversationId && (
        <QuoteBuilderDialog
          open
          conversationId={conversationId}
          contact={contact}
          quoteId={quoteBuilder.quoteId}
          sourceMessages={messages}
          fromMessageId={quoteBuilder.fromMessageId}
          onSourceChange={setQuoteSourceIds}
          sessionExpired={sessionExpired}
          onOpenTemplates={handleOpenTemplates}
          onSent={handleOwnMessage}
          onCoverChange={setSheetCover}
          onOpenChange={(open) => {
            if (!open) {
              setQuoteBuilder(null);
              setSheetCover(0);
              setQuoteSourceIds([]);
            }
          }}
        />
      )}
    </div>
  );
}

interface MessageRowProps {
  searchQuery?: string;
  searchCurrent?: boolean;
  message: Message;
  author: string;
  contact: Contact | null;
  parent?: Message;
  parentAuthor?: string;
  ad?: ConversationAd;
  reactions?: MessageReaction[];
  userId?: string;
  tabStop: boolean;
  /** Only given when this person can write: quotes from a customer's text. */
  onQuote?: (message: Message) => void;
  highlighted?: boolean;
  onReply: (message: Message) => void;
  onReact: (messageId: string, emoji: string) => void;
  onRetry?: (message: OutgoingMessage) => void;
  onEdit?: (message: OutgoingMessage) => void;
  onDiscard: (message: OutgoingMessage) => void;
}

/** One message. It renders again only when something of its own changes. */
const MessageRow = memo(function MessageRow({
  searchQuery,
  searchCurrent,
  message,
  author,
  contact,
  parent,
  parentAuthor,
  ad,
  reactions,
  userId,
  tabStop,
  onQuote,
  highlighted,
  onReply,
  onReact,
  onRetry,
  onEdit,
  onDiscard,
}: MessageRowProps) {
  const tQuote = useTranslations('Inbox.replyQuote');
  const unsent = isOutgoing(message) && message.request ? message : null;
  // Who wrote it, small and only on phones. Calls belong to nobody.
  const avatar =
    message.content_type === 'call' ? undefined : message.sender_type ===
      'customer' ? (
      <ContactAvatar
        contact={contact}
        name={author}
        channel={false}
        className="size-6 text-[10px]"
      />
    ) : (
      <span
        aria-hidden
        className="bg-primary-soft text-primary grid size-6 shrink-0 place-items-center rounded-full text-[10px] font-bold"
      >
        {message.sender_type === 'bot' || message.ai_generated ? (
          <Bot className="size-4" />
        ) : (
          initials(author, 2)
        )}
      </span>
    );
  return (
    <MessageActions
      message={message}
      avatar={avatar}
      tabStop={tabStop}
      labelledBy={`${ad ? `ad-${message.id} ` : ''}author-${message.id} content-${message.id}`}
      onReply={() => onReply(message)}
      onQuote={
        onQuote &&
        message.sender_type === 'customer' &&
        message.content_text?.trim()
          ? () => onQuote(message)
          : undefined
      }
      highlighted={highlighted}
      onReact={(emoji) => {
        if (emoji) onReact(message.id, emoji);
      }}
    >
      <MessageBubble
        searchQuery={searchQuery}
        searchCurrent={searchCurrent}
        message={message}
        author={author}
        reply={
          parent
            ? {
                authorLabel: parentAuthor ?? '',
                preview: buildReplyPreview(parent, tQuote),
              }
            : null
        }
        ad={ad}
        reactions={reactions}
        currentUserId={userId}
        onToggleReaction={(emoji) => {
          const own = reactions?.find(
            (reaction) =>
              reaction.actor_type === 'agent' && reaction.actor_id === userId
          );
          onReact(message.id, own?.emoji === emoji ? '' : emoji);
        }}
        onRetry={unsent && onRetry ? () => onRetry(unsent) : undefined}
        onEdit={
          unsent && onEdit && message.content_type === 'text'
            ? () => onEdit(unsent)
            : undefined
        }
        onDiscard={unsent ? () => onDiscard(unsent) : undefined}
      />
    </MessageActions>
  );
});

/** A contact note in the mobile timeline. Styled apart from messages: it never left the team. */
function InlineNote({
  note,
  names,
  meId,
}: {
  note: ContactNote;
  names?: ReadonlyMap<string, string>;
  meId?: string;
}) {
  const t = useTranslations('Mobile');
  const format = useFormatter();
  return (
    <div
      data-testid="inline-note"
      className="border-warning/40 bg-warning/15 rounded-lg border px-3 py-2 text-sm lg:hidden"
    >
      <p className="break-words whitespace-pre-wrap">
        <NoteText text={note.note_text} names={names} meId={meId} />
      </p>
      <p className="text-muted-foreground mt-1 flex items-center justify-end gap-1 text-[11px]">
        <StickyNote className="size-3" /> {t('internalNote')} ·{' '}
        {format.dateTime(new Date(note.created_at), CLOCK)}
      </p>
    </div>
  );
}
