/**
 * The page grid, shared with the skeleton so nothing moves when the cards arrive.
 *
 * In the whole-window layout the height is the window less the top bar (76px), the main
 * area's top padding (8px) and 16px at the foot. The main area's own 40px foot is pulled back
 * by the negative margin, on this screen only, so the cards get that room.
 */
export const DASHBOARD_GRID =
  'grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px] min-[90rem]:grid-cols-[minmax(0,1fr)_400px] 2xl:grid-cols-[minmax(0,1fr)_440px] fit:-mb-6 fit:h-[calc(100dvh-100px)] fit-short:gap-3';
