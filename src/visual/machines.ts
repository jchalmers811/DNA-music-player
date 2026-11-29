import * as THREE from 'three';
import { ADD_LIGHT } from './look';

/**
 * The gene → protein view's machines in the spectral look, chosen in the 3D Effect Lab's gene lab
 * (../3d-effect-lab/gene-lab.html, "Glass machines, adjusted"): a ribosome in the 3D scene's
 * rainbow prism shell, and an RNA polymerase in the same glass as the DNA. Bodies are built at unit
 * size; the scene places and scales them.
 */

interface BodyLook {
  /** Fill across the whole body. */
  opacity: number;
  /** Inner glow. */
  glow: number;
  /** Light at the edges, where you look across the surface. */
  rim: number;
  /** How tightly that light hugs the edge. */
  rimPower: number;
}

const RIBOSOME = {
  large: 0xffdcae,
  small: 0xfff0da,
  look: { opacity: 0.2, glow: 0.5, rim: 1.3, rimPower: 1.4 },
  /** How strongly the ribosome swells and brightens on each note. */
  pulse: 0.6,
};
const POLYMERASE = { color: 0xc4b2ff, look: { opacity: 0.05, glow: 0.3, rim: 1.3, rimPower: 1.4 } };

const unitSphere = new THREE.SphereGeometry(1, 24, 16);

const vertexShader = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

/** The DNA's glass, in one colour: nearly clear body, bright edge, dimming towards the back. */
const glassFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uEmissive, uRim, uRimPower, uOpacity;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    float facing = clamp(abs(dot(normalize(vNormal), normalize(-vView))), 0.0, 1.0);
    float rim = pow(1.0 - facing, uRimPower);
    vec3 color = uColor * uEmissive + uColor * rim * uRim;
    float centre = -viewMatrix[3].z;
    float nearness = smoothstep(centre + 8.0, centre - 2.0, -vView.z);
    color *= mix(1.0, 0.2 + 0.8 * nearness, 0.3);
    gl_FragColor = vec4(color, clamp(uOpacity + rim * uRim * 0.4, 0.0, 1.0));
  }`;

/** An iridescent shell: rainbow colours that run with the viewing angle and drift over time, tinted a little. */
const prismFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime, uEmissive, uRim, uRimPower, uOpacity;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    float f = 1.0 - abs(dot(normalize(vNormal), normalize(-vView)));
    vec3 c = 0.55 + 0.45 * cos(6.2831 * (f * 1.3 + uTime * 0.08 + vec3(0.0, 0.33, 0.67)));
    c = mix(c, c * uColor * 1.4, 0.35);
    float a = pow(f, uRimPower) * uRim * 0.75 + uOpacity * 0.5;
    gl_FragColor = vec4(c * a * (0.6 + uEmissive * 0.6), a);
  }`;

function shell(color: number, fragmentShader: string): { mesh: THREE.Mesh; set: (look: BodyLook, timeSec: number, pulse: number) => void } {
  const uniforms = {
    uColor: { value: new THREE.Color(color) },
    uTime: { value: 0 },
    uEmissive: { value: 0 },
    uRim: { value: 0 },
    uRimPower: { value: 2 },
    uOpacity: { value: 0 },
  };
  const mesh = new THREE.Mesh(
    unitSphere,
    new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...ADD_LIGHT }),
  );
  mesh.renderOrder = 2;
  return {
    mesh,
    set: (look, timeSec, pulse) => {
      uniforms.uTime.value = timeSec;
      uniforms.uEmissive.value = look.glow * (1 + 0.8 * pulse);
      uniforms.uRim.value = look.rim * (1 + 0.5 * pulse);
      uniforms.uRimPower.value = look.rimPower;
      uniforms.uOpacity.value = look.opacity;
    },
  };
}

export interface SpectralMachines {
  /** `pulse` is 0..1, how strongly the current note sounds. */
  update(timeSec: number, pulse: number): void;
}

/**
 * Adds the polymerase and the two-part ribosome (small subunit above the mRNA, large below) to
 * `parent`, at the same places and sizes as the classic look's machines.
 */
export function addSpectralMachines(parent: THREE.Object3D, polymerase: THREE.Vector3, ribosome: THREE.Vector3): SpectralMachines {
  const pol = shell(POLYMERASE.color, glassFragment);
  pol.mesh.position.copy(polymerase);
  pol.mesh.scale.set(1.0, 0.95, 0.85);

  const rib = new THREE.Group();
  rib.position.copy(ribosome);
  const small = shell(RIBOSOME.small, prismFragment);
  small.mesh.position.set(0, 0.46, 0);
  small.mesh.scale.set(0.95, 0.46, 0.75);
  const large = shell(RIBOSOME.large, prismFragment);
  large.mesh.position.set(0, -0.74, 0);
  large.mesh.scale.set(1.15, 0.78, 0.9);
  rib.add(small.mesh, large.mesh);
  parent.add(pol.mesh, rib);

  return {
    update(timeSec, pulse) {
      const p = pulse * RIBOSOME.pulse;
      rib.scale.setScalar(1 + 0.05 * p);
      small.set(RIBOSOME.look, timeSec, p);
      large.set(RIBOSOME.look, timeSec, p);
      pol.set(POLYMERASE.look, timeSec, 0);
    },
  };
}
