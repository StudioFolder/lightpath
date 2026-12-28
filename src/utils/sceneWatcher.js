// Differences below this can't be seen: 1e-5 scene units is about 0.002 pixels.
const TOLERANCE = 1e-5

/**
 * Notices when anything that affects the picture has changed since it was last drawn.
 * App.jsx uses it to skip drawing while nothing moves: call remember() right after
 * drawing (Three.js itself changes some materials while it draws), hasChanged() before.
 *
 * It compares the numbers behind the visible objects (position, geometry, material,
 * shader uniforms) and the camera, so code that changes the scene doesn't have to
 * announce it. The one thing it can't see is a uniform added in onBeforeCompile;
 * the once-a-second redraw in App.jsx covers that.
 */
export function createSceneWatcher() {
  const drawn = []        // every number behind the last drawn picture, in order
  let isRemembering = false
  let changed = false
  let count = 0

  const ids = new WeakMap()
  let nextId = 1
  const idOf = (object) => {
    if (!ids.has(object)) ids.set(object, nextId++)
    return ids.get(object)
  }

  const add = (number) => {
    if (isRemembering) {
      drawn[count] = number
    } else if (!changed) {
      // Written as "within tolerance?" so that a missing previous value counts as a change
      const isSame = number === drawn[count] || Math.abs(number - drawn[count]) <= TOLERANCE
      changed = !isSame
    }
    count++
  }

  const addValue = (value) => {
    if (typeof value === 'number') add(value)
    else if (typeof value === 'boolean') add(value ? 1 : 0)
    else if (value?.isTexture) { add(idOf(value)); add(value.version) }
    else if (value?.isColor) { add(value.r); add(value.g); add(value.b) }
    else if (value?.elements) value.elements.forEach(add)
    else if (value?.isVector2 || value?.isVector3 || value?.isVector4) {
      add(value.x); add(value.y)
      if (!value.isVector2) add(value.z)
      if (value.isVector4) add(value.w)
    }
    else if (Array.isArray(value)) value.forEach(addValue)
  }

  const addGeometry = (geometry) => {
    add(idOf(geometry))
    add(geometry.drawRange.start)
    add(geometry.drawRange.count)
    for (const name in geometry.attributes) {
      const attribute = geometry.attributes[name]
      const buffer = attribute.data ?? attribute  // Line2 keeps its points in a shared buffer
      add(idOf(buffer))
      add(buffer.version)
    }
  }

  const addMaterial = (material) => {
    add(idOf(material))
    for (const key in material) {
      if (key !== 'uniforms') addValue(material[key])
    }
    for (const name in material.uniforms) addValue(material.uniforms[name].value)
  }

  const addObject = (object) => {
    if (!object.visible || changed) return
    add(idOf(object))
    addValue(object.position)
    addValue(object.scale)
    add(object.quaternion.x); add(object.quaternion.y); add(object.quaternion.z); add(object.quaternion.w)
    if (object.isLight) { add(object.intensity); addValue(object.color) }
    if (object.geometry) addGeometry(object.geometry)
    if (object.material) addMaterial(object.material)
    object.children.forEach(addObject)
  }

  const readScene = (scene, camera) => {
    changed = false
    count = 0
    addValue(camera.position)
    add(camera.quaternion.x); add(camera.quaternion.y); add(camera.quaternion.z); add(camera.quaternion.w)
    addValue(camera.projectionMatrix)
    addValue(scene.background)
    addObject(scene)
  }

  return {
    remember(scene, camera) {
      isRemembering = true
      readScene(scene, camera)
      drawn.length = count
      isRemembering = false
    },
    hasChanged(scene, camera) {
      readScene(scene, camera)
      return changed || count !== drawn.length
    },
  }
}
