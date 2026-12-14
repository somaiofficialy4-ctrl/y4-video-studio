let activeRender = false;
export const motionRenderBusy = () => activeRender;
export function reserveMotionRender() {
  if (activeRender) throw new Error('Wait for the current local render to complete.');
  activeRender = true;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeRender = false;
  };
}
