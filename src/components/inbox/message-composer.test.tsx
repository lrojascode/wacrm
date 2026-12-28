import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ upload: vi.fn(), remove: vi.fn() }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/hooks/use-can', () => ({ useCan: () => true }));
vi.mock('@/lib/storage/upload-media', () => ({
  uploadAccountMedia: mocks.upload,
  libraryMediaUrl: (_bucket: string, path: string) =>
    `https://example.test/${path}`,
  deleteAccountMedia: mocks.remove,
  MEDIA_MAX_BYTES_BY_KIND: { image: 1_000_000 },
}));
vi.mock('./quick-reply-picker', () => ({ QuickReplyPicker: () => null }));
const { MessageComposer } = await import('./message-composer');
const props = {
  conversationId: 'A',
  sessionExpired: false,
  onSend: vi.fn(),
  onSendMedia: vi.fn(),
  onSendInteractive: vi.fn(),
  onOpenTemplates: vi.fn(),
};
beforeEach(() => {
  mocks.remove.mockResolvedValue(undefined);
});

it('ofrece el micrófono en escritorio y permite abrir plantillas desde Más cuando vence la sesión', async () => {
  const onOpenTemplates = vi.fn();
  const view = render(
    <MessageComposer {...props} onOpenTemplates={onOpenTemplates} />
  );
  expect(screen.getByTitle('voiceNote')).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'sendTemplate' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'draftWithAI' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'moreActions' }));
  expect(
    await screen.findByRole('menuitem', { name: 'draftWithAI' })
  ).not.toHaveAttribute('aria-disabled', 'true');
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

  view.rerender(
    <MessageComposer
      {...props}
      sessionExpired
      onOpenTemplates={onOpenTemplates}
    />
  );
  expect(screen.getByTitle('voiceNote')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'moreActions' }));
  expect(
    await screen.findByRole('menuitem', { name: 'draftWithAI' })
  ).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(screen.getByRole('menuitem', { name: 'sendTemplate' }));
  expect(onOpenTemplates).toHaveBeenCalledOnce();
});

it('blocks typing and sending until the initial thread is loaded, but keeps a controlled draft', () => {
  const onDraftChange = vi.fn();
  const view = render(
    <MessageComposer
      {...props}
      loading
      draftText="draft A"
      onDraftChange={onDraftChange}
    />
  );
  expect(screen.getByRole('textbox')).toBeDisabled();
  expect(screen.getByRole('textbox')).toHaveValue('draft A');
  expect(screen.getByRole('button', { name: 'send' })).toBeDisabled();
  view.rerender(
    <MessageComposer
      {...props}
      loading={false}
      draftText="draft A"
      onDraftChange={onDraftChange}
    />
  );
  expect(screen.getByRole('textbox')).toBeEnabled();
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'edited A' },
  });
  expect(onDraftChange).toHaveBeenCalledWith('edited A');
});

it('cleans an upload that finishes after its composer has been abandoned', async () => {
  let resolve!: (value: { publicUrl: string; path: string }) => void;
  mocks.upload.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  const view = render(<MessageComposer {...props} />);
  const input = view.container.querySelector('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(['image'], 'test.png', { type: 'image/png' })] },
  });
  expect(mocks.upload).toHaveBeenCalled();
  view.unmount();
  await act(async () =>
    resolve({
      publicUrl: 'https://example.test/test.png',
      path: 'account/test.png',
    })
  );
  expect(mocks.remove).toHaveBeenCalledWith('chat-media', 'account/test.png');
});

it('keeps an internal note out of the customer draft and of every send path', async () => {
  const media = vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: true,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList
  );
  const onSend = vi.fn();
  const onDraftChange = vi.fn();
  const onSaveNote = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  render(
    <MessageComposer
      {...props}
      onSend={onSend}
      onSaveNote={onSaveNote}
      draftText="hola cliente"
      onDraftChange={onDraftChange}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'internalNote' }));
  const input = screen.getByRole('textbox');
  expect(input).toHaveValue('');
  expect(screen.queryByRole('button', { name: 'send' })).toBeNull();
  fireEvent.change(input, { target: { value: 'paga tarde' } });
  await act(async () => fireEvent.keyDown(input, { key: 'Enter' }));
  expect(onSaveNote).toHaveBeenCalledWith('paga tarde');
  expect(input).toHaveValue('paga tarde'); // a failed save keeps the text
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: 'saveNote' }))
  );
  expect(input).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: 'internalNote' }));
  expect(screen.getByRole('textbox')).toHaveValue('hola cliente');
  expect(onSend).not.toHaveBeenCalled();
  expect(onDraftChange).not.toHaveBeenCalled();
  media.mockRestore();
});

it('offers no internal note to a role that cannot write contact notes', () => {
  render(<MessageComposer {...props} />);
  expect(screen.queryByRole('button', { name: 'internalNote' })).toBeNull();
});

it('Enter inserta el atajo activo y conserva el resto del borrador sin enviar', async () => {
  const send = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        quick_replies: [
          {
            id: 'saludo',
            title: 'Saludo inicial',
            shortcut: 'saludo',
            kind: 'text',
            content_text: 'Buenos días',
          },
        ],
      })
    )
  );
  try {
    render(
      <MessageComposer {...props} accountId="empresa-atjos" onSend={send} />
    );
    const textbox = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(textbox, { target: { value: 'Hola, /sal hasta luego' } });
    textbox.setSelectionRange(10, 10);
    fireEvent.select(textbox);
    expect(await screen.findByRole('option')).toHaveTextContent('/saludo');
    fireEvent.keyDown(textbox, { key: 'Enter' });
    expect(textbox).toHaveValue('Hola, Buenos días hasta luego');
    expect(send).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('abre la programación con el borrador y solo lo limpia si sigue siendo el mismo', () => {
  const onSchedule = vi.fn();
  const onDraftChange = vi.fn();
  const view = render(
    <MessageComposer
      {...props}
      draftText=" Hola "
      onDraftChange={onDraftChange}
      onSchedule={onSchedule}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'schedule' }));
  expect(onSchedule).toHaveBeenCalledWith('Hola', expect.any(Function));
  const [, clear] = onSchedule.mock.calls[0];
  view.rerender(
    <MessageComposer
      {...props}
      draftText="Borrador nuevo"
      onDraftChange={onDraftChange}
      onSchedule={onSchedule}
    />
  );
  act(() => clear());
  expect(onDraftChange).not.toHaveBeenCalled();
});

it('inserta un archivo de biblioteca como borrador y lo conserva al descartarlo', async () => {
  const onSendMedia = vi.fn();
  mocks.remove.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        quick_replies: [
          {
            id: 'ficha',
            title: 'Ficha',
            shortcut: 'ficha',
            kind: 'text',
            content_text: 'Te dejo la ficha',
            attachment_path: 'account-catalogo/ficha.pdf',
            attachment_kind: 'document',
            attachment_filename: 'ficha.pdf',
          },
        ],
      })
    )
  );
  try {
    render(
      <MessageComposer
        {...props}
        accountId="catalogo"
        onSendMedia={onSendMedia}
      />
    );
    const textbox = screen.getByRole<HTMLTextAreaElement>('textbox');
    fireEvent.change(textbox, { target: { value: 'Hola /fic' } });
    textbox.setSelectionRange(9, 9);
    fireEvent.select(textbox);
    await screen.findByRole('option');
    fireEvent.keyDown(textbox, { key: 'Enter' });
    expect(screen.getByLabelText('addCaption')).toHaveValue('Te dejo la ficha');
    expect(onSendMedia).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'removeAttachment' }));
    expect(screen.getByRole('textbox')).toHaveValue('Hola ');
    expect(mocks.remove).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

const mentionMembers = [
  {
    user_id: 'ana-id',
    full_name: 'Ana Pérez',
    avatar_url: null,
    mentionable: true,
  },
];
const phoneScreen = () =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: true,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList
  );
const typeInto = (box: HTMLElement, value: string) => {
  const field = box as HTMLTextAreaElement;
  field.focus();
  fireEvent.change(field, { target: { value } });
  field.setSelectionRange(value.length, value.length);
  fireEvent.change(field, { target: { value } });
};

it('en una nota, @ y Enter mencionan sin guardar, y al guardar lleva la ficha', async () => {
  const { resetMentionMembers } = await import('@/lib/notes/mention-members');
  resetMentionMembers();
  const media = phoneScreen();
  const fetchMock = vi.fn(async () =>
    Response.json({ members: mentionMembers })
  );
  vi.stubGlobal('fetch', fetchMock);
  const onSaveNote = vi
    .fn<(text: string) => Promise<boolean>>()
    .mockResolvedValue(true);
  try {
    render(
      <MessageComposer {...props} onSaveNote={onSaveNote} mentionScope="u:a" />
    );
    fireEvent.click(screen.getByRole('button', { name: 'internalNote' }));
    const input = screen.getByRole('textbox');
    typeInto(input, '@an');
    await act(async () => {});
    await act(async () => fireEvent.keyDown(input, { key: 'Enter' }));
    expect(onSaveNote).not.toHaveBeenCalled();
    expect(input).toHaveValue('@Ana Pérez ');
    await act(async () => fireEvent.keyDown(input, { key: 'Enter' }));
    expect(onSaveNote).toHaveBeenCalledOnce();
    expect(onSaveNote.mock.calls[0][0]).toContain('@[Ana Pérez](user:');
  } finally {
    media.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('fuera del modo nota no hay menú @ y Enter envía el mensaje tal cual', async () => {
  const fetchMock = vi.fn<typeof fetch>(async () =>
    Response.json({ members: mentionMembers })
  );
  vi.stubGlobal('fetch', fetchMock);
  const onSend = vi.fn();
  try {
    render(<MessageComposer {...props} onSend={onSend} mentionScope="u:a" />);
    const input = screen.getByRole('textbox');
    typeInto(input, '@an');
    await act(async () => {});
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/api/mentions/members')
      )
    ).toBe(false);
    await act(async () => fireEvent.keyDown(input, { key: 'Enter' }));
    expect(onSend).toHaveBeenCalledWith('@an', undefined);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('sin onOpenQuote no aparece la entrada de cotización', async () => {
  render(<MessageComposer {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'moreActions' }));
  await screen.findByRole('menuitem', { name: 'interactiveMessage' });
  expect(screen.queryByRole('menuitem', { name: 'quote' })).toBeNull();
});

it('con onOpenQuote, el menú «+» la ofrece y pulsarla la llama', async () => {
  const onOpenQuote = vi.fn();
  render(<MessageComposer {...props} onOpenQuote={onOpenQuote} />);
  fireEvent.click(screen.getByRole('button', { name: 'moreActions' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'quote' }));
  expect(onOpenQuote).toHaveBeenCalledOnce();
});

it('con onOpenQuote, la hoja de acciones la ofrece aunque la ventana esté cerrada', async () => {
  const media = vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: true,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList
  );
  const onOpenQuote = vi.fn();
  render(
    <MessageComposer {...props} sessionExpired onOpenQuote={onOpenQuote} />
  );
  fireEvent.click(screen.getByRole('button', { name: 'moreActions' }));
  const item = await screen.findByRole('menuitem', { name: 'quote' });
  expect(item).not.toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(item);
  expect(onOpenQuote).toHaveBeenCalledOnce();
  media.mockRestore();
});

it('muestra el adjunto con sesión y envía la dirección guardada', async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://files.test');
  const publicUrl =
    'https://files.test/storage/v1/object/public/chat-media/account-a/1-foto.png';
  mocks.upload.mockResolvedValueOnce({
    publicUrl,
    path: 'account-a/1-foto.png',
  });
  const onSendMedia = vi.fn();
  const view = render(<MessageComposer {...props} onSendMedia={onSendMedia} />);
  await act(async () =>
    fireEvent.change(view.container.querySelector('input[type="file"]')!, {
      target: {
        files: [new File(['image'], 'foto.png', { type: 'image/png' })],
      },
    })
  );
  expect(screen.getByRole('img', { name: 'foto.png' })).toHaveAttribute(
    'src',
    '/api/media/chat-media/account-a/1-foto.png'
  );
  fireEvent.click(screen.getByRole('button', { name: 'send' }));
  expect(onSendMedia).toHaveBeenCalledWith(
    expect.objectContaining({ mediaUrl: publicUrl })
  );
  vi.unstubAllEnvs();
});
