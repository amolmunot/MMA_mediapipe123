import * as THREE from "three";
import type { GameState } from "../game/types";
import { createFighter, updateFighter, type FighterRig } from "./Fighter3D";

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export class ThreeGame {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  playerRig: FighterRig;
  aiRig: FighterRig;
  private camPos = new THREE.Vector3(0, 4.2, 12.5);
  private camTarget = new THREE.Vector3(0, 1.7, 0);
  private shakePow = 0;
  private particles: Particle[] = [];
  private prevPlayerHp = 100;
  private prevAiHp = 100;

  constructor(canvas: HTMLCanvasElement) {
    const W = canvas.clientWidth || 900;
    const H = canvas.clientHeight || 500;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setSize(W, H, false);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x7ab8d4);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xa8d8ea, 28, 55);

    this.camera = new THREE.PerspectiveCamera(54, W / H, 0.1, 100);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);

    this.setupLights();
    this.createArena();

    this.playerRig = createFighter(true);
    this.playerRig.root.position.set(-2.3, 0.22, 0);
    this.scene.add(this.playerRig.root);

    this.aiRig = createFighter(false);
    this.aiRig.root.position.set(2.3, 0.22, 0);
    this.scene.add(this.aiRig.root);
  }

  private setupLights() {
    this.scene.add(new THREE.AmbientLight(0x405565, 1.1));

    const sun = new THREE.DirectionalLight(0xfff8e8, 1.6);
    sun.position.set(6, 14, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera as THREE.OrthographicCamera;
    sc.near = 0.1; sc.far = 70;
    sc.left = -18; sc.right = 18; sc.top = 18; sc.bottom = -6;
    sun.shadow.bias = -0.001;
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0x8899dd, 0.5);
    fill.position.set(-10, 6, -4);
    this.scene.add(fill);

    this.scene.add(new THREE.HemisphereLight(0x87ceeb, 0x4a7a3a, 0.55));
  }

  private createArena() {
    const flat = (c: number) => new THREE.MeshLambertMaterial({ color: c, flatShading: true });

    // Ground
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(70, 70, 10, 10),
      new THREE.MeshLambertMaterial({ color: 0x3d6b35 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Stone path
    const path = new THREE.Mesh(
      new THREE.BoxGeometry(14, 0.06, 6, 4, 1, 2),
      flat(0xb0a898)
    );
    path.position.set(0, 0.03, 0);
    path.receiveShadow = true;
    this.scene.add(path);

    // Ring platform
    const platform = new THREE.Mesh(
      new THREE.CylinderGeometry(7.8, 8.1, 0.32, 8, 1),
      flat(0xd4ccb8)
    );
    platform.position.y = 0.16;
    platform.receiveShadow = true;
    platform.castShadow = true;
    this.scene.add(platform);

    // Ring corner posts
    const postMat = flat(0x55443a);
    const padMat  = flat(0xcc2211);
    const positions: [number, number][] = [[-5.8, -5.8], [5.8, -5.8], [-5.8, 5.8], [5.8, 5.8]];
    positions.forEach(([x, z]) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 4, 5), postMat);
      post.position.set(x, 2.1, z);
      post.castShadow = true;
      this.scene.add(post);
      // Pad
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.6, 0.38, 1, 1, 1), padMat);
      pad.position.set(x, 2.8, z);
      this.scene.add(pad);
    });

    // Ropes
    const ropeColors = [0xcc3333, 0xddaa22, 0xffffff];
    ropeColors.forEach((col, i) => {
      const y = 0.85 + i * 0.58;
      const ropeMat = new THREE.MeshLambertMaterial({ color: col });
      const pairs: [[number,number,number],[number,number,number]][] = [
        [[-5.8, y, -5.8], [5.8, y, -5.8]],
        [[-5.8, y,  5.8], [5.8, y,  5.8]],
        [[-5.8, y, -5.8], [-5.8, y, 5.8]],
        [[ 5.8, y, -5.8], [ 5.8, y, 5.8]],
      ];
      pairs.forEach(([a, b]) => {
        const aV = new THREE.Vector3(...a), bV = new THREE.Vector3(...b);
        const dir = bV.clone().sub(aV);
        const len = dir.length();
        const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, len, 4, 1), ropeMat);
        rope.position.lerpVectors(aV, bV, 0.5);
        rope.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        rope.scale.y = len;
        this.scene.add(rope);
      });
    });

    // Background mountains
    const mColors = [0x6B8EAD, 0x5a7a9a, 0x7a9eb5, 0x4a6a85];
    for (let i = 0; i < 14; i++) {
      const h = 5 + Math.random() * 12;
      const r = 3.5 + Math.random() * 7;
      const segs = 4 + Math.floor(Math.random() * 3);
      const mt = new THREE.Mesh(new THREE.ConeGeometry(r, h, segs, 1), flat(mColors[i % mColors.length]));
      const angle = (i / 14) * Math.PI * 2;
      mt.position.set(Math.cos(angle) * 27, h * 0.38, -12 + Math.sin(angle) * 10);
      mt.rotation.y = Math.random() * Math.PI;
      this.scene.add(mt);
    }

    // Trees
    const trunkMat = flat(0x5C3317);
    const createTree = (x: number, z: number, pink = false, scale = 1.0) => {
      const foliageColor = pink ? 0xffb6c1 : (Math.random() > 0.5 ? 0x3d7a3d : 0x2d6a2d);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14 * scale, 0.22 * scale, 1.8 * scale, 5), trunkMat);
      trunk.position.set(x, 0.9 * scale, z);
      trunk.castShadow = true;
      this.scene.add(trunk);
      [[2.6, 1.4], [3.6, 1.0], [4.4, 0.75]].forEach(([yOff, r]) => {
        const f = new THREE.Mesh(new THREE.ConeGeometry(r * scale, 2.2 * scale, 5, 1), flat(foliageColor));
        f.position.set(x, yOff * scale, z);
        f.castShadow = true;
        this.scene.add(f);
      });
    };

    createTree(-10, -8, true, 1.1);
    createTree(10,  -8, true, 1.2);
    createTree(-12, 4, false, 1.0);
    createTree(12,  4, false, 1.0);
    createTree(-14, -2, false, 0.9);
    createTree(14, -2, false, 0.9);
    createTree(-9, 10, true, 0.8);
    createTree(9,  10, true, 0.8);
    createTree(-16, 8, false, 1.3);
    createTree(16,  8, false, 1.1);

    // Torii gate
    const torii = flat(0xcc3311);
    [-2.2, 2.2].forEach(x => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.20, 5.5, 6), torii);
      post.position.set(x, 2.75, -20);
      this.scene.add(post);
    });
    [[5.8, 0.40, 0.44, 5.55], [5.0, 0.30, 0.36, 4.65]].forEach(([w, h, d, y]) => {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, d, 1, 1, 1), torii);
      bar.position.set(0, y, -20);
      this.scene.add(bar);
    });

    // Lanterns near gate
    const lanternMat = flat(0xddaa44);
    [-1.0, 1.0].forEach(x => {
      const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.5, 0.3, 1, 1, 1), lanternMat);
      lantern.position.set(x, 1.5, -10);
      this.scene.add(lantern);
      const top = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.22, 4), flat(0x884411));
      top.position.set(x, 1.85, -10);
      this.scene.add(top);
    });
  }

  spawnHitParticles(worldX: number, worldZ: number, isPlayerHit: boolean) {
    const baseColor = isPlayerHit ? 0xff4400 : 0x44aaff;
    const colors = [baseColor, 0xffdd00, 0xffffff];
    for (let i = 0; i < 12; i++) {
      const c = colors[Math.floor(Math.random() * colors.length)];
      const geo = new THREE.TetrahedronGeometry(0.07 + Math.random() * 0.09, 0);
      const mat = new THREE.MeshLambertMaterial({ color: c, flatShading: true });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(worldX, 1.5 + Math.random() * 0.4, worldZ);
      m.castShadow = false;
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 0.18,
          0.05 + Math.random() * 0.14,
          (Math.random() - 0.5) * 0.14
        ),
        life: 450 + Math.random() * 350,
        maxLife: 800,
      });
    }
  }

  private tickParticles(dt: number) {
    const toRemove: Particle[] = [];
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) {
        toRemove.push(p);
        this.scene.remove(p.mesh);
        continue;
      }
      p.vel.y -= 0.00035 * dt;
      p.mesh.position.addScaledVector(p.vel, dt * 0.06);
      p.mesh.rotation.x += 0.04;
      p.mesh.rotation.z += 0.03;
    }
    this.particles = this.particles.filter(p => !toRemove.includes(p));
  }

  update(state: GameState, dt: number) {
    const { player, ai } = state;

    updateFighter(this.playerRig, player.state, dt, player.hitFlash);
    updateFighter(this.aiRig, ai.state, dt, ai.hitFlash);

    // Spawn hit particles when HP drops
    if (player.hp < this.prevPlayerHp && player.hp > 0) {
      this.spawnHitParticles(-2.3, 0, true);
    }
    if (ai.hp < this.prevAiHp && ai.hp > 0) {
      this.spawnHitParticles(2.3, 0, false);
    }
    this.prevPlayerHp = player.hp;
    this.prevAiHp = ai.hp;

    // Dodge Z position
    const pDodgeZ = player.state === "DODGING_LEFT" ? 1.5 :
                    player.state === "DODGING_RIGHT" ? -1.5 : 0;
    this.playerRig.root.position.z += (pDodgeZ - this.playerRig.root.position.z) * 0.12;

    const aDodgeZ = ai.state === "DODGING_LEFT" ? -1.5 :
                    ai.state === "DODGING_RIGHT" ? 1.5 : 0;
    this.aiRig.root.position.z += (aDodgeZ - this.aiRig.root.position.z) * 0.12;

    // Dynamic camera: slightly follow average Z position
    const avgZ = (this.playerRig.root.position.z + this.aiRig.root.position.z) * 0.5;
    const targetCamX = avgZ * 0.25;
    const targetCamZ = 12.5 + Math.abs(avgZ) * 0.3;

    this.camPos.x += (targetCamX - this.camPos.x) * 0.04;
    this.camPos.z += (targetCamZ - this.camPos.z) * 0.04;

    // Screen shake
    this.shakePow = state.screenShake > 0 ? state.screenShake : Math.max(0, this.shakePow - dt * 0.06);

    const shake = new THREE.Vector3(
      (Math.random() - 0.5) * this.shakePow * 0.04,
      (Math.random() - 0.5) * this.shakePow * 0.03,
      0
    );

    this.camera.position.copy(this.camPos).add(shake);
    this.camera.lookAt(this.camTarget.clone().add(shake.multiplyScalar(0.3)));

    this.tickParticles(dt);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.renderer.dispose();
  }
}
