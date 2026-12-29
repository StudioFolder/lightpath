import * as THREE from 'three'

// The opening flights have a camera of their own. It changes how the globe is seen, not where the
// app's camera is: that one is moved just before drawing and put back right after, so the controls
// and everything else can ignore it, and handing over from one to the other is a matter of degree.

export function createCameraView(camera) {
  const position = new THREE.Vector3(), quaternion = new THREE.Quaternion()
  const from = new THREE.Vector3(), to = new THREE.Vector3(), turn = new THREE.Quaternion(), whole = new THREE.Quaternion()

  return {
    /**
     * Calls draw() with the camera where the picture is seen from.
     * @param {{ strength: number, pose: object }} opening - see openingFlight.js
     */
    draw(draw, width, height, { strength, pose, isOver }) {
      if (isOver) return draw()

      const { fov } = camera
      position.copy(camera.position)
      quaternion.copy(camera.quaternion)

      from.copy(position).normalize()
      to.copy(pose.position).normalize()
      whole.setFromUnitVectors(from, to)
      turn.identity().slerp(whole, strength)
      const distance = position.length() + (pose.position.length() - position.length()) * strength
      camera.position.copy(from).applyQuaternion(turn).multiplyScalar(distance)
      camera.quaternion.slerp(pose.quaternion, strength)
      camera.fov += (pose.fov - fov) * strength
      camera.setViewOffset(width, height, 0, (0.5 - pose.centreY) * height * strength, width, height)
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
