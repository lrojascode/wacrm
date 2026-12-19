import type { Deal, PipelineStage, StageRole } from '@/types';

export function roleStage(stages: readonly PipelineStage[], role: StageRole) {
  return stages.find((stage) => stage.role === role);
}
export function isClosingStage(
  stageId: string,
  stages: readonly PipelineStage[]
) {
  const role = stages.find((stage) => stage.id === stageId)?.role;
  return role === 'won' || role === 'lost';
}
/** La etapa de ganados. En listas guardadas antes de los papeles, la última. */
export function isFinalStage(
  stageId: string,
  stages: PipelineStage[]
): boolean {
  if (stages.some((stage) => stage.role !== undefined))
    return roleStage(stages, 'won')?.id === stageId;
  if (stages.length < 2) return false;
  return (
    stages.reduce((last, stage) =>
      stage.position > last.position ? stage : last
    ).id === stageId
  );
}

/** Neither won nor lost: reaching the last column leaves it to the person. */
export function isOpenDeal(deal: Pick<Deal, 'status'>): boolean {
  return deal.status !== 'won' && deal.status !== 'lost';
}
