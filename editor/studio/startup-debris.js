import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, Color,
  DynamicDrawUsage, EdgesGeometry, InstancedBufferAttribute, InstancedBufferGeometry,
  InstancedMesh, LineBasicMaterial, LineSegments, MathUtils, MeshBasicMaterial,
  Object3D, OctahedronGeometry, Quaternion, ShaderMaterial, Vector3,
} from "three";

const DEBRIS_COUNT = 30;
const TRAIL_COUNT = 6;
const TRAIL_SEGMENTS = 5;
const HORIZON = 0.97;
const ORBIT_CURVE = 2.45;
const ORBIT_CURVE_RANGE = Math.expm1(ORBIT_CURVE);
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const edgesVertex = /* glsl */ `
  attribute mat4 debrisMatrix;
  attribute vec2 edgeSignal;
  varying vec2 vSignal;

  void main() {
    vSignal = edgeSignal;
    gl_Position = projectionMatrix * modelViewMatrix * debrisMatrix * vec4(position, 1.0);
  }
`;

const edgesFragment = /* glsl */ `
  uniform vec3 u_amber;
  uniform vec3 u_cream;
  varying vec2 vSignal;

  void main() {
    gl_FragColor = vec4(mix(u_amber, u_cream, vSignal.y), vSignal.x);
    #include <colorspace_fragment>
  }
`;

function makeParticles() {
  let seed = 746192;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  return Array.from({ length: DEBRIS_COUNT }, (_, index) => ({
    angle: index * GOLDEN_ANGLE + random() * 0.31,
    phase: (index + random()) / DEBRIS_COUNT,
    duration: 2.8 + random() * 1.35,
    outerRadius: 3.36 + random() * 0.74,
    elevation: (random() - 0.5) * 1.7,
    size: 0.033 + random() * 0.066,
    roll: random() * Math.PI * 2,
    spin: 0.45 + random() * 1.55,
    direction: index % 7 === 0 ? -1 : 1,
  }));
}

function sampleOrbit(particle, age, inclination, target) {
  // Both angular speed and inward radial speed increase towards the horizon.
  const remaining = 1 - Math.expm1(ORBIT_CURVE * age) / ORBIT_CURVE_RANGE;
  const radius = MathUtils.lerp(HORIZON, particle.outerRadius, remaining);
  const angle = particle.angle + particle.direction * (0.72 * age + 2.6 * age ** 2 + 5.2 * age ** 4);
  const elevation = remaining * (particle.elevation + 0.11 * Math.sin(angle * 2 + particle.roll));
  return target.set(Math.cos(angle) * radius, Math.sin(angle) * radius, elevation).applyQuaternion(inclination);
}

function addBatch(scene, geometry, material, edgeMaterial, count) {
  const faces = new InstancedMesh(geometry, material, count);
  faces.instanceMatrix.setUsage(DynamicDrawUsage);
  faces.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
  faces.instanceColor.setUsage(DynamicDrawUsage);
  faces.frustumCulled = false;
  faces.name = "Éclats solides";

  // Share the transforms with a line batch using the real edges of the meshes.
  const shapeEdges = new EdgesGeometry(geometry);
  const edgeGeometry = new InstancedBufferGeometry();
  edgeGeometry.setAttribute("position", shapeEdges.getAttribute("position"));
  edgeGeometry.setAttribute("debrisMatrix", faces.instanceMatrix);
  const strengths = new InstancedBufferAttribute(new Float32Array(count * 2), 2);
  strengths.setUsage(DynamicDrawUsage);
  edgeGeometry.setAttribute("edgeSignal", strengths);
  edgeGeometry.instanceCount = count;
  const edges = new LineSegments(edgeGeometry, edgeMaterial);
  edges.frustumCulled = false;
  edges.name = "Arêtes lumineuses des éclats";
  scene.add(faces, edges);
  return { faces, edges, geometry, edgeGeometry, strengths };
}

export function createStartupDebris(scene, diskGroup) {
  const particles = makeParticles();
  const faceDark = new Color("#070709");
  const faceWarm = new Color("#3d2c20");
  const amber = new Color("#dbad79");
  const cream = new Color("#fff4dc");
  const faceMaterial = new MeshBasicMaterial({ toneMapped: false });
  const edgeMaterial = new ShaderMaterial({
    vertexShader: edgesVertex,
    fragmentShader: edgesFragment,
    uniforms: { u_amber: { value: amber }, u_cream: { value: cream } },
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const batchSize = DEBRIS_COUNT / 2;
  const batches = [
    addBatch(scene, new BoxGeometry(1, 1, 1), faceMaterial, edgeMaterial, batchSize),
    addBatch(scene, new OctahedronGeometry(0.65), faceMaterial, edgeMaterial, batchSize),
  ];

  const trailGeometry = new BufferGeometry();
  const trailPositions = new BufferAttribute(new Float32Array(TRAIL_COUNT * TRAIL_SEGMENTS * 2 * 3), 3);
  const trailColors = new BufferAttribute(new Float32Array(trailPositions.array.length), 3);
  trailPositions.setUsage(DynamicDrawUsage);
  trailColors.setUsage(DynamicDrawUsage);
  trailGeometry.setAttribute("position", trailPositions);
  trailGeometry.setAttribute("color", trailColors);
  const trailMaterial = new LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.72,
    blending: AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const trails = new LineSegments(trailGeometry, trailMaterial);
  trails.name = "Filaments en spirale";
  trails.frustumCulled = false;
  scene.add(trails);

  const transform = new Object3D();
  const direction = new Vector3();
  const tip = new Vector3();
  const axis = new Vector3(1, 0, 0);
  const roll = new Quaternion();
  const face = new Color();
  const filament = new Color();

  function update(seconds) {
    const inclination = diskGroup.quaternion;
    let trailIndex = 0;
    for (let index = 0; index < DEBRIS_COUNT; index++) {
      const particle = particles[index];
      const localTime = seconds / particle.duration + particle.phase;
      const age = localTime - Math.floor(localTime);
      const appear = MathUtils.smoothstep(age, 0, 0.15);
      const vanish = 1 - MathUtils.smoothstep(age, 0.94, 1);
      const heat = MathUtils.smoothstep(age, 0.53, 0.93);
      const brightness = appear * vanish * MathUtils.lerp(0.53, 0.98, heat);
      const size = particle.size * MathUtils.lerp(0.05, 1, appear * vanish);

      sampleOrbit(particle, age, inclination, transform.position);
      sampleOrbit(particle, Math.min(1, age + 0.002), inclination, direction);
      sampleOrbit(particle, Math.max(0, age - 0.002), inclination, tip);
      direction.sub(tip).normalize();
      transform.quaternion.setFromUnitVectors(axis, direction);
      transform.quaternion.multiply(roll.setFromAxisAngle(axis, particle.roll + seconds * particle.spin));
      const stretch = MathUtils.lerp(1, 4.5, heat);
      const thickness = size * MathUtils.lerp(1, 0.58, heat);
      transform.scale.set(size * stretch, thickness, thickness);
      transform.updateMatrix();

      const batch = batches[index % batches.length];
      const instance = Math.floor(index / batches.length);
      batch.faces.setMatrixAt(instance, transform.matrix);
      batch.faces.setColorAt(instance, face.copy(faceDark).lerp(faceWarm, brightness * (0.65 + heat * 0.28)));
      batch.strengths.setXY(instance, brightness * brightness, heat);

      if (index % (DEBRIS_COUNT / TRAIL_COUNT) !== 0) continue;
      for (let segment = 0; segment < TRAIL_SEGMENTS; segment++) {
        for (let end = 0; end < 2; end++) {
          const tailWeight = (segment + end) / TRAIL_SEGMENTS;
          const trailAge = age - tailWeight * (0.029 + heat * 0.032);
          sampleOrbit(particle, Math.max(0, trailAge), inclination, tip);
          trailPositions.setXYZ(trailIndex, tip.x, tip.y, tip.z);
          const amount = (1 - tailWeight) ** 2 * brightness * (0.045 + heat * 0.16);
          filament.copy(amber).lerp(cream, heat).multiplyScalar(amount);
          trailColors.setXYZ(trailIndex++, filament.r, filament.g, filament.b);
        }
      }
    }

    for (const { faces, strengths } of batches) {
      faces.instanceMatrix.needsUpdate = true;
      faces.instanceColor.needsUpdate = true;
      strengths.needsUpdate = true;
    }
    trailPositions.needsUpdate = true;
    trailColors.needsUpdate = true;
  }

  function dispose() {
    for (const { faces, edges, geometry, edgeGeometry } of batches) {
      scene.remove(faces, edges);
      faces.dispose();
      geometry.dispose();
      edgeGeometry.dispose();
    }
    scene.remove(trails);
    trailGeometry.dispose();
    faceMaterial.dispose();
    edgeMaterial.dispose();
    trailMaterial.dispose();
  }

  return { update, dispose };
}
