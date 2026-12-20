'use client';

import {
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { DealConversionStatus } from '@/components/deals/deal-conversion-status';
import { useDealConversions } from '@/components/deals/use-deal-conversions';
import { CURRENCIES } from '@/lib/currency';
import type { Contact, Deal, Pipeline, PipelineStage, Profile } from '@/types';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { LoadError } from '@/components/dashboard/load-error';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Trash2, MessageSquare } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { isClosingStage, isOpenDeal } from './stages';
import {
  DealTransitionDialog,
  type DealTransition,
} from '@/components/deals/deal-transition-dialog';
import { contactSearchFilter } from '@/app/(dashboard)/contacts/contact-search';

type ContactOption = Pick<Contact, 'id' | 'name' | 'phone'>;

/** More than anyone reads in a list; the rest is a search away. */
const CONTACT_OPTIONS = 50;
const SEARCH_PAUSE_MS = 250;

const LABEL = 'text-muted-foreground';
const SELECT =
  'h-9 w-full min-w-0 rounded-lg border border-input bg-muted px-2.5 text-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/50 aria-invalid:border-destructive pointer-coarse:min-h-11';

interface DealFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deal?: Deal | null;
  pipelineId: string;
  stages: PipelineStage[];
  defaultStageId?: string;
  /** The contact is already known, as when the form opens from its chat. */
  contact?: ContactOption;
  /** To choose where a new deal goes, when the screen around has not. */
  pipelines?: Pipeline[];
  onPipelineChange?: (pipelineId: string) => void;
  /** Shown in place of the fields while there is no pipeline to save to. */
  instead?: ReactNode;
  onSaved: () => void;
}

export function DealForm({
  open,
  onOpenChange,
  deal,
  pipelineId,
  stages,
  defaultStageId,
  contact,
  pipelines,
  onPipelineChange,
  instead,
  onSaved,
}: DealFormProps) {
  const t = useTranslations('Pipelines.form');
  const supabase = createClient();
  const { accountId, defaultCurrency } = useAuth();

  const [title, setTitle] = useState('');
  const [value, setValue] = useState('');
  const [currency, setCurrency] = useState(defaultCurrency);
  const [contactId, setContactId] = useState('');
  const [stageId, setStageId] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [expectedCloseDate, setExpectedCloseDate] = useState('');
  const [notes, setNotes] = useState('');

  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [contactsFailed, setContactsFailed] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  /** The one chosen, so that another search does not take it off the list. */
  const [picked, setPicked] = useState<ContactOption | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);

  const titleInput = useRef<HTMLInputElement>(null);
  const contactInput = useRef<HTMLSelectElement>(null);
  const [errors, setErrors] = useState<{ title?: boolean; contact?: boolean }>(
    {}
  );
  /** Just saved in the last stage without saying whether it was won. */
  const [transition, setTransition] = useState<DealTransition | null>(null);
  const closed = !!deal && !isOpenDeal(deal);
  const { can } = useWorkspacePermissions();
  // Solo un negocio ganado, con la hoja abierta, pide qué pasó con su envío a anuncios.
  const conversions = useDealConversions(
    deal?.id,
    open && !!deal && can('pipeline.read') && deal.status === 'won'
  );

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Reset the form fields every time the sheet opens or its input
  // props change. This is a legitimate prop-driven sync; the rule is
  // over-cautious here, hence the block-level disable.
  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setErrors({});
    setContactSearch('');
    setPicked(null);
    if (deal) {
      setTitle(deal.title);
      setValue(String(deal.value ?? ''));
      setCurrency(deal.currency || defaultCurrency);
      // contact_id is nullable when the contact has been deleted
      // (migration 004: ON DELETE SET NULL). "" means "no selection".
      setContactId(deal.contact_id ?? '');
      setStageId(deal.stage_id);
      setAssignedTo(deal.assigned_to ?? '');
      setExpectedCloseDate(deal.expected_close_date ?? '');
      setNotes(deal.notes ?? '');
    } else {
      setTitle('');
      setValue('');
      setCurrency(defaultCurrency);
      setContactId(contact?.id ?? '');
      setStageId('');
      setAssignedTo('');
      setExpectedCloseDate('');
      setNotes('');
    }
  }, [open, deal, contact?.id, defaultCurrency]);

  // Until one is chosen. Not part of the reset above: the stages can change
  // with the form open, and that must not erase what was typed.
  const currentStageId =
    [stageId, defaultStageId].find((id) =>
      stages.some((stage) => stage.id === id)
    ) ??
    stages.find((stage) => !isClosingStage(stage.id, stages))?.id ??
    '';

  // Load supporting data once the sheet is open
  const hasContact = contact !== undefined;
  const term = contactSearch.trim();
  const contactRequest = useRef(0);
  const loadContacts = useCallback(() => {
    const request = ++contactRequest.current;
    let query = supabase
      .from('contacts')
      .select('id, name, phone')
      .order('name')
      .order('id')
      .limit(CONTACT_OPTIONS);
    if (term) query = query.or(contactSearchFilter(term));
    void query.then(({ data, error }) => {
      if (request !== contactRequest.current) return;
      setContactsFailed(Boolean(error));
      if (data) setContacts(data as ContactOption[]);
    });
  }, [supabase, term]);
  useEffect(() => {
    if (!open || hasContact) return;
    const timer = setTimeout(loadContacts, term ? SEARCH_PAUSE_MS : 0);
    return () => clearTimeout(timer);
  }, [open, hasContact, loadContacts, term]);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void supabase
      .from('profiles')
      .select('*')
      .order('full_name')
      .then(({ data }) => {
        if (!cancelled) setProfiles((data ?? []) as Profile[]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, supabase]);

  // The list may not have this contact yet, or not bring it at all.
  const known = (
    contact
      ? [contact]
      : [picked, picked?.id === deal?.contact?.id ? null : deal?.contact]
  ).filter(
    (c): c is ContactOption =>
      Boolean(c) && !contacts.some((listed) => listed.id === c!.id)
  );
  const options = [...known, ...contacts];

  // Fetch the conversation of the selected contact (newest one).
  // Clearing on no-selection is sync with prop state; the populated
  // case runs the setter inside the async fetch callback.
  useEffect(() => {
    if (!open || !contactId || hasContact) {
      setConversationId(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('conversations')
        .select('id')
        .eq('contact_id', contactId)
        .order('last_message_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cancelled) return;
      setConversationId((data?.id as string | undefined) ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, contactId, hasContact, supabase]);

  async function save(silent = false) {
    // A deal outlives its contact, and can still be edited and closed.
    const contactRequired = !deal || Boolean(deal.contact_id);
    const missing = {
      title: !title.trim(),
      contact: contactRequired && !contactId,
    };
    setErrors(missing);
    if (missing.title) {
      titleInput.current?.focus();
      return false;
    }
    if (missing.contact) {
      contactInput.current?.focus();
      return false;
    }
    if (!currentStageId) return false;

    const payload = {
      title: title.trim(),
      ...(!closed && {
        value: parseFloat(value) || 0,
        currency,
        stage_id: currentStageId,
      }),
      contact_id: contactId || null,
      pipeline_id: pipelineId,
      assigned_to: assignedTo || null,
      notes: notes.trim() || null,
      expected_close_date: expectedCloseDate || null,
    };

    if (deal) {
      // Read the row back: a write blocked by RLS is not an error, it just
      // matches nothing.
      const { data, error } = await supabase
        .from('deals')
        .update(payload)
        .eq('id', deal.id)
        .select('id')
        .maybeSingle();
      if (error || !data) {
        toast.error(t('toastFailedSave'));
        return false;
      }
    } else {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) {
        toast.error(t('toastNotSignedIn'));
        return false;
      }
      if (!accountId) {
        toast.error(t('toastNotLinked'));
        return false;
      }
      const { data, error } = await supabase
        .from('deals')
        .insert({
          ...payload,
          user_id: user.id,
          account_id: accountId,
          status: 'open',
        })
        .select('id')
        .single();
      if (error || !data) {
        toast.error(t('toastFailedCreate'));
        return false;
      }
    }

    if (!silent) {
      toast.success(deal ? t('toastUpdated') : t('toastCreated'));
      onOpenChange(false);
      onSaved();
    }
    return true;
  }

  async function handleSave() {
    setSaving(true);
    try {
      await save();
    } finally {
      setSaving(false);
    }
  }

  async function startClosing(action: 'won' | 'lost') {
    if (!deal || saving) return;
    setSaving(true);
    try {
      if (await save(true))
        setTransition({
          action,
          source: 'form',
          deal: { ...deal, title: title.trim(), currency },
          preset: value,
        });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deal) return;
    setDeleting(true);
    const { error } = await supabase.from('deals').delete().eq('id', deal.id);
    setDeleting(false);
    if (error) {
      toast.error(t('toastFailedDelete'));
      return;
    }
    toast.success(t('toastDeleted'));
    setConfirmDelete(false);
    onOpenChange(false);
    onSaved();
  }

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          className="bg-popover border-border text-popover-foreground p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
        >
          <div className="flex h-full flex-col">
            <SheetHeader className="border-border/50 border-b p-4">
              <SheetTitle className="text-popover-foreground">
                {deal ? t('editDeal') : t('newDeal')}
              </SheetTitle>
            </SheetHeader>

            {instead ? (
              <div className="p-4">{instead}</div>
            ) : (
              <>
                <div className="flex-1 space-y-4 overflow-y-auto p-4">
                  <Field
                    label={t('title')}
                    labelClassName={LABEL}
                    required
                    error={errors.title ? t('titleRequired') : undefined}
                  >
                    {(control) => (
                      <Input
                        {...control}
                        ref={titleInput}
                        value={title}
                        onChange={(e) => {
                          setTitle(e.target.value);
                          setErrors((prev) => ({ ...prev, title: false }));
                        }}
                        placeholder={t('titlePlaceholder')}
                        className="bg-muted text-foreground"
                      />
                    )}
                  </Field>

                  <div className="grid gap-2">
                    {!hasContact && (
                      <Field label={t('searchContact')} labelClassName={LABEL}>
                        {(control) => (
                          <Input
                            {...control}
                            type="search"
                            value={contactSearch}
                            onChange={(e) => setContactSearch(e.target.value)}
                            placeholder={t('searchContactPlaceholder')}
                            className="bg-muted text-foreground"
                          />
                        )}
                      </Field>
                    )}
                    <Field
                      label={t('contact')}
                      labelClassName={LABEL}
                      error={errors.contact ? t('contactRequired') : undefined}
                    >
                      {(control) => (
                        <select
                          {...control}
                          ref={contactInput}
                          value={contactId}
                          disabled={hasContact}
                          onChange={(e) => {
                            setContactId(e.target.value);
                            setPicked(
                              options.find((c) => c.id === e.target.value) ??
                                null
                            );
                            setErrors((prev) => ({ ...prev, contact: false }));
                          }}
                          className={SELECT}
                        >
                          <option value="">{t('selectContact')}</option>
                          {options.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name || c.phone || t('noPhone')}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                    {!hasContact &&
                      !contactsFailed &&
                      contacts.length >= CONTACT_OPTIONS && (
                        <p className="text-muted-foreground text-xs">
                          {t('moreContacts', { count: CONTACT_OPTIONS })}
                        </p>
                      )}
                    {!hasContact &&
                      !contactsFailed &&
                      term &&
                      contacts.length === 0 && (
                        <p
                          role="status"
                          className="text-muted-foreground text-xs"
                        >
                          {t('noContactFound')}
                        </p>
                      )}
                    {contactsFailed && !hasContact && (
                      <LoadError
                        message={t('contactsFailed')}
                        retry={t('retry')}
                        onRetry={loadContacts}
                      />
                    )}

                    {conversationId && (
                      <Link
                        href={`/inbox/${conversationId}`}
                        className="bg-primary/10 text-primary hover:bg-primary/20 mt-1 inline-flex min-h-6 items-center gap-1.5 justify-self-start rounded-md px-2 py-1 text-xs pointer-coarse:min-h-11"
                      >
                        <MessageSquare className="h-3 w-3" />
                        {t('linkToConversation')}
                      </Link>
                    )}
                  </div>

                  <div className="grid grid-cols-[1fr_110px] gap-3">
                    <Field label={t('value')} labelClassName={LABEL}>
                      {(control) => (
                        <Input
                          {...control}
                          type="number"
                          value={value}
                          disabled={closed}
                          onChange={(e) => setValue(e.target.value)}
                          placeholder="0"
                          className="bg-muted text-foreground h-9"
                        />
                      )}
                    </Field>
                    <Field label={t('currency')} labelClassName={LABEL}>
                      {(control) => (
                        <select
                          {...control}
                          value={currency}
                          disabled={closed}
                          onChange={(e) => setCurrency(e.target.value)}
                          className={SELECT}
                        >
                          {CURRENCIES.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.code}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                  </div>

                  <Field label={t('expectedCloseDate')} labelClassName={LABEL}>
                    {(control) => (
                      <Input
                        {...control}
                        type="date"
                        value={expectedCloseDate}
                        onChange={(e) => setExpectedCloseDate(e.target.value)}
                        className="bg-muted text-foreground"
                      />
                    )}
                  </Field>

                  {!deal && pipelines && pipelines.length > 1 && (
                    <Field label={t('pipeline')} labelClassName={LABEL}>
                      {(control) => (
                        <select
                          {...control}
                          value={pipelineId}
                          onChange={(e) => onPipelineChange?.(e.target.value)}
                          className={SELECT}
                        >
                          {pipelines.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                  )}

                  <Field label={t('stage')} labelClassName={LABEL}>
                    {(control) => (
                      <select
                        {...control}
                        value={currentStageId}
                        disabled={closed}
                        onChange={(e) => setStageId(e.target.value)}
                        className={SELECT}
                      >
                        {stages.map((s) => (
                          <option
                            key={s.id}
                            value={s.id}
                            disabled={
                              s.id !== currentStageId &&
                              isClosingStage(s.id, stages)
                            }
                          >
                            {s.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>

                  <Field label={t('assignedTo')} labelClassName={LABEL}>
                    {(control) => (
                      <select
                        {...control}
                        value={assignedTo}
                        onChange={(e) => setAssignedTo(e.target.value)}
                        className={SELECT}
                      >
                        <option value="">{t('unassigned')}</option>
                        {profiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.full_name || p.email}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>

                  <Field label={t('notes')} labelClassName={LABEL}>
                    {(control) => (
                      <Textarea
                        {...control}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder={t('notesPlaceholder')}
                        className="bg-muted text-foreground min-h-[100px]"
                      />
                    )}
                  </Field>

                  {deal && (
                    <div className="border-border bg-muted/50 space-y-2 rounded-lg border p-3">
                      <p className="text-muted-foreground text-xs font-medium tracking-wider uppercase">
                        {t('status')}
                      </p>
                      {closed ? (
                        <>
                          <DealConversionStatus events={conversions} />
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              setTransition({
                                action: 'reopen',
                                deal,
                                source: 'form',
                              })
                            }
                          >
                            {t('reopenDeal')}
                          </Button>
                        </>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            disabled={saving}
                            onClick={() => void startClosing('won')}
                          >
                            {t('markAsWon')}
                          </Button>
                          <Button
                            type="button"
                            disabled={saving}
                            variant="destructive"
                            onClick={() => void startClosing('lost')}
                          >
                            {t('markAsLost')}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="border-border/50 bg-popover/80 border-t p-4">
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      onClick={() => onOpenChange(false)}
                      className="border-border text-muted-foreground hover:bg-muted flex-1 bg-transparent"
                    >
                      {t('cancel')}
                    </Button>
                    <Button
                      onClick={handleSave}
                      disabled={saving || !currentStageId}
                      className="bg-primary text-primary-foreground hover:bg-primary/90 flex-1"
                    >
                      {saving
                        ? t('saving')
                        : deal
                          ? t('saveChanges')
                          : t('createDeal')}
                    </Button>
                  </div>

                  {deal &&
                    (confirmDelete ? (
                      <div className="border-destructive/30 bg-destructive/10 mt-3 flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs">
                        <span className="text-destructive">
                          {t('deletePrompt')}
                        </span>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            disabled={deleting}
                            className="text-muted-foreground hover:bg-muted min-h-6 rounded px-2 py-1 pointer-coarse:min-h-11"
                          >
                            {t('cancel')}
                          </button>
                          <button
                            type="button"
                            onClick={handleDelete}
                            disabled={deleting}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive-hover min-h-6 rounded px-2 py-1 font-medium disabled:opacity-50 pointer-coarse:min-h-11"
                          >
                            {deleting ? t('deleting') : t('confirm')}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="text-destructive mt-3 flex min-h-6 w-full items-center justify-center gap-1 text-xs hover:underline pointer-coarse:min-h-11"
                      >
                        <Trash2 className="h-3 w-3" />
                        {t('deleteDeal')}
                      </button>
                    ))}
                </div>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
      {transition && (
        <DealTransitionDialog
          transition={transition}
          stages={stages}
          onClose={() => setTransition(null)}
          onChanged={() => {
            onOpenChange(false);
            onSaved();
          }}
        />
      )}
    </>
  );
}
