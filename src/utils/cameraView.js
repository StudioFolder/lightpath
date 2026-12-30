import * as THREE from 'three'

// The flights have a camera of their own. It changes how the globe is seen, not where the app's
// camera is: that one is moved just before drawing and put back right after, so the controls and
// everything else can ignore it. How the picture gets from one to the other is up to the flight.

export function createCameraView(camera) {
  const position = new THREE.Vector3(), quaternion = new THREE.Quaternion()

  return {
    /**
     * Calls draw() with the camera where the picture is seen from.
     * @param {{ pose: object, isOver: boolean }} view - the opening flight or the one that was searched
     */
    draw(draw, width, height, { pose, isOver }) {
      if (isOver) return draw()

      const { fov } = camera
      position.copy(camera.position)
      quaternion.copy(camera.quaternion)

      camera.position.copy(pose.position)
      camera.quaternion.copy(pose.quaternion)
      camera.fov = pose.fov
      camera.setViewOffset(width, height, 0, (0.5 - pose.centreY) * height, width, height)
      camera.updateMatrixWorld()

      draw()

      camera.position.copy(position)
      camera.quaternion.copy(quaternion)
      camera.fov = fov
      camera.clearViewOffset()
      camera.updateMatrixWorld()
    },
  }
}
