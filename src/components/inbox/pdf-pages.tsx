'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  Minus,
  Plus,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { Button } from '@/components/ui/button';

const MIN_ZOOM = 0.75;
const MAX_ZOOM = 2;
const MAX_CANVAS_PIXELS = 16_000_000;

export function PdfPages({
  url,
  onLoadFailed,
}: {
  url: string;
  onLoadFailed?: () => void;
}) {
  const t = useTranslations('Inbox.bubble');
  const pane = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const view = `${page}/${zoom}/${width}`;
  const [drawnView, setDrawnView] = useState<string>();
  const [failedView, setFailedView] = useState<string>();
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let destroy: (() => Promise<void>) | undefined;
    async function read() {
      try {
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        if (!active) return;
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
          import.meta.url
        ).href;

        // Render into our own canvas. No embedded PDF actions or forms run.
        // Keep WebAssembly off so the worker uses the site's existing CSP.
        const task = pdfjs.getDocument({
          url,
          enableXfa: false,
          useWasm: false,
        });
        destroy = () => task.destroy();
        const document = await task.promise;
        if (active) setPdf(document);
      } catch {
        if (active) {
          setLoadFailed(true);
          onLoadFailed?.();
        }
      }
    }
    void read();
    return () => {
      active = false;
      void destroy?.().catch(() => undefined);
    };
  }, [url, onLoadFailed]);

  useEffect(() => {
    if (!pane.current) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(pane.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const target = canvas.current;
    if (!target || !pdf || width <= 0) return;
    let active = true;
    let render: RenderTask | undefined;
    async function draw(document: PDFDocumentProxy, target: HTMLCanvasElement) {
      try {
        const pdfPage = await document.getPage(page);
        if (!active) return;
        const natural = pdfPage.getViewport({ scale: 1 });
        const viewport = pdfPage.getViewport({
          scale: (width / natural.width) * zoom,
        });
        const pixelRatio = Math.min(
          window.devicePixelRatio || 1,
          2,
          Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height))
        );
        target.width = Math.max(1, Math.floor(viewport.width * pixelRatio));
        target.height = Math.max(1, Math.floor(viewport.height * pixelRatio));
        target.style.width = `${viewport.width}px`;
        target.style.height = `${viewport.height}px`;
        render = pdfPage.render({
          canvas: target,
          viewport,
          transform: [pixelRatio, 0, 0, pixelRatio, 0, 0],
        });
        await render.promise;
        if (active) {
          setDrawnView(view);
          setFailedView(undefined);
        }
      } catch {
        if (active) {
          setFailedView(view);
          setDrawnView(undefined);
        }
      }
    }
    void draw(pdf, target);
    return () => {
      active = false;
      render?.cancel();
    };
  }, [pdf, page, width, zoom, view]);

  function goToPage(value: number) {
    setPage(value);
    pane.current?.scrollTo({ top: 0, left: 0 });
  }

  const failed = loadFailed || failedView === view;
  const ready = drawnView === view;
  return (
    <div className="grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto]">
      {/* Rendering toggles the canvas visibility. Reserve the scrollbar
          before drawing so the observed width cannot oscillate. */}
      <div
        ref={pane}
        className="bg-muted/50 min-h-0 min-w-0 [scrollbar-gutter:stable] overflow-x-auto overflow-y-scroll p-2 sm:p-4"
      >
        {failed ? (
          <p
            role="alert"
            className="grid min-h-full place-items-center px-4 text-center"
          >
            {t('pdfFailed')}
          </p>
        ) : !ready ? (
          <p
            role="status"
            className="flex min-h-full items-center justify-center gap-2 px-4"
          >
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            {t('pdfLoading')}
          </p>
        ) : null}
        <canvas
          ref={canvas}
          className={
            ready ? 'mx-auto block max-w-none bg-white shadow-sm' : 'hidden'
          }
          role="img"
          aria-label={t('pdfPage', {
            current: page,
            total: pdf?.numPages ?? 0,
          })}
        />
      </div>
      {pdf && (
        <div className="flex flex-wrap items-center justify-center gap-1 border-t px-2 py-1.5">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('pdfPrevious')}
            disabled={page <= 1}
            onClick={() => goToPage(page - 1)}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <span className="px-1 text-sm tabular-nums" aria-live="polite">
            {t('pdfPage', { current: page, total: pdf.numPages })}
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('pdfNext')}
            disabled={page >= pdf.numPages}
            onClick={() => goToPage(page + 1)}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
          <div className="ml-1 flex items-center border-l pl-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('pdfZoomOut')}
              disabled={zoom <= MIN_ZOOM}
              onClick={() => setZoom(zoom - 0.25)}
            >
              <Minus aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('pdfZoomIn')}
              disabled={zoom >= MAX_ZOOM}
              onClick={() => setZoom(zoom + 0.25)}
            >
              <Plus aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
