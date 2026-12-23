import React from 'react';
import {
  Box,
  Download,
  FileCode2,
  FileImage,
  ImagePlus,
  Layers,
  ListOrdered,
  Redo2,
  Undo2,
} from 'lucide-react';
import type { ViewMode } from '../types/studio';

interface HeaderProps {
  photoName: string;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenPhotoModal: () => void;
  onExportSTL: () => void;
  onExportSVG: () => void;
  onExportGuide: () => void;
  isExporting: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  photoName,
  viewMode,
  onViewModeChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenPhotoModal,
  onExportSTL,
  onExportSVG,
  onExportGuide,
  isExporting,
}) => {
  return (
    <header className="studio-header">
      <div className="header-brand">
        <div className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 28 28" width="26" height="26" fill="none">
            <rect
              x="2"
              y="2"
              width="24"
              height="24"
              rx="5"
              fill="#1D1E20"
            />
            <polygon points="4.5,4.5 14,4.5 11,13.5 4.5,12" fill="#E09124" />
            <polygon points="15.5,4.5 23.5,4.5 23.5,14.5 12.5,13.5" fill="#25A0C4" />
            <polygon points="4.5,13.5 11,15 13,23.5 4.5,23.5" fill="#C62828" />
            <polygon points="12.5,15 23.5,16 23.5,23.5 14.5,23.5" fill="#227D49" />
          </svg>
        </div>
        <div className="brand-copy">
          <h1>Vitrail</h1>
          <span className="brand-sub" title={photoName}>
            {photoName}
          </span>
        </div>
      </div>

      <nav className="view-switcher" aria-label="Workspace view mode">
        <button
          type="button"
          id="view-mode-glass"
          className={`view-tab ${viewMode === 'glass' ? 'active' : ''}`}
          onClick={() => onViewModeChange('glass')}
        >
          <Layers size={15} />
          <span>Glass Studio</span>
        </button>
        <button
          type="button"
          id="view-mode-guide"
          className={`view-tab ${viewMode === 'guide' ? 'active' : ''}`}
          onClick={() => onViewModeChange('guide')}
        >
          <ListOrdered size={15} />
          <span>Pour Guide</span>
        </button>
        <button
          type="button"
          id="view-mode-3d"
          className={`view-tab ${viewMode === '3d' ? 'active' : ''}`}
          onClick={() => onViewModeChange('3d')}
        >
          <Box size={15} />
          <span>3D Print</span>
        </button>
      </nav>

      <div className="header-actions">
        <button
          type="button"
          id="btn-change-photo"
          className="btn-subtle"
          onClick={onOpenPhotoModal}
          title="Upload your own photo or try a sample"
        >
          <ImagePlus size={15} />
          <span>Photo</span>
        </button>

        <div className="undo-group">
          <button
            type="button"
            id="btn-undo"
            className="btn-icon"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            id="btn-redo"
            className="btn-icon"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
          >
            <Redo2 size={15} />
          </button>
        </div>

        <div className="export-group">
          <button
            type="button"
            id="btn-export-svg"
            className="btn-subtle"
            onClick={onExportSVG}
            disabled={isExporting}
            title="Download 1:1 mm SVG outline"
          >
            <FileCode2 size={15} />
            <span className="hide-sm">SVG</span>
          </button>
          <button
            type="button"
            id="btn-export-guide"
            className="btn-subtle"
            onClick={onExportGuide}
            disabled={isExporting}
            title="Download numbered Pouring Guide & Resin Recipe PNG"
          >
            <FileImage size={15} />
            <span className="hide-sm">Guide</span>
          </button>
          <button
            type="button"
            id="btn-export-stl"
            className="btn-primary"
            onClick={onExportSTL}
            disabled={isExporting}
            title="Download watertight 3D-printable STL outline"
          >
            <Download size={15} />
            <span>Export STL</span>
          </button>
        </div>
      </div>
    </header>
  );
};
