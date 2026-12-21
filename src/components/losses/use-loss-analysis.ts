'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type {
  LossAnalysisSettings,
  LossAnalysisStatus,
  LossAnalysisView,
} from '@/lib/reports/loss-analysis';
import type { Period } from '@/lib/reports/loss-period';

const ANALYSIS = '/api/reports/losses/analysis';
const POLL_MS = 3000;

const running = (view: LossAnalysisView | null | undefined) =>
  view?.run.status === 'queued' || view?.run.status === 'running';

/** Código de error de las rutas del análisis; nulo si no vino uno. */
async function codeOf(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { code?: unknown };
    return typeof body.code === 'string' ? body.code : null;
  } catch {
    return null;
  }
}

export interface LossAnalysis {
  /** Nulo mientras carga. */
  status: LossAnalysisStatus | null;
  /** No se pudo leer el estado. */
  failed: boolean;
  /** Hay una petición de arranque, parada o guardado en curso. */
  busy: boolean;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  save: (settings: LossAnalysisSettings) => Promise<boolean>;
  reload: () => void;
}

type Loaded = {
  key: string;
  status: LossAnalysisStatus | null;
  failed: boolean;
};

export function useLossAnalysis(
  period: Period,
  pipelineId: string | null
): LossAnalysis {
  const t = useTranslations('Pipelines.losses');
  const params = new URLSearchParams({ from: period.from, to: period.to });
  if (pipelineId) params.set('pipeline', pipelineId);
  const key = params.toString();

  const [loaded, setLoaded] = useState<Loaded>({
    key,
    status: null,
    failed: false,
  });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // Un identificador por intento visible: se crea al pintar, no al pulsar. Un
  // doble clic o un reintento tras un fallo de red repiten el mismo.
  const [request, setRequest] = useState({ key, id: crypto.randomUUID() });
  if (request.key !== key) setRequest({ key, id: crypto.randomUUID() });

  const mine = loaded.key === key ? loaded : null;
  const status = mine?.status ?? null;
  const failed = mine?.failed ?? false;

  const patch = useCallback(
    (change: (current: LossAnalysisStatus) => LossAnalysisStatus) =>
      setLoaded((current) =>
        current.key === key && current.status
          ? { ...current, status: change(current.status) }
          : current
      ),
    [key]
  );

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`${ANALYSIS}?${key}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setLoaded((current) => ({
            key,
            status: current.key === key ? current.status : null,
            failed: true,
          }));
          return;
        }
        const next = (await response.json()) as LossAnalysisStatus;
        if (controller.signal.aborted) return;
        setLoaded({ key, status: next, failed: false });
      } catch {
        if (controller.signal.aborted) return;
        setLoaded((current) => ({
          key,
          status: current.key === key ? current.status : null,
          failed: true,
        }));
      }
    })();
    return () => controller.abort();
  }, [key, attempt]);

  const reload = useCallback(() => {
    setLoaded((current) =>
      current.key === key && current.failed
        ? { key, status: null, failed: false }
        : current
    );
    setAttempt((n) => n + 1);
  }, [key]);

  // Sondeo mientras el análisis corre; solo con la pestaña a la vista.
  const runId = running(status?.run) ? (status?.run?.run.id ?? null) : null;
  useEffect(() => {
    if (!runId) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    let current = true;
    const tick = async () => {
      try {
        const response = await fetch(`${ANALYSIS}/${runId}`, {
          cache: 'no-store',
        });
        if (!current || !response.ok) return;
        const view = (await response.json()) as LossAnalysisView;
        if (!current) return;
        patch((last) => ({ ...last, run: view }));
        // Terminó: se vuelve a leer el estado (topes, análisis en marcha).
        if (!running(view)) setAttempt((n) => n + 1);
      } catch {
        // El siguiente turno lo reintenta.
      }
    };
    const begin = () => {
      if (timer === null) timer = setInterval(() => void tick(), POLL_MS);
    };
    const end = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void tick();
        begin();
      } else end();
    };
    if (document.visibilityState === 'visible') begin();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      current = false;
      end();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [runId, patch]);

  const work = useCallback(async (job: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await job();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const start = useCallback(
    () =>
      work(async () => {
        try {
          const response = await fetch(ANALYSIS, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              request_id: request.id,
              from: period.from,
              to: period.to,
              pipeline_id: pipelineId,
            }),
          });
          if (response.status === 201) {
            const view = (await response.json()) as LossAnalysisView;
            setRequest({ key, id: crypto.randomUUID() });
            patch((last) => ({
              ...last,
              run: view,
              active_run_id: view.run.id,
            }));
            return;
          }
          const code = await codeOf(response);
          if (response.status === 429) toast.error(t('ai.tooMany'));
          else if (code === 'already_running') {
            toast.error(t('ai.otherRunning'));
            reload();
          } else if (code === 'nothing_to_read') {
            toast.info(t('ai.nothing'));
            reload();
          } else if (code === 'ai_not_ready' || code === 'disabled') reload();
          else toast.error(t('ai.startFailed'));
        } catch {
          toast.error(t('ai.startFailed'));
        }
      }),
    [
      work,
      request.id,
      period.from,
      period.to,
      pipelineId,
      key,
      patch,
      reload,
      t,
    ]
  );

  const runIdNow = status?.run?.run.id ?? null;
  const stop = useCallback(
    () =>
      work(async () => {
        if (!runIdNow) return;
        try {
          const response = await fetch(`${ANALYSIS}/${runIdNow}`, {
            method: 'DELETE',
          });
          if (!response.ok) {
            reload();
            return;
          }
          const view = (await response.json()) as LossAnalysisView;
          patch((last) => ({
            ...last,
            run: view,
            active_run_id: running(view) ? last.active_run_id : null,
          }));
        } catch {
          reload();
        }
      }),
    [work, runIdNow, patch, reload]
  );

  const save = useCallback(
    async (settings: LossAnalysisSettings) => {
      let saved = false;
      await work(async () => {
        try {
          const response = await fetch(`${ANALYSIS}/settings`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(settings),
          });
          if (response.ok) {
            saved = true;
            toast.success(t('ai.settings.saved'));
            reload();
            return;
          }
        } catch {
          // Cae al aviso de abajo.
        }
        toast.error(t('ai.settings.saveFailed'));
      });
      return saved;
    },
    [work, reload, t]
  );

  return { status, failed, busy, start, stop, save, reload };
}
