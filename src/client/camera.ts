let active: CameraMp | null = null;

export function showStaticCamera(position: Vector3, lookAt: Vector3, fov = 50): void {
  destroyStaticCamera();
  active = mp.cameras.new('default', position, new mp.Vector3(0, 0, 0), fov);
  active.pointAtCoord(lookAt.x, lookAt.y, lookAt.z);
  active.setActive(true);
  mp.game.cam.renderScriptCams(true, false, 0, true, false);
}

export function destroyStaticCamera(): void {
  if (!active) return;
  active.destroy();
  active = null;
  mp.game.cam.renderScriptCams(false, false, 0, true, false);
}
