import { NextResponse } from 'next/server';

export function quickReplyWriteError({
  code,
  message,
}: {
  code: string;
  message: string;
}) {
  if (code === 'P0001' && message === 'quick_reply_limit') {
    return NextResponse.json(
      { error: 'Quick reply limit reached', code: 'quick_reply_limit' },
      { status: 409 }
    );
  }
  if (code === '23505') {
    return NextResponse.json(
      { error: 'Shortcut already in use', code: 'shortcut_taken' },
      { status: 409 }
    );
  }
  if (code === '23514' && message.includes('attachment')) {
    return NextResponse.json(
      { error: 'attachment is invalid', code: 'invalid_attachment' },
      { status: 400 }
    );
  }
  if (code === '23514') {
    return NextResponse.json(
      { error: 'shortcut is invalid', code: 'invalid_shortcut' },
      { status: 400 }
    );
  }
  return NextResponse.json(
    { error: 'Failed to save quick reply' },
    { status: 500 }
  );
}

/** A rule the request breaks, as the 400 the settings screen reads. */
export function quickReplyInputError(input: {
  code: string;
  error: string;
  variables?: string[];
}) {
  return NextResponse.json(
    { error: input.error, code: input.code, variables: input.variables },
    { status: 400 }
  );
}
