/* eslint-disable @next/next/no-img-element -- Satori dibuja <img> con data URI. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ImageResponse } from 'next/og';
import type { CSSProperties, ReactNode } from 'react';

import {
  COLUMNS,
  CUSTOMER_H,
  FOOTER_GAP,
  FOOTER_LINE_H,
  HEADER_H,
  imageHeight,
  MINI_HEADER_H,
  NOTE_GAP,
  NOTE_HEAD_H,
  NOTE_LINE_H,
  PAD,
  PAGE_LABEL_H,
  paginate,
  ROW_H,
  RULE_H,
  TABLE_HEAD_H,
  TOTAL_INFO_H,
  TOTAL_MAIN_H,
  TOTAL_ROW_H,
  TOTALS_GAP,
  W,
  type QuoteDocument,
} from './document';
import { PDF_PAGE_PX } from './limits';

type FontOptions = NonNullable<
  ConstructorParameters<typeof ImageResponse>[1]
>['fonts'];

let fontsPromise: Promise<NonNullable<FontOptions>> | null = null;

/** Inter en regular (400) y semibold (declarada 700). Se lee una vez por proceso. */
export function loadFonts(): Promise<NonNullable<FontOptions>> {
  fontsPromise ??= (async () => {
    const dir = join(process.cwd(), 'public/fonts/quotes');
    const [regular, semibold] = await Promise.all([
      readFile(join(dir, 'Inter-Regular.ttf')),
      readFile(join(dir, 'Inter-SemiBold.ttf')),
    ]);
    return [
      { name: 'Inter', data: regular, weight: 400, style: 'normal' },
      { name: 'Inter', data: semibold, weight: 700, style: 'normal' },
    ] as NonNullable<FontOptions>;
  })().catch((error) => {
    fontsPromise = null;
    throw error;
  });
  return fontsPromise;
}

const INK = '#111827';
const MUTED = '#6B7280';
const BORDER = '#E5E7EB';
const STRIPE = '#F9FAFB';

type Scale = (n: number) => number;

interface TextProps {
  u: Scale;
  size: number;
  children: string;
  width?: number;
  weight?: 400 | 700;
  color?: string;
  align?: 'left' | 'right' | 'center';
  upper?: boolean;
  line?: number;
  style?: CSSProperties;
}

/** Un renglón: ancho fijo, sin ajuste de línea (los renglones ya vienen partidos). */
function Text({
  u,
  size,
  children,
  width,
  weight = 400,
  color = INK,
  align = 'left',
  upper = false,
  line,
  style,
}: TextProps) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent:
          align === 'right'
            ? 'flex-end'
            : align === 'center'
              ? 'center'
              : 'flex-start',
        fontSize: u(size),
        lineHeight: line ? `${u(line)}px` : undefined,
        fontFamily: 'Inter',
        fontWeight: weight,
        color,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        ...(width ? { width: u(width) } : {}),
        ...(upper ? { textTransform: 'uppercase' } : {}),
        ...style,
      }}
    >
      {children}
    </div>
  );
}

const col = (
  u: Scale,
  width: number,
  extra: CSSProperties = {}
): CSSProperties => ({
  display: 'flex',
  flexDirection: 'column',
  width: u(width),
  ...extra,
});

function TableHead({ doc, u }: { doc: QuoteDocument; u: Scale }) {
  const pad = u(10);
  const cell = (
    label: string,
    width: number,
    align: 'left' | 'right' = 'left'
  ) => (
    <div
      style={{
        display: 'flex',
        width: u(width),
        paddingLeft: align === 'left' ? pad : 0,
        paddingRight: align === 'right' ? pad : 0,
        justifyContent: align === 'right' ? 'flex-end' : 'flex-start',
      }}
    >
      <Text u={u} size={18} weight={700} color="#FFFFFF" upper>
        {label}
      </Text>
    </div>
  );
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        height: u(TABLE_HEAD_H),
        backgroundColor: doc.accent,
      }}
    >
      {cell('#', COLUMNS.index)}
      {cell(doc.columns.item, COLUMNS.name)}
      {cell(doc.columns.quantity, COLUMNS.quantity, 'right')}
      {cell(doc.columns.unitPrice, COLUMNS.unitPrice, 'right')}
      {cell(doc.columns.amount, COLUMNS.amount, 'right')}
    </div>
  );
}

function Row({
  doc,
  index,
  u,
}: {
  doc: QuoteDocument;
  index: number;
  u: Scale;
}) {
  const line = doc.lines[index];
  const pad = u(10);
  const amountSize = line.total.length > 14 ? 17 : 22;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        height: u(ROW_H),
        backgroundColor: index % 2 === 1 ? STRIPE : '#FFFFFF',
      }}
    >
      <div
        style={{ display: 'flex', width: u(COLUMNS.index), paddingLeft: pad }}
      >
        <Text u={u} size={20} color={MUTED}>
          {line.index}
        </Text>
      </div>
      <div style={col(u, COLUMNS.name, { paddingLeft: pad })}>
        {line.nameLines.map((name, i) => (
          <Text
            key={i}
            u={u}
            size={22}
            weight={700}
            line={28}
            width={COLUMNS.name - 10}
          >
            {name}
          </Text>
        ))}
        {line.detail ? (
          <Text
            u={u}
            size={18}
            color={MUTED}
            line={24}
            width={COLUMNS.name - 10}
          >
            {line.detail}
          </Text>
        ) : null}
      </div>
      <div
        style={{
          display: 'flex',
          width: u(COLUMNS.quantity),
          paddingRight: pad,
          justifyContent: 'flex-end',
        }}
      >
        <Text u={u} size={22}>
          {line.quantity}
        </Text>
      </div>
      <div
        style={{
          display: 'flex',
          width: u(COLUMNS.unitPrice),
          paddingRight: pad,
          justifyContent: 'flex-end',
        }}
      >
        <Text u={u} size={22}>
          {line.unitPrice}
        </Text>
      </div>
      <div
        style={{
          display: 'flex',
          width: u(COLUMNS.amount),
          paddingRight: pad,
          justifyContent: 'flex-end',
        }}
      >
        <Text u={u} size={amountSize} weight={700}>
          {line.total}
        </Text>
      </div>
    </div>
  );
}

function Header({ doc, u }: { doc: QuoteDocument; u: Scale }) {
  const logo = doc.logo;
  const logoH = logo ? Math.min(96, logo.height) : 0;
  const logoW = logo ? Math.round((logo.width * logoH) / logo.height) : 0;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        justifyContent: 'space-between',
        height: u(HEADER_H),
        overflow: 'hidden',
      }}
    >
      <div style={col(u, 560)}>
        {logo ? (
          <img
            src={logo.dataUri}
            width={u(logoW)}
            height={u(logoH)}
            alt=""
            style={{ marginBottom: u(8) }}
          />
        ) : null}
        <Text u={u} size={30} weight={700} width={560}>
          {doc.businessName}
        </Text>
        {doc.businessDetails.map((text, i) => (
          <Text key={i} u={u} size={20} color={MUTED} line={26} width={560}>
            {text}
          </Text>
        ))}
      </div>
      <div style={col(u, 400, { alignItems: 'flex-end' })}>
        <Text
          u={u}
          size={34}
          weight={700}
          color={doc.accent}
          upper
          width={400}
          align="right"
        >
          {doc.title}
        </Text>
        <Text u={u} size={24} weight={700} width={400} align="right">
          {doc.numberText}
        </Text>
        <Text u={u} size={20} color={MUTED} line={28} width={400} align="right">
          {doc.dateText}
        </Text>
        <Text u={u} size={20} color={MUTED} line={28} width={400} align="right">
          {doc.validText}
        </Text>
      </div>
    </div>
  );
}

function Customer({ doc, u }: { doc: QuoteDocument; u: Scale }) {
  const hasSeller = doc.sellerName !== '';
  const customerWidth = W - 2 * PAD - (hasSeller ? 360 + 24 : 0);
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        justifyContent: 'space-between',
        height: u(CUSTOMER_H),
        overflow: 'hidden',
      }}
    >
      <div style={col(u, customerWidth)}>
        <Text u={u} size={18} color={MUTED} upper width={customerWidth}>
          {doc.customerLabel}
        </Text>
        <Text u={u} size={26} weight={700} width={customerWidth}>
          {doc.customerName}
        </Text>
      </div>
      {hasSeller ? (
        <div style={col(u, 360, { alignItems: 'flex-end' })}>
          <Text u={u} size={18} color={MUTED} upper width={360} align="right">
            {doc.sellerLabel}
          </Text>
          <Text u={u} size={22} weight={700} width={360} align="right">
            {doc.sellerName}
          </Text>
        </div>
      ) : null}
    </div>
  );
}

function Totals({ doc, u }: { doc: QuoteDocument; u: Scale }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignSelf: 'flex-end',
        width: u(420),
        marginTop: u(TOTALS_GAP),
      }}
    >
      {doc.totals.map((row, i) => {
        const main = row.kind === 'total';
        const info = row.kind === 'info';
        const height = main ? TOTAL_MAIN_H : info ? TOTAL_INFO_H : TOTAL_ROW_H;
        return (
          <div
            key={i}
            style={{
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              height: u(height),
              paddingLeft: main ? u(12) : 0,
              paddingRight: main ? u(12) : 0,
              backgroundColor: main ? '#F3F4F6' : '#FFFFFF',
            }}
          >
            <Text
              u={u}
              size={main ? 24 : info ? 18 : 22}
              weight={main ? 700 : 400}
              color={main ? INK : MUTED}
            >
              {row.label}
            </Text>
            <Text
              u={u}
              size={main ? 30 : info ? 18 : 22}
              weight={main ? 700 : 400}
              color={main ? doc.accent : info ? MUTED : INK}
            >
              {row.value}
            </Text>
          </div>
        );
      })}
    </div>
  );
}

function Note({ doc, u }: { doc: QuoteDocument; u: Scale }) {
  if (doc.note.length === 0) return null;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        paddingBottom: u(NOTE_GAP),
      }}
    >
      <div
        style={{
          display: 'flex',
          height: u(NOTE_HEAD_H),
          alignItems: 'flex-end',
          paddingBottom: u(6),
        }}
      >
        <Text u={u} size={18} color={MUTED} upper>
          {doc.noteLabel}
        </Text>
      </div>
      {doc.note.map((text, i) => (
        <Text key={i} u={u} size={20} line={NOTE_LINE_H} width={W - 2 * PAD}>
          {text}
        </Text>
      ))}
    </div>
  );
}

function Footer({
  doc,
  u,
  style,
}: {
  doc: QuoteDocument;
  u: Scale;
  style?: CSSProperties;
}) {
  if (doc.footer.length === 0) return null;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        marginTop: u(FOOTER_GAP),
        borderTop: `1px solid ${BORDER}`,
        ...style,
      }}
    >
      {doc.footer.map((text, i) => (
        <Text
          key={i}
          u={u}
          size={18}
          color={MUTED}
          line={FOOTER_LINE_H}
          align="center"
          width={W - 2 * PAD}
        >
          {text}
        </Text>
      ))}
    </div>
  );
}

function MiniHeader({ doc, u }: { doc: QuoteDocument; u: Scale }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        height: u(MINI_HEADER_H),
      }}
    >
      <Text u={u} size={20} weight={700} width={500}>
        {doc.businessName}
      </Text>
      <Text u={u} size={20} width={460} align="right">
        {`${doc.title} ${doc.numberText}`}
      </Text>
    </div>
  );
}

function QuotePage({
  doc,
  lineIndexes,
  page,
  pages,
  scale,
  width,
  height,
}: {
  doc: QuoteDocument;
  lineIndexes: number[];
  page: number;
  pages: number;
  scale: number;
  width: number;
  height: number;
}) {
  const u: Scale = (n) => Math.round(n * scale);
  const isPdf = doc.format === 'pdf';
  const first = page === 1;
  const last = page === pages;
  const pageLabel = doc.pageLabel
    .replace('{page}', String(page))
    .replace('{pages}', String(pages));
  const body: ReactNode[] = [];
  if (first) {
    body.push(
      <Header key="h" doc={doc} u={u} />,
      <div
        key="r"
        style={{ display: 'flex', height: u(RULE_H), paddingBottom: u(16) }}
      >
        <div
          style={{
            display: 'flex',
            width: '100%',
            height: u(4),
            backgroundColor: doc.accent,
          }}
        />
      </div>,
      <Customer key="c" doc={doc} u={u} />
    );
  } else {
    body.push(<MiniHeader key="m" doc={doc} u={u} />);
  }
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        width,
        height,
        padding: u(PAD),
        backgroundColor: '#FFFFFF',
        color: INK,
      }}
    >
      {body}
      <TableHead doc={doc} u={u} />
      {lineIndexes.map((i) => (
        <Row key={i} doc={doc} index={i} u={u} />
      ))}
      {/* Lista con claves y no fragmento: Satori pinta un fragmento como una
          fila y la nota quedaba al lado de los totales. */}
      {last
        ? [
            <Totals key="totals" doc={doc} u={u} />,
            <Note key="note" doc={doc} u={u} />,
            isPdf ? (
              <Footer
                key="footer"
                doc={doc}
                u={u}
                style={{
                  position: 'absolute',
                  left: u(PAD),
                  bottom: u(PAD + PAGE_LABEL_H),
                  marginTop: 0,
                  width: u(W - 2 * PAD),
                }}
              />
            ) : (
              <Footer key="footer" doc={doc} u={u} />
            ),
          ]
        : null}
      {isPdf ? (
        <div
          style={{
            display: 'flex',
            position: 'absolute',
            right: u(PAD),
            bottom: u(PAD),
            height: u(PAGE_LABEL_H),
          }}
        >
          <Text u={u} size={16} color={MUTED}>
            {pageLabel}
          </Text>
        </div>
      ) : null}
    </div>
  );
}

/** Un PNG por página. En formato image, exactamente uno. */
export async function renderQuotePages(
  doc: QuoteDocument,
  options?: { fonts?: NonNullable<FontOptions> }
): Promise<Buffer[]> {
  const fonts = options?.fonts ?? (await loadFonts());
  const isPdf = doc.format === 'pdf';
  const scale = isPdf ? PDF_PAGE_PX.width / W : 1;
  const width = isPdf ? PDF_PAGE_PX.width : W;
  const height = isPdf ? PDF_PAGE_PX.height : imageHeight(doc);
  const pages = paginate(doc);
  const out: Buffer[] = [];
  // En serie: la memoria no se multiplica por el número de páginas.
  for (let i = 0; i < pages.length; i++) {
    const response = new ImageResponse(
      <QuotePage
        doc={doc}
        lineIndexes={pages[i]}
        page={i + 1}
        pages={pages.length}
        scale={scale}
        width={width}
        height={height}
      />,
      { width, height, fonts }
    );
    out.push(Buffer.from(await response.arrayBuffer()));
  }
  return out;
}
