import React, { useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import { SAMPLE_PHOTOS } from '../engine/imageAnalysis';
import type { SamplePhoto } from '../types/studio';

interface PhotoModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSample: (sample: SamplePhoto) => void;
  onUploadFile: (file: File) => void;
}

export const PhotoModal: React.FC<PhotoModalProps> = ({
  isOpen,
  onClose,
  onSelectSample,
  onUploadFile,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  if (!isOpen) return null;

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (file.type.startsWith('image/')) {
      onUploadFile(file);
      onClose();
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="photo-modal-title"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2 id="photo-modal-title">Choose a Photo</h2>
            <p className="modal-sub">
              Everything stays 100% private in your browser — nothing is uploaded
              to a server.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Close photo dialog"
          >
            <X size={16} />
          </button>
        </div>

        <div
          className={`dropzone ${dragging ? 'dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
        >
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => handleFiles(e.target.files)}
          />
          <Upload size={22} />
          <strong>Drop a photo here or click to browse</strong>
          <span>JPG, PNG, or WebP · Bold subjects and clear contrast work best</span>
        </div>

        <div className="sample-heading">Or start with a studio sample</div>
        <div className="sample-grid">
          {SAMPLE_PHOTOS.map((s) => (
            <button
              key={s.id}
              type="button"
              id={`sample-photo-${s.id}`}
              className="sample-card"
              onClick={() => {
                onSelectSample(s);
                onClose();
              }}
            >
              <div className="sample-img-wrap">
                <img src={s.url} alt={s.name} />
              </div>
              <div className="sample-copy">
                <strong>{s.name}</strong>
                <span>{s.subtitle}</span>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
