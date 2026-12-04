import { ListSkeleton, Skeleton, SkeletonRegion } from '../../components/ui/Skeleton';
import { Panel } from './cards';

/**
 * The dashboard's shape while the clinic loads: the greeting card, the four figures, the
 * calls and free slots, and the calendar, on the same grid the page uses, so nothing moves
 * when the real cards arrive.
 */
export const OverviewSkeleton = () => (
  <SkeletonRegion
    label="Loading the dashboard"
    className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_420px] 2xl:grid-cols-[minmax(0,1fr)_460px]"
  >
    <div className="flex min-w-0 flex-col gap-5">
      <Skeleton className="h-[200px] rounded-card" />

      <div className="grid grid-cols-2 gap-5 lg:grid-cols-4">
        {[0, 1, 2, 3].map((card) => (
          <Panel key={card} className="flex flex-col gap-4 p-5">
            <div className="flex items-start justify-between">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="size-9 rounded-xl" />
            </div>
            <Skeleton className="h-7 w-12" />
            <Skeleton className="h-2.5 w-28" />
          </Panel>
        ))}
      </div>

      <div className="grid gap-5 min-[100rem]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        {[0, 1].map((card) => (
          <Panel key={card} className="flex flex-col gap-5 p-5">
            <div className="flex flex-col gap-2">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-2.5 w-56 max-w-full" />
            </div>
            <ListSkeleton rows={4} />
          </Panel>
        ))}
      </div>
    </div>

    <Panel className="flex flex-col gap-5 p-5">
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-9 w-24 rounded-full" />
      </div>
      <div className="grid grid-cols-7 gap-2">
        {Array.from({ length: 35 }, (_, cell) => (
          <Skeleton key={cell} className="aspect-square rounded-lg" />
        ))}
      </div>
      <ListSkeleton rows={3} className="pt-2" />
    </Panel>
  </SkeletonRegion>
);
