import * as THREE from 'three'

// The flights have a camera of their own. It changes how the globe is seen, not where the app's
// camera is: that one is moved just before drawing and put back right after, so the controls and
// everything else can ignore it, and handing over from one to the other is a matter of degree.

export function createCameraView(camera) {
  const position = new THREE.Vector3(), quaternion = new THREE.Quaternion()
  const from = new THREE.Vector3(), to = new THREE.Vector3(), turn = new THREE.Quaternion(), whole = new THREE.Quaternion()

  return {
    /**
     * Calls draw() with the camera where the picture is seen from.
     * @param {Array<{ strength: number, pose: object, isOver: boolean }>} views - see openingFlight.js and
     *   searchedFlight.js; each starts from where the one before it has got to
     */
    draw(draw, width, height, views) {
      if (views.every(({ isOver }) => isOver)) return draw()

      const { fov } = camera
      position.copy(camera.position)
      quaternion.copy(camera.quaternion)

      let centreY = 0.5
      for (const { strength, pose, isOver } of views) {
        if (isOver) continue
        const distance = camera.position.length() + (pose.position.length() - camera.position.length()) * strength
        from.copy(camera.position).normalize()
        to.copy(pose.position).normalize()
        whole.setFromUnitVectors(from, to)
        turn.identity().slerp(whole, strength)
        camera.position.copy(from).applyQuaternion(turn).multiplyScalar(distance)
        camera.quaternion.slerp(pose.quaternion, strength)
        camera.fov += (pose.fov - camera.fov) * strength
        centreY += (pose.centreY - centreY) * strength
      }
      camera.setViewOffset(width, height, 0, (0.5 - centreY) * height, width, height)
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
