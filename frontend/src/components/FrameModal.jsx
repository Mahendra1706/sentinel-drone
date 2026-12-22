import React, { useEffect, useState } from 'react'
import { Download, X } from 'lucide-react'
import { api } from '../api'

export default function FrameModal({ sessionId, frame, onClose }) {
  const [variant, setVariant] = useState('annotated')

  useEffect(() => {
    setVariant('annotated')
  }, [frame?.frame_number])

  useEffect(() => {
    if (!frame) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [frame, onClose])

  if (!frame || !sessionId) return null

  const imgSrc = api.frameUrl(sessionId, frame.frame_number, variant)

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="panel w-full max-w-4xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-2.5 border-b border-[#22252a] bg-[#0e1013] flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[12px] text-[#f1f2f4] tabular">
            F-{String(frame.frame_number).padStart(3, '0')} &nbsp;·&nbsp; {frame.timestamp_label}
          </span>
          <div className="flex items-center gap-2">
            <div className="inline-flex border border-[#2a2e35] rounded overflow-hidden text-[11px]">
              <button
                type="button"
                onClick={() => setVariant('annotated')}
                className={`px-2.5 py-1 ${variant === 'annotated' ? 'bg-[#e6e7ea] text-[#0c0d0f] font-medium' : 'bg-[#0c0d0f] text-[#848a94] hover:text-[#e6e7ea]'}`}
              >
                Annotated
              </button>
              <button
                type="button"
                onClick={() => setVariant('original')}
                className={`px-2.5 py-1 ${variant === 'original' ? 'bg-[#e6e7ea] text-[#0c0d0f] font-medium' : 'bg-[#0c0d0f] text-[#848a94] hover:text-[#e6e7ea]'}`}
              >
                Original
              </button>
            </div>
            <a
              href={imgSrc}
              download={`sentinel_F${String(frame.frame_number).padStart(3, '0')}_${variant}.jpg`}
              className="p-1.5 rounded border border-[#2a2e35] text-[#a6acb6] hover:text-white"
              title="Download JPEG"
            >
              <Download className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded text-[#848a94] hover:text-white"
              title="Close (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="bg-black flex items-center justify-center max-h-[72vh] overflow-hidden">
          <img
            src={imgSrc}
            alt={`Evidence frame ${frame.frame_number}`}
            className="max-h-[72vh] w-auto object-contain"
          />
        </div>
        <div className="px-4 py-2.5 border-t border-[#22252a] bg-[#0e1013] flex flex-wrap justify-between gap-2 text-[12px]">
          <span className="text-[#d0d3d9]">{frame.scene_caption || 'Extracted evidence frame.'}</span>
          {frame.lat != null && frame.lon != null ? (
            <span className="font-mono text-[11px] text-[#848a94] tabular">
              {frame.lat.toFixed(5)}, {frame.lon.toFixed(5)}
              {frame.altitude_m != null ? ` · ${frame.altitude_m.toFixed(1)}m` : ''}
            </span>
          ) : frame.telemetry_explicit_absent ? (
            <span className="font-mono text-[11px] text-[#6d7480]">video-only</span>
          ) : null}
        </div>
      </div>
    </div>
  )
}
