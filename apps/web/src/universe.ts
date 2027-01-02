import * as THREE from 'three';

export type SceneQuality = 'auto' | 'low' | 'balanced' | 'high';
export interface Universe {
  pause: (paused: boolean) => void;
  focus: (station: string | null) => void;
  setQuality: (quality: SceneQuality) => void;
  dispose: () => void;
  metrics: () => { fps: number; drawCalls: number; triangles: number; quality: SceneQuality };
}
const STATIONS = ['survival', 'market', 'quests', 'collections', 'community', 'seasonal', 'building'];
const clamp = THREE.MathUtils.clamp;

/** All geometry is original and procedural; no Minecraft textures or official game assets. */
export function createUniverse(canvas: HTMLCanvasElement, onSelect: (station: string) => void, options: { reducedMotion: boolean; quality: SceneQuality }): Universe {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: options.quality !== 'low', powerPreference: 'low-power' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(41, 1, .1, 80);
  camera.position.set(0, .8, 11.8);
  const root = new THREE.Group();
  root.rotation.z = -.13;
  scene.add(root);
  scene.add(new THREE.AmbientLight(0x9ca4dc, 1.25));
  const sun = new THREE.DirectionalLight(0xffe5d1, 3.5); sun.position.set(-6, 8, 7); scene.add(sun);
  const rim = new THREE.DirectionalLight(0x8a6aff, 2.8); rim.position.set(6, -1, -5); scene.add(rim);
  const fill = new THREE.DirectionalLight(0x6dc9e8, 1.3); fill.position.set(-3, -3, 3); scene.add(fill);
  const planet = new THREE.Group(); planet.rotation.set(.12, -.5, .12); root.add(planet);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const voxelMaterial = new THREE.MeshStandardMaterial({ roughness: .83, metalness: .06 });
  const voxels: { position: THREE.Vector3; color: THREE.Color; scale: number }[] = [];
  const noise = (x: number, y: number, z: number): number => Math.sin(x * .32 + Math.cos(z * .22) * 2) * Math.cos(y * .27 + z * .19) + .45 * Math.sin(z * .63 + x * .13);
  const sample = (x: number, y: number, z: number): number => 13 + Math.max(0, noise(x, y, z) - .15) * 1.9;
  const palette = { water: new THREE.Color('#38667c'), shore: new THREE.Color('#a29c7d'), grass: new THREE.Color('#718d75'), forest: new THREE.Color('#4a7167'), mountain: new THREE.Color('#888c92'), snow: new THREE.Color('#d3d5d2'), cave: new THREE.Color('#3b3b62') };
  const side = .187;
  for (let x = -16; x <= 16; x++) for (let y = -16; y <= 16; y++) for (let z = -16; z <= 16; z++) {
    const distance = Math.hypot(x, y, z);
    const radius = sample(x, y, z);
    if (distance > radius || distance < radius - 1.12) continue;
    const terrain = noise(x, y, z);
    let color = terrain < .15 ? palette.water : terrain < .35 ? palette.shore : terrain > 1.1 ? palette.mountain : terrain > .6 ? palette.grass : palette.forest;
    if (Math.abs(y) > 11 && terrain > .15) color = palette.snow;
    if (z > 7 && x < -3 && y < 0 && terrain > .25) color = palette.cave;
    color = color.clone().multiplyScalar(.87 + .16 * Math.abs(Math.sin(x * 57.2 + y * 23.7 + z * 13.4)));
    voxels.push({ position: new THREE.Vector3(x * side, y * side, z * side), color, scale: side * .995 });
  }
  const terrainMesh = new THREE.InstancedMesh(box, voxelMaterial, voxels.length);
  const dummy = new THREE.Object3D();
  voxels.forEach((voxel, index) => { dummy.position.copy(voxel.position); dummy.scale.setScalar(voxel.scale); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); terrainMesh.setMatrixAt(index, dummy.matrix); terrainMesh.setColorAt(index, voxel.color); });
  terrainMesh.instanceMatrix.needsUpdate = true;
  planet.add(terrainMesh);
  const ocean = new THREE.Mesh(new THREE.IcosahedronGeometry(2.39, 4), new THREE.MeshStandardMaterial({ color: 0x315f76, roughness: .4, metalness: .24, flatShading: true }));
  planet.add(ocean);

  const treeMaterial = new THREE.MeshStandardMaterial({ roughness: .95 });
  const forest = new THREE.InstancedMesh(box, treeMaterial, 210);
  let treeIndex = 0;
  const axisY = new THREE.Vector3(0, 1, 0);
  for (let index = 0; index < 85 && treeIndex < 200; index++) {
    const azimuth = index * 2.399963;
    const y = .12 + .78 * ((index * .61803) % 1);
    const normal = new THREE.Vector3(Math.cos(azimuth) * Math.sqrt(1 - y * y), y, Math.sin(azimuth) * Math.sqrt(1 - y * y));
    const local = normal.clone().multiplyScalar(13);
    const terrain = noise(local.x, local.y, local.z);
    if (terrain < .4 || terrain > 1.12) continue;
    const radius = sample(local.x, local.y, local.z) * side;
    const quaternion = new THREE.Quaternion().setFromUnitVectors(axisY, normal);
    const add = (height: number, scale: THREE.Vector3, color: string): void => {
      dummy.position.copy(normal).multiplyScalar(radius + height); dummy.quaternion.copy(quaternion); dummy.scale.copy(scale); dummy.updateMatrix(); forest.setMatrixAt(treeIndex, dummy.matrix); forest.setColorAt(treeIndex, new THREE.Color(color)); treeIndex++;
    };
    add(.14, new THREE.Vector3(.075, .28, .075), '#68615c');
    add(.3, new THREE.Vector3(.29, .25, .29), '#45695d');
    add(.47, new THREE.Vector3(.20, .18, .20), '#6b8970');
  }
  forest.count = treeIndex; forest.instanceMatrix.needsUpdate = true; planet.add(forest);
  const architectureMaterial = new THREE.MeshStandardMaterial({ color: 0xb0a4aa, roughness: .7 });
  for (let index = 0; index < 5; index++) {
    const village = new THREE.Group();
    const house = new THREE.Mesh(new THREE.BoxGeometry(.17, .2, .18), architectureMaterial); village.add(house);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(.17, .15, 4), new THREE.MeshStandardMaterial({ color: 0x766776, flatShading: true })); roof.rotation.y = Math.PI / 4; roof.position.y = .17; village.add(roof);
    const normal = new THREE.Vector3(.3 + index * .08, .68, .5 - index * .12).normalize(); village.position.copy(normal).multiplyScalar(2.69); village.quaternion.setFromUnitVectors(axisY, normal); planet.add(village);
  }

  const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(2.92, 48, 24), new THREE.ShaderMaterial({
    vertexShader: 'varying vec3 n; varying vec3 v; void main(){vec4 p=modelViewMatrix*vec4(position,1.0); n=normalize(normalMatrix*normal); v=normalize(-p.xyz); gl_Position=projectionMatrix*p;}',
    fragmentShader: 'varying vec3 n; varying vec3 v; void main(){float a=pow(1.0-abs(dot(normalize(n),normalize(v))),3.7);gl_FragColor=vec4(0.39,0.44,0.82,a*0.32);}',
    transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
  }));
  root.add(atmosphere);
  function ring(radius: number, color: number, opacity: number): THREE.LineLoop {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < 192; i++) { const angle = i / 192 * Math.PI * 2; points.push(new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)); }
    return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
  }
  const orbit = new THREE.Group(); orbit.rotation.set(.32, .15, -.2); root.add(orbit);
  orbit.add(ring(3.6, 0xb49be6, .45), ring(3.67, 0x6aa3c1, .15), ring(4.1, 0x7f75a9, .18));
  const stationMaterial = new THREE.MeshStandardMaterial({ color: 0x6b6e91, metalness: .65, roughness: .38 });
  const solarMaterial = new THREE.MeshStandardMaterial({ color: 0x3e547b, metalness: .55, roughness: .3 });
  const glowMaterial = new THREE.MeshStandardMaterial({ color: 0xb8a3ec, emissive: 0x8b68cf, emissiveIntensity: .6 });
  const selectable: THREE.Object3D[] = [terrainMesh, ocean]; terrainMesh.userData.station = 'survival'; ocean.userData.station = 'survival';
  const stations = new Map<string, THREE.Group>();
  for (let index = 0; index < STATIONS.length; index++) {
    const station = new THREE.Group();
    const angle = index / STATIONS.length * Math.PI * 2 + .2;
    station.position.set(Math.cos(angle) * 3.6, Math.sin(index * 3.1) * .15, Math.sin(angle) * 3.6);
    const core = new THREE.Mesh(new THREE.BoxGeometry(.22 + (index % 2) * .09, .18, .35), stationMaterial); station.add(core);
    const light = new THREE.Mesh(new THREE.BoxGeometry(.12, .05, .38), glowMaterial); light.position.y = .12; station.add(light);
    for (const sign of [-1, 1]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(.34, .025, .26), solarMaterial); panel.position.x = sign * .35; station.add(panel);
      const strut = new THREE.Mesh(new THREE.BoxGeometry(.5, .03, .025), stationMaterial); strut.position.x = sign * .15; station.add(strut);
    }
    if (index % 2) { const dish = new THREE.Mesh(new THREE.ConeGeometry(.1, .09, 8, 1, true), glowMaterial); dish.rotation.x = Math.PI; dish.position.y = .25; station.add(dish); }
    station.rotation.y = angle;
    station.traverse(object => { object.userData.station = STATIONS[index]; if (object instanceof THREE.Mesh) selectable.push(object); });
    stations.set(STATIONS[index], station); orbit.add(station);
  }
  const asteroids = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x676581, roughness: 1 }), 65);
  for (let index = 0; index < 65; index++) { const angle = index * 2.39996; const radius = 4.5 + Math.sin(index * 37) * .3; dummy.position.set(Math.cos(angle) * radius, Math.sin(index * 13) * .3, Math.sin(angle) * radius); dummy.rotation.set(index, index * .3, index * .9); dummy.scale.setScalar(.025 + ((Math.sin(index * 17) + 1) / 2) * .055); dummy.updateMatrix(); asteroids.setMatrixAt(index, dummy.matrix); }
  orbit.add(asteroids);
  const moon = new THREE.Mesh(new THREE.IcosahedronGeometry(.48, 2), new THREE.MeshStandardMaterial({ color: 0x696086, roughness: .98, flatShading: true })); moon.position.set(3.7, 2.4, -3.4); scene.add(moon);
  const moonRing = ring(.72, 0xbca3dd, .35); moonRing.position.copy(moon.position); moonRing.rotation.set(.4, 0, .3); scene.add(moonRing);
  const ship = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.ConeGeometry(.075, .3, 4), new THREE.MeshStandardMaterial({ color: 0xc9c4d9, metalness: .7, roughness: .3 })); hull.rotation.x = Math.PI / 2; ship.add(hull);
  const exhaust = new THREE.Mesh(new THREE.ConeGeometry(.035, .2, 6), new THREE.MeshBasicMaterial({ color: 0xa8bcff, transparent: true, opacity: .7 })); exhaust.rotation.x = -Math.PI / 2; exhaust.position.z = .2; ship.add(exhaust); root.add(ship);
  const stars = new Float32Array(1200 * 3);
  for (let i = 0; i < stars.length; i += 3) { const a = i * 2.39996; const z = 1 - (i / 3 + .5) / 1200 * 2; const r = Math.sqrt(1 - z * z); stars[i] = Math.cos(a) * r * 25; stars[i + 1] = Math.sin(a) * r * 25; stars[i + 2] = z * 25; }
  const starGeometry = new THREE.BufferGeometry(); starGeometry.setAttribute('position', new THREE.BufferAttribute(stars, 3)); scene.add(new THREE.Points(starGeometry, new THREE.PointsMaterial({ color: 0xb8b7d4, size: .025, transparent: true, opacity: .6, sizeAttenuation: true })));

  let paused = options.reducedMotion;
  let disposed = false;
  let visible = true;
  let inView = true;
  let quality = options.quality;
  let dpr = Math.min(devicePixelRatio, quality === 'low' ? 1 : quality === 'high' ? 2 : canvas.clientWidth < 550 ? 1.25 : 1.5);
  let animation = 0;
  let lastTime = 0;
  let renderedAt = 0;
  let frameCount = 0;
  let frameStart = 0;
  let fps = 0;
  let elapsed = 0;
  let drag: {x: number; y: number; id: number; moved: boolean} | null = null;
  const pointer = new THREE.Vector2();
  const parallax = new THREE.Vector2();
  const lookAt = new THREE.Vector3();
  const targetLookAt = new THREE.Vector3();
  const targetCamera = new THREE.Vector3(0, .8, 11.8);
  const raycaster = new THREE.Raycaster();
  function resize(): void {
    if (disposed) return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setPixelRatio(dpr); renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix();
    root.scale.setScalar(width < 550 ? .86 : 1);
    render(performance.now(), true);
  }
  function render(time: number, forced = false): void {
    if (disposed || !visible || !inView) return;
    const delta = Math.min((time - lastTime) / 1000, .05) || .016; lastTime = time;
    if (!paused && !forced) {
      elapsed += delta;
      planet.rotation.y += delta * .028;
      ship.position.set(Math.cos(elapsed * .12 + 1) * 4.5, Math.sin(elapsed * .11) * .9, Math.sin(elapsed * .12 + 1) * 4.5);
      ship.rotation.y = -elapsed * .12;
      orbit.rotation.y = Math.sin(elapsed * .035) * .04;
      camera.position.lerp(new THREE.Vector3(targetCamera.x + parallax.x * .23, targetCamera.y + parallax.y * .12, targetCamera.z), .035);
      lookAt.lerp(targetLookAt, .045);
    } else { camera.position.copy(targetCamera); lookAt.copy(targetLookAt); }
    camera.lookAt(lookAt);
    renderer.render(scene, camera);
    frameCount++;
    if (!frameStart) frameStart = time;
    if (time - frameStart > 2000) {
      fps = Math.round(frameCount * 1000 / (time - frameStart)); frameCount = 0; frameStart = time;
      if (quality === 'auto' && !paused && fps < 35 && dpr > .8) { dpr = Math.max(.8, dpr - .2); renderer.setPixelRatio(dpr); }
    }
  }
  function tick(time: number): void {
    animation = 0;
    if (disposed || paused || !visible || !inView) return;
    if (time - renderedAt >= (quality === 'low' ? 1000 / 30 : 1000 / 60) - 1) { render(time); renderedAt = time; }
    animation = requestAnimationFrame(tick);
  }
  function resume(): void { if (!animation && !paused && visible && inView && !disposed) { lastTime = performance.now(); animation = requestAnimationFrame(tick); } }
  function pause(value: boolean): void { paused = value; if (value) { cancelAnimationFrame(animation); animation = 0; render(performance.now(), true); } else resume(); }
  const onVisibility = (): void => { visible = !document.hidden; if (!visible) { cancelAnimationFrame(animation); animation = 0; } else { render(performance.now(), true); resume(); } };
  const onPointerDown = (event: PointerEvent): void => { drag = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false }; };
  const onPointerMove = (event: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect();
    parallax.set((event.clientX - rect.left) / rect.width - .5, .5 - (event.clientY - rect.top) / rect.height);
    if (drag && drag.id === event.pointerId && Math.abs(event.clientX - drag.x) > 2) { planet.rotation.y += (event.clientX - drag.x) * .005; planet.rotation.x = clamp(planet.rotation.x + (event.clientY - drag.y) * .002, -.5, .6); drag = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: true }; if (paused) render(performance.now(), true); }
  };
  const onPointerUp = (event: PointerEvent): void => {
    if (drag && !drag.moved) {
      const rect = canvas.getBoundingClientRect(); pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1); raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(selectable, false)[0];
      if (hit?.object.userData.station) onSelect(String(hit.object.userData.station));
    }
    drag = null;
  };
  const cancelDrag = (): void => { drag = null; };
  canvas.addEventListener('pointerdown', onPointerDown); canvas.addEventListener('pointermove', onPointerMove); canvas.addEventListener('pointerup', onPointerUp); canvas.addEventListener('pointercancel', cancelDrag); canvas.addEventListener('pointerleave', cancelDrag);
  document.addEventListener('visibilitychange', onVisibility);
  const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(canvas);
  const intersection = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; if (inView) { render(performance.now(), true); resume(); } else { cancelAnimationFrame(animation); animation = 0; } }, { rootMargin: '80px' }); intersection.observe(canvas);
  resize(); resume();
  return {
    pause,
    focus(id) {
      if (!id) { targetLookAt.set(0, 0, 0); targetCamera.set(0, .8, 11.8); }
      else {
        const station = stations.get(id); const target = station ? station.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3();
        targetLookAt.copy(target.multiplyScalar(.2)); targetCamera.set(targetLookAt.x * .3, .8 + targetLookAt.y, 10.4);
      }
      if (paused) render(performance.now(), true);
    },
    setQuality(value) { quality = value; dpr = Math.min(devicePixelRatio, value === 'low' ? 1 : value === 'high' ? 2 : canvas.clientWidth < 550 ? 1.25 : 1.5); resize(); },
    metrics: () => ({ fps: paused || !inView || !visible ? 0 : fps, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, quality }),
    dispose() {
      disposed = true; cancelAnimationFrame(animation); resizeObserver.disconnect(); intersection.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('pointerdown', onPointerDown); canvas.removeEventListener('pointermove', onPointerMove); canvas.removeEventListener('pointerup', onPointerUp); canvas.removeEventListener('pointercancel', cancelDrag); canvas.removeEventListener('pointerleave', cancelDrag);
      const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
      scene.traverse(object => { if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) { geometries.add(object.geometry); const material = object.material; (Array.isArray(material) ? material : [material]).forEach(entry => materials.add(entry)); } });
      geometries.forEach(geometry => geometry.dispose()); materials.forEach(material => material.dispose()); scene.clear(); renderer.dispose();
    },
  };
}
