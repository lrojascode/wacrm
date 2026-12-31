/* eslint-disable @next/next/no-img-element -- Satori dibuja <img> con data URI. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ImageResponse } from 'next/og';
import type { CSSProperties, ReactElement, ReactNode } from 'react';

import {
  COLUMNS,
  CUSTOMER_H,
  DETAIL_LINE_H,
  FOOTER_GAP,
  FOOTER_LINE_H,
  HEADER_H,
  imageHeight,
  MINI_HEADER_H,
  NAME_LINE_H,
  NAME_WIDTH,
  NOTE_GAP,
  NOTE_HEAD_H,
  NOTE_LINE_H,
  PAD,
  PAGE_LABEL_H,
  paginate,
  PAYMENT_COL_GAP,
  PAYMENT_HEAD_H,
  PAYMENT_LINE_H,
  PAYMENT_TITLE_H,
  PAYMENT_WIDTH,
  paymentColumnWidth,
  paymentHeight,
  TABLE_HEAD_H,
  TOTAL_INFO_H,
  TOTAL_MAIN_H,
  TOTAL_ROW_H,
  TOTALS_GAP,
  W,
  type QuoteDocument,
} from './document';
import { PDF_PAGE_PX } from './limits';
import { fitsWidth } from './text-width';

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
const STRIPE = '#EDEDED';
const DARK = '#0A0A0A';
const TOTAL_BG = '#E8E8E8';

/** Colores de la cabecera según sea oscura o clara. */
function headerColors(doc: QuoteDocument) {
  return doc.headerDark
    ? { bg: DARK, ink: '#FFFFFF', muted: '#D1D5DB' }
    : { bg: '#F3F4F6', ink: INK, muted: MUTED };
}

type Scale = (n: number) => number;

interface TextProps {
  u: Scale;
  size: number;
  children: string;
  width?: number;
  /** Ancho disponible cuando el texto no fija el suyo. */
  room?: number;
  weight?: 400 | 700;
  color?: string;
  align?: 'left' | 'right' | 'center';
  upper?: boolean;
  line?: number;
  style?: CSSProperties;
}

/**
 * Un renglón: ancho fijo, sin ajuste de línea (los renglones ya vienen
 * partidos). Solo se recorta el que no cabe: cada recorte es una máscara del
 * tamaño de la página, y pintarla cuesta más que el propio texto.
 */
function Text({
  u,
  size,
  children,
  width,
  room = width,
  weight = 400,
  color = INK,
  align = 'left',
  upper = false,
  line,
  style,
}: TextProps) {
  const fits =
    room !== undefined &&
    fitsWidth(
      upper ? children.toUpperCase() : children,
      u(room),
      u(size),
      weight
    );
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
        ...(fits ? {} : { overflow: 'hidden' }),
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
  const pad = u(12);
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
      <Text
        u={u}
        size={18}
        weight={700}
        color="#FFFFFF"
        upper
        room={width - 12}
      >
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
        borderRadius: u(10),
        backgroundColor: doc.headerDark ? DARK : doc.accent,
      }}
    >
      {cell(doc.columns.index, COLUMNS.index)}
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
  const pad = u(12);
  const amountSize = line.total.length > 14 ? 17 : 22;
  const right = (width: number, children: ReactNode) => (
    <div
      style={{
        display: 'flex',
        width: u(width),
        paddingRight: pad,
        justifyContent: 'flex-end',
      }}
    >
      {children}
    </div>
  );
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        height: u(line.height),
        backgroundColor: index % 2 === 1 ? STRIPE : '#FFFFFF',
      }}
    >
      <div
        style={{ display: 'flex', width: u(COLUMNS.index), paddingLeft: pad }}
      >
        <Text u={u} size={20} color={MUTED} room={COLUMNS.index - 12}>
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
            line={NAME_LINE_H}
            width={NAME_WIDTH}
          >
            {name}
          </Text>
        ))}
        {line.detail ? (
          <Text
            u={u}
            size={18}
            color={MUTED}
            line={DETAIL_LINE_H}
            width={NAME_WIDTH}
          >
            {line.detail}
          </Text>
        ) : null}
      </div>
      {right(
        COLUMNS.quantity,
        <Text u={u} size={22} room={COLUMNS.quantity - 12}>
          {line.quantity}
        </Text>
      )}
      {right(
        COLUMNS.unitPrice,
        <Text u={u} size={22} room={COLUMNS.unitPrice - 12}>
          {line.unitPrice}
        </Text>
      )}
      {right(
        COLUMNS.amount,
        <Text u={u} size={amountSize} weight={700} room={COLUMNS.amount - 12}>
          {line.total}
        </Text>
      )}
    </div>
  );
}

const LOGO_BOX = { width: 440, height: 150 };

function Header({ doc, u }: { doc: QuoteDocument; u: Scale }) {
  const colors = headerColors(doc);
  const logo = doc.logo;
  const fit = logo
    ? Math.min(LOGO_BOX.width / logo.width, LOGO_BOX.height / logo.height)
    : 0;
  const logoW = logo ? Math.round(logo.width * fit) : 0;
  const logoH = logo ? Math.round(logo.height * fit) : 0;
  const inner = 40;
  const leftW = 540;
  const rightW = W - 2 * PAD - 2 * inner - leftW;
  // Con logo, el nombre ya va en él: debajo solo caben dos renglones de datos.
  const details = logo ? doc.businessDetails.slice(0, 2) : doc.businessDetails;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        height: u(HEADER_H),
        paddingLeft: u(inner),
        paddingRight: u(inner),
        backgroundColor: colors.bg,
        borderTopLeftRadius: u(44),
        borderTopRightRadius: u(44),
      }}
    >
      <div style={col(u, leftW, { justifyContent: 'center' })}>
        {logo ? (
          <img
            src={logo.dataUri}
            width={u(logoW)}
            height={u(logoH)}
            alt=""
            style={{ marginBottom: details.length ? u(10) : 0 }}
          />
        ) : (
          <Text u={u} size={34} weight={700} color={colors.ink} width={leftW}>
            {doc.businessName}
          </Text>
        )}
        {details.map((text, i) => (
          <Text
            key={i}
            u={u}
            size={18}
            color={colors.muted}
            line={24}
            width={leftW}
          >
            {text}
          </Text>
        ))}
      </div>
      <div style={col(u, rightW, { justifyContent: 'center' })}>
        <Text
          u={u}
          size={44}
          weight={700}
          color={doc.accent}
          upper
          width={rightW}
          line={54}
        >
          {doc.title}
        </Text>
        <Text
          u={u}
          size={26}
          weight={700}
          color={colors.ink}
          width={rightW}
          line={36}
        >
          {doc.numberText}
        </Text>
        <Text u={u} size={21} color={colors.muted} line={30} width={rightW}>
          {doc.dateText}
        </Text>
        <Text u={u} size={21} color={colors.muted} line={30} width={rightW}>
          {doc.validText}
        </Text>
      </div>
    </div>
  );
}

const SELLER_X = 600;

function Customer({ doc, u }: { doc: QuoteDocument; u: Scale }) {
  const hasSeller = doc.sellerName !== '';
  const customerWidth = hasSeller ? SELLER_X - 24 : W - 2 * PAD;
  const sellerWidth = W - 2 * PAD - SELLER_X;
  const person = (label: string, name: string, width: number) => (
    <div style={col(u, width)}>
      <Text u={u} size={20} color={MUTED} width={width} line={28}>
        {`${label}:`}
      </Text>
      <Text u={u} size={25} weight={700} width={width} line={32}>
        {name}
      </Text>
    </div>
  );
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        height: u(CUSTOMER_H),
        paddingLeft: u(12),
      }}
    >
      {person(doc.customerLabel, doc.customerName, customerWidth - 12)}
      {hasSeller ? person(doc.sellerLabel, doc.sellerName, sellerWidth) : null}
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
        width: u(480),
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
              paddingLeft: u(main ? 32 : 12),
              paddingRight: u(main ? 28 : 12),
              borderRadius: main ? u(28) : 0,
              backgroundColor: main ? TOTAL_BG : '#FFFFFF',
            }}
          >
            <Text
              u={u}
              size={main ? 20 : info ? 18 : 22}
              weight={main ? 700 : 400}
              color={main ? INK : MUTED}
              upper={main}
            >
              {row.label}
            </Text>
            <Text
              u={u}
              size={main ? 32 : info ? 18 : 22}
              weight={main ? 700 : 400}
              color={info ? MUTED : INK}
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
        paddingLeft: u(12),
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
        <Text
          key={i}
          u={u}
          size={20}
          line={NOTE_LINE_H}
          width={W - 2 * PAD - 12}
        >
          {text}
        </Text>
      ))}
    </div>
  );
}

/** Pie: título, columnas con los datos de pago y el texto final. */
function Payment({
  doc,
  u,
  style,
}: {
  doc: QuoteDocument;
  u: Scale;
  style?: CSSProperties;
}) {
  const height = paymentHeight(doc);
  if (height === 0) return null;
  const { title, blocks } = doc.payment;
  const inner = PAYMENT_WIDTH;
  const colW = paymentColumnWidth(blocks.length);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        height: u(height),
        paddingLeft: u(12),
        ...style,
      }}
    >
      {title ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            height: u(PAYMENT_TITLE_H),
          }}
        >
          <Text u={u} size={24} weight={700} upper width={inner}>
            {title}
          </Text>
        </div>
      ) : null}
      {blocks.length ? (
        <div style={{ display: 'flex', flexDirection: 'row' }}>
          {blocks.map((block, i) => (
            <div
              key={i}
              style={col(u, colW, {
                marginLeft: i === 0 ? 0 : u(PAYMENT_COL_GAP),
              })}
            >
              <Text
                u={u}
                size={15}
                weight={700}
                upper
                line={PAYMENT_HEAD_H}
                width={colW}
              >
                {block.title}
              </Text>
              {block.lines.map((text, k) => (
                <Text
                  key={k}
                  u={u}
                  size={15}
                  weight={700}
                  line={PAYMENT_LINE_H}
                  width={colW}
                >
                  {text}
                </Text>
              ))}
            </div>
          ))}
        </div>
      ) : null}
      {doc.footer.length ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            marginTop: u(FOOTER_GAP),
          }}
        >
          {doc.footer.map((text, i) => (
            <Text
              key={i}
              u={u}
              size={15}
              color={INK}
              line={FOOTER_LINE_H}
              width={inner}
            >
              {text}
            </Text>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function MiniHeader({ doc, u }: { doc: QuoteDocument; u: Scale }) {
  const colors = headerColors(doc);
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        height: u(MINI_HEADER_H - 12),
        marginBottom: u(12),
        paddingLeft: u(20),
        paddingRight: u(20),
        borderRadius: u(12),
        backgroundColor: colors.bg,
      }}
    >
      <Text u={u} size={20} weight={700} color={colors.ink} width={480}>
        {doc.businessName}
      </Text>
      <Text u={u} size={20} color={colors.ink} width={440} align="right">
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
  const body: ReactNode[] = first
    ? [<Header key="h" doc={doc} u={u} />, <Customer key="c" doc={doc} u={u} />]
    : [<MiniHeader key="m" doc={doc} u={u} />];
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
          fila y la nota quedaba al lado de los totales. El pie va abajo del
          todo: la hoja tiene al menos el alto de un A4. */}
      {last
        ? [
            <Totals key="totals" doc={doc} u={u} />,
            <Note key="note" doc={doc} u={u} />,
            <Payment
              key="payment"
              doc={doc}
              u={u}
              style={{
                position: 'absolute',
                left: u(PAD),
                bottom: u(PAD + (isPdf ? PAGE_LABEL_H : 0)),
                width: u(W - 2 * PAD),
              }}
            />,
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

/** Las páginas del documento, listas para pintarse, con su tamaño en píxeles. */
export function quotePages(doc: QuoteDocument): {
  elements: ReactNode[];
  width: number;
  height: number;
} {
  const isPdf = doc.format === 'pdf';
  const scale = isPdf ? PDF_PAGE_PX.width / W : 1;
  const width = isPdf ? PDF_PAGE_PX.width : W;
  const height = isPdf ? PDF_PAGE_PX.height : imageHeight(doc);
  const pages = paginate(doc);
  return {
    width,
    height,
    elements: pages.map((lineIndexes, i) => (
      <QuotePage
        key={i}
        doc={doc}
        lineIndexes={lineIndexes}
        page={i + 1}
        pages={pages.length}
        scale={scale}
        width={width}
        height={height}
      />
    )),
  };
}

/** Un PNG por página. En formato image, exactamente uno. */
export async function renderQuotePages(
  doc: QuoteDocument,
  options?: { fonts?: NonNullable<FontOptions> }
): Promise<Buffer[]> {
  const fonts = options?.fonts ?? (await loadFonts());
  const { elements, width, height } = quotePages(doc);
  const out: Buffer[] = [];
  // En serie: la memoria no se multiplica por el número de páginas.
  for (const element of elements) {
    const response = new ImageResponse(element as ReactElement, {
      width,
      height,
      fonts,
    });
    out.push(Buffer.from(await response.arrayBuffer()));
  }
  return out;
}
