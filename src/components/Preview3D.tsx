import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Eye, EyeOff, Grid3X3, RotateCcw } from 'lucide-react';
import type { PrintAnalysis, PrintConfig, ResinColor } from '../types/studio';
import {
  buildFrameGeometry,
  buildResinPreviewMeshes,
} from '../engine/stlBuilder';

interface Preview3DProps {
  analysis: PrintAnalysis | null;
  printConfig: PrintConfig;
  palette: ResinColor[];
}

export const Preview3D: React.FC<Preview3DProps> = ({
  analysis,
  printConfig,
  palette,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [showResin, setShowResin] = useState(true);
  const [showBuildPlate, setShowBuildPlate] = useState(true);
  const [filamentColor, setFilamentColor] = useState<'#1c1d20' | '#3b2f26' | '#d9d4cb'>('#1c1d20');

  const sceneRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    modelGroup: THREE.Group;
    plateGroup: THREE.Group;
    frameId: number;
  } | null>(null);

  // Initialize Three.js scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eae5dc');

    const camera = new THREE.PerspectiveCamera(
      38,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.5,
      2000
    );
    camera.position.set(0, -235, 255);
    camera.up.set(0, 0, 1);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxDistance = 650;
    controls.minDistance = 40;
    controls.target.set(0, 0, 2);

    // Warm studio lighting + backlight underneath for stained-glass glow
    const ambient = new THREE.AmbientLight(0xfffaf0, 0.85);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(110, -120, 220);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xffe7c4, 0.65);
    rimLight.position.set(-140, 110, 120);
    scene.add(rimLight);

    const underLight = new THREE.DirectionalLight(0xffffff, 0.75);
    underLight.position.set(0, 0, -160);
    scene.add(underLight);

    // 220x220mm standard 3D printer build plate reference
    const plateGroup = new THREE.Group();
    const plateGeo = new THREE.PlaneGeometry(220, 220);
    const plateMat = new THREE.MeshStandardMaterial({
      color: 0xf4f0e8,
      roughness: 0.9,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const plateMesh = new THREE.Mesh(plateGeo, plateMat);
    plateMesh.position.z = -0.15;
    plateGroup.add(plateMesh);

    const grid = new THREE.GridHelper(220, 22, 0xc4bdb0, 0xddd7cb);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = -0.08;
    plateGroup.add(grid);
    scene.add(plateGroup);

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    let frameId = 0;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    sceneRef.current = {
      scene,
      camera,
      renderer,
      controls,
      modelGroup,
      plateGroup,
      frameId,
    };

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
    };
  }, []);

  // Update build plate visibility
  useEffect(() => {
    if (sceneRef.current) {
      sceneRef.current.plateGroup.visible = showBuildPlate;
    }
  }, [showBuildPlate]);

  // Rebuild 3D frame and resin meshes whenever analysis, printConfig, or display toggles change
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || !analysis) return;

    // Clear previous meshes & dispose GPU memory
    while (ctx.modelGroup.children.length > 0) {
      const child = ctx.modelGroup.children[0] as THREE.Mesh;
      ctx.modelGroup.remove(child);
      child.geometry?.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach((m) => m.dispose());
      } else {
        child.material?.dispose();
      }
    }

    const frameGeom = buildFrameGeometry(analysis, printConfig);
    const frameMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(filamentColor),
      roughness: 0.42,
      metalness: 0.08,
    });
    const frameMesh = new THREE.Mesh(frameGeom, frameMat);
    ctx.modelGroup.add(frameMesh);

    if (showResin) {
      const colorMap = new Map(palette.map((c) => [c.id, c]));
      const resinMeshes = buildResinPreviewMeshes(analysis, printConfig);
      for (const item of resinMeshes) {
        const clr = colorMap.get(item.colorId);
        const opacity =
          clr?.finish === 'opaque'
            ? 0.96
            : clr?.finish === 'translucent'
            ? 0.84
            : 0.72;
        const mat = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(clr?.hex ?? '#888888'),
          roughness: 0.12,
          metalness: 0.0,
          clearcoat: 1.0,
          clearcoatRoughness: 0.08,
          transparent: opacity < 0.95,
          opacity,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(item.geometry, mat);
        ctx.modelGroup.add(mesh);
      }
    }
  }, [analysis, printConfig, palette, showResin, filamentColor]);

  const handleResetView = () => {
    const ctx = sceneRef.current;
    if (!ctx || !analysis) return;
    const maxDim = Math.max(analysis.widthMm, analysis.heightMm, 120);
    ctx.camera.position.set(0, -maxDim * 1.15, maxDim * 1.25);
    ctx.controls.target.set(0, 0, printConfig.wallHeightMm * 0.5);
    ctx.controls.update();
  };

  return (
    <div className="preview-3d-shell">
      <div className="preview-3d-canvas" ref={containerRef} />

      <div className="preview-3d-toolbar">
        <button
          type="button"
          id="btn-3d-toggle-resin"
          className={`tool-pill-btn ${showResin ? 'active' : ''}`}
          onClick={() => setShowResin((v) => !v)}
          title="Toggle simulated cured resin inside cavities"
        >
          {showResin ? <Eye size={15} /> : <EyeOff size={15} />}
          <span>{showResin ? 'Resin Preview On' : 'Outline Frame Only'}</span>
        </button>

        <button
          type="button"
          id="btn-3d-toggle-plate"
          className={`tool-pill-btn ${showBuildPlate ? 'active' : ''}`}
          onClick={() => setShowBuildPlate((v) => !v)}
          title="Toggle 220×220mm build plate reference"
        >
          <Grid3X3 size={15} />
          <span>220mm Bed</span>
        </button>

        <div className="filament-swatches" title="Preview PLA filament colour">
          {(
            [
              { hex: '#1c1d20', label: 'Matte Black PLA' },
              { hex: '#3b2f26', label: 'Antique Bronze PLA' },
              { hex: '#d9d4cb', label: 'Warm White PLA' },
            ] as const
          ).map((f) => (
            <button
              key={f.hex}
              type="button"
              className={`filament-dot ${filamentColor === f.hex ? 'active' : ''}`}
              style={{ backgroundColor: f.hex }}
              onClick={() => setFilamentColor(f.hex)}
              aria-label={f.label}
              title={f.label}
            />
          ))}
        </div>

        <button
          type="button"
          id="btn-3d-reset-camera"
          className="tool-pill-btn"
          onClick={handleResetView}
          title="Reset camera angle"
        >
          <RotateCcw size={15} />
        </button>
      </div>

      {analysis && (
        <div className="preview-3d-stats">
          <span>
            <strong>{analysis.widthMm.toFixed(1)}</strong> ×{' '}
            <strong>{analysis.heightMm.toFixed(1)}</strong> ×{' '}
            <strong>{analysis.totalHeightMm.toFixed(1)}</strong> mm
          </span>
          <span className="dot-sep">·</span>
          <span>
            ~<strong>{analysis.estimatedFilamentGrams.toFixed(1)} g</strong> PLA
          </span>
          <span className="dot-sep">·</span>
          <span>
            <strong>{analysis.totalResinMl.toFixed(1)} mL</strong> resin
          </span>
          <span className="dot-sep">·</span>
          <span>Drag to orbit, scroll to zoom</span>
        </div>
      )}
    </div>
  );
};
