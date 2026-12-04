import {
  AdditiveBlending, Color, DoubleSide, Group, Mesh, MeshBasicMaterial,
  RingGeometry, ShaderMaterial, SphereGeometry,
} from "three";

const coreRadius = 1;
const diskNear = 1.07;
const diskFar = 3.48;
const diskTilt = 0.23;

const annulusVertex = /* glsl */ `
  varying vec2 v_disk;

  void main() {
    v_disk = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const diskFragment = /* glsl */ `
  uniform float u_time;
  uniform vec3 u_cream;
  uniform vec3 u_amber;
  varying vec2 v_disk;

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y
    );
  }

  float fbm(vec2 p) {
    mat2 turn = mat2(1.63, 1.27, -1.27, 1.63);
    return 0.57 * noise(p) + 0.27 * noise(turn * p + 7.1)
      + 0.13 * noise(turn * turn * p + 15.3);
  }

  void main() {
    float r = length(v_disk);
    vec2 direction = v_disk / max(r, 0.001);
    // Sample a circle after differential rotation so the noise has no seam.
    float turn = 3.7 * log(r) - 0.71 * u_time / (0.7 + r * r);
    float c = cos(turn);
    float s = sin(turn);
    vec2 spiral = mat2(c, s, -s, c) * direction;
    float cloud = fbm(spiral * 5.2 + vec2(r * 3.3, r * 9.0));
    float fine = sin(r * 66.0 + cloud * 3.0 + spiral.y * 1.1);
    float bands = sin(r * 21.0 + cloud * 4.2 + spiral.x * 2.3);
    float grain = 0.73 + 0.21 * bands + 0.10 * fine + 0.24 * cloud;

    float inner = smoothstep(1.07, 1.31, r);
    float outer = 1.0 - smoothstep(2.11, 3.48, r);
    float nearSide = 0.72 + 0.24 * (-direction.x);
    float heat = exp(-1.78 * max(r - 1.40, 0.0));
    vec3 tint = mix(u_amber, u_cream, clamp(heat + 0.15 * cloud, 0.0, 1.0));
    float emission = inner * outer * grain * nearSide * (0.77 + 0.29 * heat);

    gl_FragColor = vec4(tint, clamp(emission, 0.0, 1.0));
    #include <colorspace_fragment>
  }
`;

const lensFragment = /* glsl */ `
  uniform float u_time;
  uniform vec3 u_cream;
  uniform vec3 u_amber;
  varying vec2 v_disk;

  void main() {
    float radius = length(v_disk);
    vec2 direction = v_disk / radius;
    float upper = smoothstep(-0.16, 0.16, direction.y);
    float arc = pow(abs(direction.y), 0.46);
    float crest = mix(1.22, 1.34, upper) + 0.055 * direction.x;
    float spread = mix(0.041, 0.057, upper);
    float dist = (radius - crest) / spread;
    float ribbon = exp(-dist * dist);
    float edgeDist = (radius - crest + 0.045) / (spread * 0.43);
    float innerStrand = exp(-edgeDist * edgeDist);
    float flow = 0.88 + 0.12 * sin(direction.x * 9.0 + radius * 39.0 - u_time * 1.1);
    float alpha = arc * flow * mix(0.37, 0.68, upper) * (ribbon * 0.71 + innerStrand * 0.29);
    vec3 tint = mix(u_amber, u_cream, clamp(ribbon * 0.81 + innerStrand * 0.50, 0.0, 1.0));

    gl_FragColor = vec4(tint, alpha);
    #include <colorspace_fragment>
  }
`;

const photonVertex = /* glsl */ `
  varying vec3 v_normal;
  varying vec3 v_view;

  void main() {
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    v_view = -viewPosition.xyz;
    v_normal = normalMatrix * normal;
    gl_Position = projectionMatrix * viewPosition;
  }
`;

const photonFragment = /* glsl */ `
  uniform vec3 u_cream;
  uniform vec3 u_amber;
  varying vec3 v_normal;
  varying vec3 v_view;

  void main() {
    vec3 normal = normalize(v_normal);
    float incidence = clamp(dot(normal, normalize(v_view)), 0.0, 1.0);
    float fresnel = pow(1.0 - incidence, 11.0);
    float light = mix(0.58, 1.0, clamp(0.55 - 0.40 * normal.x, 0.0, 1.0));
    vec3 tint = mix(u_amber, u_cream, 0.53 + 0.47 * fresnel);

    gl_FragColor = vec4(tint, fresnel * light);
    #include <colorspace_fragment>
  }
`;

export function createStartupVisual(scene) {
  const clock = { value: 0 };
  const colors = {
    u_cream: { value: new Color(0xfff4dc) },
    u_amber: { value: new Color(0xe89a3c) },
  };
  const additive = {
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  };
  const core = new Mesh(
    new SphereGeometry(coreRadius, 64, 40),
    new MeshBasicMaterial({ color: 0x000000, toneMapped: false }),
  );
  const photons = new Mesh(
    new SphereGeometry(coreRadius * 1.012, 80, 48),
    new ShaderMaterial({
      ...additive,
      vertexShader: photonVertex,
      fragmentShader: photonFragment,
      uniforms: colors,
    }),
  );
  const lens = new Mesh(
    new RingGeometry(1.04, 1.57, 96, 3),
    new ShaderMaterial({
      ...additive,
      vertexShader: annulusVertex,
      fragmentShader: lensFragment,
      uniforms: { ...colors, u_time: clock },
    }),
  );
  lens.position.z = -0.44;
  lens.rotation.z = diskTilt;

  const diskGroup = new Group();
  diskGroup.rotation.set(-1.30, 0, diskTilt, "ZYX");
  const disk = new Mesh(
    new RingGeometry(diskNear, diskFar, 128),
    new ShaderMaterial({
      ...additive,
      side: DoubleSide,
      forceSinglePass: true,
      vertexShader: annulusVertex,
      fragmentShader: diskFragment,
      uniforms: { ...colors, u_time: clock },
    }),
  );
  diskGroup.add(disk);
  scene.add(core, lens, photons, diskGroup);

  return {
    diskGroup,
    update(seconds) {
      clock.value = seconds;
    },
    dispose() {
      scene.remove(core, lens, photons, diskGroup);
      for (const mesh of [core, lens, photons, disk]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
