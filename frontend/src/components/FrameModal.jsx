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
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="card w-full max-w-4xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-sm">
            <span className="font-mono font-semibold text-white tabular">
              F-{String(frame.frame_number).padStart(3, '0')}
            </span>
            <span className="chip font-mono tabular">{frame.timestamp_label}</span>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="inline-flex p-0.5 rounded-lg bg-[#07090d] border border-white/[0.08] text-xs">
              <button
                type="button"
                onClick={() => setVariant('annotated')}
                className={`px-3 py-1 rounded-md transition-all ${
                  variant === 'annotated' ? 'bg-white text-zinc-950 font-medium shadow-sm' : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Annotated
              </button>
              <button
                type="button"
                onClick={() => setVariant('original')}
                className={`px-3 py-1 rounded-md transition-all ${
                  variant === 'original' ? 'bg-white text-zinc-950 font-medium shadow-sm' : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Original
              </button>
            </div>
            <a
              href={imgSrc}
              download={`sentinel_F${String(frame.frame_number).padStart(3, '0')}_${variant}.jpg`}
              title="Download frame"
              className="p-1.5 rounded-lg border border-white/[0.08] text-zinc-400 hover:text-white hover:bg-white/[0.05] transition-colors"
            >
              <Download className="w-4 h-4" />
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="bg-[#050608] flex items-center justify-center max-h-[72vh] overflow-hidden">
          <img
            src={imgSrc}
            alt={`Evidence frame ${frame.frame_number}`}
            className="max-h-[72vh] w-auto object-contain"
          />
        </div>

        <div className="px-5 py-3 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-zinc-200">{frame.scene_caption || 'Extracted evidence frame.'}</span>
          {frame.lat != null && frame.lon != null ? (
            <span className="font-mono text-zinc-400 tabular">
              {frame.lat.toFixed(5)}, {frame.lon.toFixed(5)}
              {frame.altitude_m != null ? ` · Alt ${frame.altitude_m.toFixed(1)}m` : ''}
            </span>
          ) : frame.telemetry_explicit_absent ? (
            <span className="font-mono text-zinc-500">Video-only · No telemetry</span>
          ) : null}
        </div>
      </div>
    </div>
  )
}
